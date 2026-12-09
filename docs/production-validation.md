# Production validation

Status: version 1, specified for 0.2.12 (`0212-production-proof`, #2165, #2191, #2192, #2193). This note fixes the
public contract. The runner and reader that evaluate a report live in `src/verification/production-proof.ts` and
`src/verification/production-runner.ts`; the strict reader is `readProductionValidation`, the CLI entry is
`src/cli/verify-validation.ts`, the frozen types ship from `@velella/mizzen/contracts` with
`PRODUCTION_VALIDATION_VERSION`, and the JSON schema ships as `schema/production-validation.schema.json`.

A release candidate is only trustworthy if it carries real sites, not just the small tidy fixtures each unit ships
with. The production validation report makes that measurable: a checked-in report pins a set of real sites and the
workflows a reader runs on them — building, verifying, rebuilding and diffing, and packing — and records, per case,
the facts a run must reproduce. `mizzen verify --validation` evaluates the same sites and refuses to pass when a site no
longer builds to the recorded hash, a workflow changes the diagnostics it recorded, a pack changes, or a case cannot
run at all.

The sites are pinned in `test/fixtures/verified-change/production-validation/`, so the check reads no network, no clock,
and no environment: two evaluations of the same sites write the same bytes.

## Version boundary

- `PRODUCTION_VALIDATION_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with
  `production-validation.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a case, a workflow, a build hash, a pack, or a diagnostic
  means bumps the version.
- The reader is `readProductionValidation(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Public entry points

The report rides on `mizzen verify`, matching `--runtime`:

| Invocation | Behaviour |
| --- | --- |
| `mizzen verify --validation <report> [--out <file>]` | Reads the report, evaluates every case with the workflow it names, prints one line per case and a summary. Exits `1` on a regression, a missing case, or a case that cannot run; `2` on a usage or read error. `--out` writes the observed report so a contributor can review and commit it; the report file is never rewritten. |

`--out` writes with `wx`, so an existing file is refused rather than overwritten; a recording run uses a fresh path.
`--validation` cannot be combined with `--hash` or `--runtime`: the report records its own build hashes, and each check
is one run.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `format` | yes | `"mizzen-production-validation"`. |
| `cases` | yes | One case per site and workflow, ascending by `id`; an id appears once. |

A **case** is `{ id, workflow, site, build?, files?, pack?, diagnostics }`:

| Field | Meaning |
| --- | --- |
| `id` | The case name, such as `docs/build`; unique in the report. |
| `workflow` | `build`, `verify`, `diff`, or `pack`. |
| `site` | The pinned site folder, relative to the report, `/`-separated. The run resolves it against the report's own folder. |
| `build` | The build hash the workflow produced, a SHA-256. Derived from content alone, so it is the same at any absolute path. Present for `build`, `verify`, and `diff`. |
| `files` | How many files the build wrote. Present with `build`. |
| `pack` | `{ topic, format, digest }` for a `pack` case: the topic `mizzen pack --topic` selects, its `markdown` or `json` format, and the SHA-256 of the pack's exact bytes. |
| `diagnostics` | Every diagnostic the workflow reported as `{ id, severity, file, line }`, sorted by file then line then id. |

## The workflows

| Workflow | What it does | What it records |
| --- | --- | --- |
| `build` | Builds the site with the theme its own config names into a fresh temporary folder. | `build`, `files`, and the build's diagnostics. |
| `verify` | Builds the site, then checks the built folder against its own manifest with the same rule `mizzen verify` uses. | `build`, `files`, and the diagnostics; a folder that does not hash back to its manifest is a `production-validation.build-mismatch` finding. |
| `diff` | Builds the site twice and compares the two folders with `mizzen diff`'s own reader. | `build`, `files`, and the diagnostics; two builds that differ are a `production-validation.nondeterministic` finding. |
| `pack` | Compiles the site's context pack for `pack.topic` in `pack.format`. | `pack.digest`, the SHA-256 of the pack's exact bytes. |

A case that cannot run — a missing site folder, a site whose theme cannot be resolved, or a build that throws — is a
`missing` case with a positioned diagnostic, so one broken site does not hide the others. The reason names the site by
its report-relative path, never an absolute one, so the observed report is stable across machines.

## What the check promises

- **Worse is a failure, better is a pass.** A case is `regressed` when a recorded error or warning is gone, a new error
  or warning appears, or the build hash, file count, or pack digest differs. It is `improved` when every difference is
  a recorded finding that disappeared, `changed` when both directions appear, and `unchanged` when nothing differs.
- **A case that cannot run is a failure, not a crash.** A missing site or an unresolvable theme is a `missing` case with
  a positioned diagnostic, so one broken site does not hide the others.
- **Keyed on the case id, never on order.** Cases are compared by `id`, so the order a report lists them in never
  changes a status.
- **Byte-identical for equivalent runs.** Cases and findings are sorted before they are written, so two evaluations of
  the same sites serialize the same bytes, with one trailing LF.

## Why the recorded facts are stable

The build hash and file count are derived from the site's content alone. The pack digest is the SHA-256 of the pack's
bytes. But two outputs read the machine when the site does not answer for them: `trust.json` reads review coverage from
git, and `drift.json` scans the files a page cites. A build of the same site therefore hashes differently inside a git
work tree and outside one, and from a different working directory.

The pinned sites answer for both with committed data, so their build identity is a fact of the site, not of the machine:

- `_data/reviewers.yml` records each page's last review, keyed by page URL, so `trust.json`'s `reviewCoverage` is
  `recorded` instead of `untracked` or `unavailable`.
- `_data/drift.json` (when a page cites a file) records the findings, so `drift.json` does not re-scan.

The sites also set `search: false`, because Pagefind's index is written by a platform-specific native module and its
bytes differ between operating systems; a site that wants a search index pinned would need a platform-independent
index. Without it, every remaining output is the engine's own bytes.

With those, the same sites build to the same bytes from any folder, inside or outside a git work tree, on macOS, Linux,
and Windows. The installed-package case (`test/verified-change/production-proof.test.ts`) proves it by packing the
tarball, installing it in a clean project outside the repository, and reproducing the report twice with identical
bytes.

## Diagnostics

| Code | When |
| --- | --- |
| `production-validation.invalid` | The document is not a JSON object. |
| `production-validation.shape` | A field has the wrong JSON type, a hash is not 64 lowercase hex characters, a count is negative, or a workflow or severity is unknown. |
| `production-validation.missing` | A required field or object is absent. |
| `production-validation.version` | `version` is not 1. |
| `production-validation.format` | `format` is not `"mizzen-production-validation"`. |
| `production-validation.unknown-key` | A field version 1 does not name. |
| `production-validation.unsorted` | Cases do not ascend by id (or an id appears twice), or findings do not ascend by file, line, and id. |
| `production-validation.regressed` | The run is worse than the report at this value. |
| `production-validation.improved` | The run is better than the report at this value. |
| `production-validation.unrecorded` | The run evaluated a case the report does not record. |
| `production-validation.site-missing` | A case's site folder does not exist or cannot be built. |
| `production-validation.pack` | A `pack` case's site could not be packed, or the pack reported an error. |
| `production-validation.build-mismatch` | A `verify` case's built folder does not hash back to its own manifest. |
| `production-validation.nondeterministic` | A `diff` case's two builds of the same site differ. |
