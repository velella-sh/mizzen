# Test architecture

Status: version 1, specified for 0.2.11 (`0211-test-architecture`, #2123, #2145, #2146, #2147). This note fixes the
public contract. The runner that classifies and times the tiers lives in `src/testing/run.ts`; the classifier, the
report reader, and the serializer live in `src/testing/suites.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `TEST_SUITES_VERSION`, and the JSON schema ships as `schema/test-suites.schema.json`.

`npm test` runs the suite in three independent tiers and writes one report that names each tier's outcome and its
measured time.

- **Unit** tests run the engine in process. They are the cheap, first tier.
- **Contract** tests pin a versioned format, its schema, and its checked-in fixtures without building the artifact.
- **Package** tests compile or pack the artifact and exercise it as a consumer.

Naming a test's tier is the classifier's job, so the split is one rule a reader can check instead of a folder a
contributor has to remember. The report it writes to `.mizzen/test-suites.json` is the public record of that split.

## Version boundary

- `TEST_SUITES_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with
  `test-suite.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a tier means, to the order of the tiers, or to an existing field
  bumps the version.
- The reader is `parseTestSuiteReport(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `suites` | yes | Every tier, in canonical order; one entry per tier id. |
| `failures` | yes | Every failing test, sorted by tier then source position; empty when the run passed. |

A **suite** is `{ id, status, tests, passed, failed, skipped, ms }`.

- `id` is `unit`, `contract`, or `package`.
- `status` is `ok`, or `failed` when at least one test in the tier failed.
- `tests`, `passed`, `failed`, and `skipped` are the counts the runner reported for the tier, read from its own summary.
- `ms` is the tier's wall time in whole milliseconds. It is a measurement, so two runs need not agree on it.

A **failure** is `{ suite, code, message }`, plus `file`, `line`, and `column` when the runner recorded a position.

- `suite` is the tier the failing test belongs to.
- `code` is always `test-suite.failed`.
- `message` is the test's name and the runner's first line of detail, in one sentence.

## What the report promises

- **Each tier runs on its own.** A tier is one `node --test` invocation over its own files, so its wall time is that
  tier's measurement and a failure in the package tier cannot hide the unit tier's result. The package tier runs one
  file at a time: several of its tests run `npm pack` in the checkout, whose `prepack` rebuilds the shared `dist`, so they
  cannot run beside each other. The unit and contract tiers keep CI's concurrency.
- **The classifier is one rule.** A file under `test/verified-change/` is a `package` test. A `*-spec.test.ts` or
  `*-contract.test.ts` file is a `contract` test. A file that invokes `tsc` or `npm pack` builds the artifact, so it is
  a `package` test wherever it sits. Everything else is a `unit` test.
- **A failure points at a file and a line.** A failing test keeps the stable code and the source position the runner
  recorded, so a reader opens the file instead of reading a wall of assertions.
- **A test reaches a fixture by its own location.** `test/support/paths.ts` names the package root and both fixture
  roots, and turns a fixture URL into a path with `fileURLToPath`, not `URL.pathname`, which leaves percent-encoding in
  place. A test never joins `process.cwd()` with a repository path, so the suite runs from any directory.
- **Deterministic but for the clock.** The tiers, statuses, counts, and failures are the same for the same tests. Only
  `ms` measures time, so two runs of the same tests serialize the same bytes apart from those timings. Suites are
  written in canonical order and failures are sorted, one trailing LF.

## Usage

```bash
node scripts/test.ts                 # every tier, one report
node scripts/test.ts unit contract   # only the named tiers
node scripts/test.ts --json          # print the report instead of the human summary
node scripts/test.ts --list          # print each test file's tier, one per line
```

`npm test` runs every tier. A tier named on the command line runs alone; a tier that does not exist is a usage error
(exit `2`), never silently skipped. The process exits `1` when any selected tier failed and `0` otherwise.

The compiled package ships the same runner at `dist/testing/run.js`, so the case that checks the installed package runs
the split a consumer installs, not the checkout's copy.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
report.

| Code | When |
| --- | --- |
| `test-suite.type` | The document, or one field, has the wrong JSON type. |
| `test-suite.version` | `version` is not 1. |
| `test-suite.unknown-key` | A top-level field version 1 does not name. |
| `test-suite.suite` | A suite has an unknown id or status, or an unknown key. |
| `test-suite.count` | A count or `ms` is not a whole number of at least 0. |
| `test-suite.failure` | A failure has no code or message, a non-positive position, or an unknown key. |
| `test-suite.duplicate-suite` | A tier id appears twice. |
| `test-suite.missing-suite` | A tier this version names is missing from the report. |

`test-suite.failed` is the stable code every failing test is recorded with in `failures`.

## Fixtures and tests

`test/fixtures/verified-change/test-suites/` holds the representative cases:

- `suites-pass.json` — all three tiers `ok`, with no failure.
- `suites-failed.json` — a failing package test, one positioned failure, and the other tiers still `ok`.
- `suites-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.
- `expected.json` — the pinned tier order, statuses, failed counts, and the exact code and path of each problem.

`test/test-suites-spec.test.ts` checks the fixtures against the contract and the published schema, and checks the
classifier's tie-breaks. `test/test-suites-run.test.ts` runs the real runner against a scratch package: the three tiers
separate, a failing package test lands on its tier with its code and position, a named tier runs alone, and two runs
agree but for the measured milliseconds. `test/test-suites-paths.test.ts` fails when a test derives a repository path
from the working directory or turns a fixture URL into a path with `URL.pathname`, and `test/support/paths.ts` is the
shared helper that reads a fixture by the test's own location. `test/verified-change/test-suites.test.ts` is case
`acc-0211-test-suites`: it packs and installs the package, runs the installed `dist/testing/run.js` twice, and records the
test identifier, the commit, and the tarball SHA-256.
