# Real-world corpus

Status: version 1, specified for 0.2.10 (`0210-real-world-corpus`, #2072, #2098, #2099, #2100). This note fixes the
public contract. The engine that evaluates a baseline lives in `src/import/corpus.ts`; the strict reader is
`readRealWorldCorpus`, the frozen types ship from `@velella/mizzen/contracts` with `REAL_WORLD_CORPUS_VERSION`, and the
JSON schema ships as `schema/real-world-corpus.schema.json`.

An importer is only trustworthy if it carries real documentation, not just the small tidy fixtures each one ships with.
The corpus makes that measurable: a checked-in baseline records, per importer, how faithfully a pinned public site
migrated and every finding a person still has to resolve. `mizzen import --corpus` evaluates the same snapshots and
refuses to pass when an importer carries less than the baseline says, a common error reappears, or a case cannot run.

The snapshots are pinned in `test/fixtures/verified-change/real-world-corpus/`, so the check reads no network, no clock,
and no environment: two evaluations of the same snapshots write the same bytes.

## Version boundary

- `REAL_WORLD_CORPUS_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with
  `real-world-corpus.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a case, a count, a coverage measure, or a finding means bumps the
  version.
- The reader is `readRealWorldCorpus(value)`. It returns either the baseline or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Public entry points

Both the running check and the shareable artifact ride on `mizzen import`, matching `--previous`:

| Invocation | Behaviour |
| --- | --- |
| `mizzen import --corpus <manifest> [--out <file>]` | Reads the baseline, evaluates every case with the importer it names, prints one line per case and a summary. Exits `1` on a regression, a missing case, or a case that cannot run; `2` on a usage or read error. `--out` writes the observed corpus so a contributor can review and commit it; the manifest file is never rewritten. |
| `mizzen import <name> <dir> --proof-card <file>` | Writes the public migration proof card (`MIGRATION_PROOF_CARD_VERSION`) to `file` from the import's own accuracy and coverage reports. Works with or without `--out`, and exits `1` when the builder refuses the card. |

`--out` writes with `wx`, so an existing file is refused rather than overwritten; a recording run uses a fresh path.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `format` | yes | `"mizzen-real-world-corpus"`. |
| `cases` | yes | One case per importer, ascending by importer; an importer appears once. |

A **case** is `{ importer, source, accuracy, coverage, findings }`:

| Field | Meaning |
| --- | --- |
| `importer` | The name `mizzen import <name>` selects. |
| `source` | The pinned snapshot folder, relative to the baseline document, `/`-separated. The run resolves it against the baseline's own folder. |
| `accuracy` | `{ files, blocks }`, each `{ full, approximate, manual }`, from the import's accuracy report. |
| `coverage` | `{ before, after }`, each `{ blocks, links, assets, unsupported }`, from the import's coverage report. |
| `findings` | Every reported finding as `{ id, severity, file, line }`, sorted by file then line then id. |

## What the check promises

- **Worse is a failure, better is a pass.** A case is `regressed` when a `manual` count rose, a `full` count fell, a
  post-conversion coverage measure fell, or a new error or warning finding appeared. It is `improved` when every
  difference points the other way, `changed` when both directions appear, and `unchanged` when nothing differs.
- **A case that cannot run is a failure, not a crash.** An unknown importer or a missing snapshot folder is a `missing`
  case with a positioned diagnostic, so one broken snapshot does not hide the others.
- **Keyed on the importer, never on order.** Cases are compared by `importer`, so the order a baseline lists them in
  never changes a status.
- **Byte-identical for equivalent runs.** Cases and findings are sorted before they are written, so two evaluations of
  the same snapshots serialize the same bytes, with one trailing LF.

## Diagnostics

| Code | When |
| --- | --- |
| `real-world-corpus.invalid` | The document is not a JSON object. |
| `real-world-corpus.shape` | A field has the wrong JSON type, a count is not a non-negative integer, or a severity is unknown. |
| `real-world-corpus.missing` | A required field or object is absent. |
| `real-world-corpus.version` | `version` is not 1. |
| `real-world-corpus.format` | `format` is not `"mizzen-real-world-corpus"`. |
| `real-world-corpus.unknown-key` | A field version 1 does not name. |
| `real-world-corpus.unsorted` | Cases do not ascend by importer (or an importer appears twice), or findings do not ascend by file, line, and id. |
| `real-world-corpus.unknown-importer` | A case names an importer `mizzen import` does not ship. |
| `real-world-corpus.source-missing` | A case's snapshot folder does not exist. |
| `real-world-corpus.unrecorded` | The run evaluated an importer the baseline does not record. |
| `real-world-corpus.regressed` | A difference for the worse: the run carries less of the site or a common error returned. |
| `real-world-corpus.improved` | A difference for the better; reported, and not a failure. |

## Fixtures and tests

`test/fixtures/verified-change/real-world-corpus/` holds the representative cases:

- `nextra/`, `docusaurus/`, `vitepress/`, `mkdocs/`, `sphinx/` — one pinned public-site snapshot per importer, each a
  faithful excerpt of the upstream site's structure; see the fixture `README.md` for provenance.
- `baseline.json` — the `RealWorldCorpus` the check compares against, recorded from the snapshots.
- `baseline.unknown-key.json`, `baseline.version.json`, `baseline.unsorted.json` — one refusal each.
- `expected.json` — the pinned refusals: the exact code, path, and schema verdict of each invalid baseline.

`test/real-world-corpus-spec.test.ts` is case `acc-0210-real-world-corpus-1`: it checks the contract version, that the
baseline reads cleanly and the schema accepts it, and that each invalid baseline is refused with its recorded code and
pointer. `test/import-real-world-corpus.test.ts` is case `acc-0210-real-world-corpus-2`: the real importers reproduce
the committed baseline byte for byte, and the comparator names each status. `test/import-proof-card-cli.test.ts` proves
the `--proof-card` flag writes the builder's exact bytes.

## Verification

`test/verified-change/real-world-corpus.test.ts` is case `acc-0210-real-world-corpus-3`. It builds the tarball, installs
it into a clean project outside the repository, and runs `mizzen import --corpus` and `--proof-card` twice from the
installed binary. Both runs are byte-identical and exit 0 against the committed baseline, a tampered baseline is refused
with `real-world-corpus.regressed` and exit 1, and the test records the test identifier, commit, and tarball SHA-256.

This epic ships before the 0.2.10 version cut, so `release/scope.json` does not yet name its cases at the version bump; the
epic registers `acc-0210-real-world-corpus` in `release/scope.json` and `scripts/acceptance/cases.ts` as it lands.

| Case | What it proves | Committed proof |
| --- | --- | --- |
| `acc-0210-real-world-corpus-1` | The baseline contract is version 1; the baseline reads cleanly and each invalid one is refused with its recorded code and pointer. | `test/real-world-corpus-spec.test.ts` |
| `acc-0210-real-world-corpus-2` | The real importers reproduce the baseline byte for byte, and the comparator names unchanged, regressed, improved, changed, and missing. | `test/import-real-world-corpus.test.ts` |
| `acc-0210-real-world-corpus-3` | The installed package runs `--corpus` and `--proof-card` twice with identical bytes and refuses a tampered baseline. | `test/verified-change/real-world-corpus.test.ts` |
| `acc-0210-real-world-corpus` | The release gate records a baseline from the snapshots, runs it twice, and refuses a tampered one. | `scripts/acceptance/real-world-corpus.ts` |
