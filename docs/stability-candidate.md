# Stability Candidate in Real Operations

Status: version 1, shipped in 0.2.14 (`0214-stability-candidate`, epic [#2288](https://github.com/velella-sh/mizzen/issues/2288),
work items #2289, #2290, #2291). The contract types are [src/contracts/stability-candidate.ts](../src/contracts/stability-candidate.ts),
the check is [src/cli/verify-soak.ts](../src/cli/verify-soak.ts), and the fixtures are
`test/fixtures/verified-change/stability-candidate/`.

A release candidate is only stable if it survives real sites and continuous builds without a P0/P1 failure or an
unrecorded regression. The soak report is the record of those continuous builds: it repeats a build, drives a watch
session, runs concurrent gateway calls, and recovers from a crash, then names the reference output digest and what
each scenario left behind. `mizzen verify <dir> --soak <report>` ties that record to one built real site: the folder
must be its own manifest's build, every scenario must have passed or been skipped, and the candidate output must be
the exact reference output the soak reproduced.

The check is deterministic and offline. It reads no clock, network, or environment value, sorts findings by file,
line, column, code, and message, and writes nothing.

## Version boundary

- `STABILITY_CANDIDATE_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 consumes the version 1 soak report (`SOAK_REPORT_VERSION = 1`) documented in [soak.md](soak.md) and
  `schema/soak.schema.json`. Its shape problems keep the `soak.*` codes; a field the soak report version 1 does not
  name is refused with `soak.unknown-key`, never guessed or dropped.
- This check adds no field to the soak report. Additive helper functions or new diagnostic codes that do not change a
  pass into a failure keep version 1; a change to what a candidate must satisfy, to the digest rule, or to an existing
  finding's meaning bumps the version.

## Scope

One candidate check covers one built real site and its continuous-build report:

- **Real site.** The positional folder `<dir>` is checked first by the ordinary `mizzen verify` rule: it must match
  `.mizzen/manifest.json` with no changed, missing, or extra file, and no unsupported entry. That manifest's build hash
  must be the candidate build.
- **Continuous builds.** The soak report's four scenarios — `repeated-builds`, `watch-session`, `concurrent-gateway`,
  and `crash-recovery` — are all in scope. Every scenario must be `passed` or `skipped` (with its note explaining why
  the platform could not run it). Any `failed` scenario is a P1 blocker and fails the candidate.
- **No unrecorded regression.** The report's `digest` is the reference output digest. The verified folder's digest,
  computed by the soak's own rule (`path\0sha256` of every file, sorted, hashed once more), must equal it, and every
  `passed` scenario's `digest` must equal the report's `digest`. A different digest is an unrecorded regression until
  the soak is rerun on that build.

## Public entry point

| Invocation | Behaviour |
| --- | --- |
| `mizzen verify <dir> --soak <report>` | Reads the version 1 soak report, verifies `<dir>` against its manifest, and checks the candidate rules above. Prints one `ok:` summary when stable. Exits `0` when stable, `1` on any candidate finding, and `2` on a usage, read, JSON, or soak-report shape error. |

`--soak` cannot be combined with `--hash`, `--runtime`, `--validation`, or `--out`: the manifest names the candidate
build, and each check is one run. Any other command refuses `--soak` as an option it does not take.

## Diagnostics

Finding lines print as `file:line:column  code: message`; soak-report shape problems print as
`file:line:column  code pointer: message`, with positions from a positioned JSON parse, never a text search.

The soak report's own `soak.*` and `soak.pos` codes apply unchanged to its shape (see [soak.md](soak.md)). The candidate
check adds:

| Code | Position | When |
| --- | --- | --- |
| `stability-candidate.json` | the parse error | The soak report text is not valid JSON or repeats a key. |
| `stability-candidate.folder` | `.` | The checked folder does not exist or is not a folder. |
| `stability-candidate.manifest` | `.mizzen/manifest.json` | The manifest is missing, has no build record, is malformed, or does not match its own file map. |
| `stability-candidate.file` | the output file | A build file is changed, missing, or extra, or an entry is unsupported. |
| `stability-candidate.hash` | `.` | The folder hashes to a different build than the manifest records. |
| `stability-candidate.scenario` | the scenario's `pos` | A soak scenario is `failed`, naming the P1 blocker and any leak it left. |
| `stability-candidate.scenario-digest` | `/scenarios/<i>/digest` | A `passed` scenario reproduced a digest other than the report's reference digest. |
| `stability-candidate.digest` | `/digest` | The verified folder's soak digest is not the report's reference digest. |

A shape problem stops the report and exits `2`; candidate findings are all collected before exiting `1`. Every finding
is sorted by file, line, column, code, and message, so two runs over the same folder and report print the same bytes.

## Fixtures and tests

`test/fixtures/verified-change/stability-candidate/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `report-valid.json` | A clean version 1 report: all four scenarios passed and reproduced the reference digest. |
| `report-skipped.json` | One scenario `skipped` with its platform note; the rest passed, so the candidate still passes. |
| `report-failed.json` | Two scenarios failed as P1 blockers, one with a staging leak and one with resource and lock leaks. |
| `report-invalid.json` | A version 2 document with an unknown top-level key, bad digest, and malformed scenarios; pins one positioned problem for every refusal. |
| `expected.json` | The pinned version, scope, valid and failed cases, and the exact code and JSON Pointer of each invalid value. |

`test/stability-candidate-spec.test.ts` parses the fixtures, checks the positioned problems, the pure candidate check,
every finding code and its line and column, the CLI options, and a real `mizzen verify --soak` run on a scratch
folder. `test/verified-change/stability-candidate.test.ts` is case `acc-0214-stability-candidate`: it packs and
installs the tarball, records its SHA-256, runs the scenario twice from the installed package over the pinned real
sites, and confirms both runs are deterministic.
