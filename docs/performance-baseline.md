# Official performance baseline

Status: version 1, specified for 0.2.14 (`0214-final-performance-baseline`, #2260, #2261, #2262, #2263). The frozen
types ship from `@velella/mizzen/contracts` with `PERFORMANCE_BASELINE_VERSION`, the positioned readers and the
regression check live in `src/runtime/performance-baseline.ts`, and `node scripts/bench-baseline.ts` is the command that
reads the committed pair. The public entry points are `bench/budget.json` and `bench/history/`: the budget carries the
ceilings and scope, and `bench/history/performance-baseline.json` carries the recorded cold, warm, one-record, memory,
search, and gateway baselines.

## Version boundary

- `PERFORMANCE_BASELINE_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the fields below and the six-item `scope`: `cold`, `warm`, `one-record`, `memory`, `search`, and
  `gateway`, listed in that canonical order. Both documents name every item once in that order.
- A field version 1 does not name is refused with `performance-baseline.unknown-key`; nothing is guessed or silently
  dropped. A change to what a scope item or gateway case means bumps the version.
- `readPerformanceBaselineBudget(text, file)` and `readPerformanceBaselineHistory(text, file)` return either the document
  or every problem with a JSON Pointer and the offending key's line and column; a refused document returns no values.

## Budget shape (`bench/budget.json`)

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `scope` | yes | The six dimensions above, each once, in canonical order. |
| `note`, `method` | no | Prose on where the numbers came from and how they were measured. |
| `margin` | no | Multipliers applied to measurements, keyed by metric; every value is a number of at least 0. |
| `budgets` | yes | Data ceilings keyed by record count, then case (`cold`, `warm`, `one-record`, `search`), then metric. |
| `gateway` | yes | One `{ ms }` ceiling for each gateway case: `startup`, `snapshot`, `session`, and `concurrent`. |

Each data row carries `ms` and `peakMb` and may carry `cpuMs` and `indexKb`; the `memory` scope is the gated `peakMb`
value and the `search` scope includes the search case's `indexKb` when both the row and record carry it. The gateway
rows give each case a non-negative wall-time ceiling. `cpuMs` gates data time when both the row and recorded baseline
carry it; otherwise `ms` does.

## History shape (`bench/history/performance-baseline.json`)

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `scope` | yes | The same six dimensions in canonical order. |
| `records` | yes | A non-empty array: at least one data record and every gateway case once. |

A **data record** is `{ kind: "data", records, case, ms, cpuMs?, peakMb, indexKb? }`. `records` is a whole number of at
least 1, `case` is one of the four data cases, `ms` and `peakMb` are finite numbers of at least 0, and the optional
`cpuMs` and `indexKb` are finite numbers of at least 0. Each `(records, case)` pair appears once.

A **gateway record** is `{ kind: "gateway", case, ms, calls, perCallMs, fingerprints, rebuilds }`. `case` is one of the
four gateway cases, each appearing once; `ms` and `perCallMs` are finite numbers of at least 0; `calls` is a whole
number of at least 1; `fingerprints` and `rebuilds` are whole numbers of at least 0.

## The check and its findings

`checkPerformanceBaselineHistory(history, budget, position?)` compares every budget row with a recorded baseline:

- A budget record count and case with no history record is `performance-baseline.missing-baseline` at
  `/budgets/<records>/<case>`. A gateway case with no record is `performance-baseline.missing-baseline` at
  `/gateway/<case>`.
- A recorded data value over its ceiling is `performance-baseline.regressed` at
  `/budgets/<records>/<case>/<metric>` for `cpuMs` or `ms`, `peakMb`, and `indexKb`.
- A recorded gateway `ms` over its ceiling is `performance-baseline.regressed` at `/gateway/<case>/ms`.
- A history data record whose record count and case the budget does not name is
  `performance-baseline.missing-budget` at `/budgets/<records>/<case>`.
- A missing record is a finding rather than a pass, and findings are sorted by path then code, so the same pair prints
  the same lines every run.

`node scripts/bench-baseline.ts` reads the committed pair by default, or `--budget <file>` and `--history <file>`. It
exits `0` when every baseline fits, `1` when a baseline regresses or is missing, and `2` when a document is refused or
unreadable. Problems and findings print as `file:line:column  code pointer: message`; positions come from the positioned
JSON parse, never a text search.

## Diagnostics

| Code | Where | When |
| --- | --- | --- |
| `performance-baseline.json` | `""` | The text is not valid JSON or repeats a key. |
| `performance-baseline.type` | `""` | The document is not a JSON object. |
| `performance-baseline.unknown-key` | the field | A field version 1 does not name. |
| `performance-baseline.version` | `/version` | The version is not `1`. |
| `performance-baseline.scope` | `/scope`, `/scope/<i>` | The scope is not an array of known names, repeats one, or is out of canonical order. |
| `performance-baseline.missing-scope` | `/scope` | The field is absent or a scope name is missing. |
| `performance-baseline.number` | a metric or time | The value is not a finite number of at least 0. |
| `performance-baseline.string` | `/note`, `/method` | A prose field is not a string. |
| `performance-baseline.margin` | `/margin` | The margin is not an object of non-negative numbers. |
| `performance-baseline.budget` | a budget row | A data budget row is missing a required metric or has an unsupported shape. |
| `performance-baseline.gateway` | `/gateway`, `/gateway/<case>` | The gateway is not an object of `{ ms }` rows. |
| `performance-baseline.history` | `/records`, `/records/<i>` | The history has no records, or a record is not an object. |
| `performance-baseline.record` | `/records/<i>`, `/records/<i>/records` | A record has an unknown kind or an invalid record count. |
| `performance-baseline.case` | `/records/<i>/case` | A record names a case its kind does not own. |
| `performance-baseline.count` | `/records/<i>/calls`, `/fingerprints`, `/rebuilds` | A gateway count is not a whole number of at least its minimum. |
| `performance-baseline.duplicate-record` | `/records/<i>` | A data `(records, case)` pair or gateway case repeats. |
| `performance-baseline.missing-case` | `/gateway/<case>`, `/records` | A gateway ceiling or baseline is absent. |
| `performance-baseline.regressed` | the budget key | A recorded baseline is over its ceiling. |
| `performance-baseline.missing-baseline` | `/budgets/<records>/<case>`, `/gateway/<case>` | The budget names a baseline the history does not record. |
| `performance-baseline.missing-budget` | `/budgets/<records>/<case>` | The history records a data case the budget does not name. |

## Fixtures and tests

The fixtures live in `test/fixtures/performance-baseline/`:

| Fixture | Expected |
| --- | --- |
| `valid-budget.json` | Reads with no problem and matches the committed budget shape. |
| `valid-history.json` | Reads with no problem and fits `valid-budget.json`. |
| `invalid-budget.json` | Refuses the version, scope, unknown key, margin, data budget, and gateway shape with positioned codes. |
| `invalid-history.json` | Refuses the version, scope, unknown key, duplicate, record shape, case, count, and missing gateway cases with positioned codes. |

`test/performance-baseline-spec.test.ts` is case `acc-0214-final-performance-baseline-1`: it pins the constant, scope
order, fixtures, diagnostics, positions, regressions, and missing baselines. `test/release-performance-0.2.14.test.ts`
exercises the committed pair and `scripts/bench-baseline.ts`, including exit codes and repeated output.
`test/verified-change/final-performance-baseline.test.ts` and acceptance case
`acc-0214-final-performance-baseline` read the committed pair twice beside the installed tarball, record the test
identifier, commit, and tarball SHA-256, and confirm the installed gateway benchmark is deterministic and fits its
ceilings.
