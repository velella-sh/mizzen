# Maintainability gates

Status: version 1, specified for 0.2.12 (`0212-maintenance-gates`, #2164, #2188, #2189, #2190). This note fixes the public
contract. The analysis lives in `src/gates/analyze.ts`, the runner in `src/gates/run.ts`, and the readers and the report
shape in `src/runtime/gates.ts`; the frozen types ship from `@velella/mizzen/contracts` with
`MAINTAINABILITY_GATES_VERSION`, and the JSON schema ships as `schema/maintainability.schema.json`.

The epic's outcome is that module boundaries, complexity limits, meaningful test coverage, and dependency rules are
enforced in CI instead of remembered. Its public entry points are the two a contributor already runs: `npm run
test:coverage` and the boundary tests. Both end in `node scripts/gates.ts`, which rolls the four gates into one versioned
`MaintainabilityReport` and checks it against the committed budget (`maintenance/budget.json`). A rule the tree breaks is a
finding with a stable code and, where it can be, the exact source line, so a failure points a reader at the file and line
instead of a wall of assertion output.

## Version boundary

- `MAINTAINABILITY_GATES_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A key version 1 does not name is refused with `maintenance.unknown-key` instead of
  being guessed or dropped.
- An additive field keeps version 1. A change to what a gate means bumps the version.
- The readers are `readMaintainabilityReport(value)` and `readMaintainabilityBudget(value)`. Each returns either the value
  or a list of `{ path, code, message }` problems positioned by JSON Pointer, and never both.

## The four gates

| Gate | Public entry point | Rule |
| --- | --- | --- |
| `boundary` | the boundary tests | No engine module imports an entry layer (`src/cli`, `src/mcp`, `src/agent-cli`); no `src/contracts/` file imports outside the seam; no new value-import cycle. |
| `complexity` | `npm run gates` | No file holds more than `maxLines` code lines or nests braces deeper than `maxDepth`, unless it is pinned. |
| `coverage` | `npm run test:coverage` | Overall, per-module, and per-large-file line coverage stays at or above its floor, unless a file is pinned. |
| `dependencies` | `npm run gates` | A non-type import from shipped code names only a declared runtime dependency or a `node:` builtin. |

Each gate is `ok` with no finding, `failed` with at least one, or `skipped` when its input was not supplied — coverage is
`skipped`, never `ok`, when `--coverage` is absent, so a run that could not measure coverage says so.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `gates` | yes | Every gate, in canonical order; one entry per gate id. |
| `findings` | yes | Every gate's findings gathered in canonical order; empty when every gate passed. |

A **gate** is `{ id, status, findings }` with `id` one of `boundary`, `complexity`, `coverage`, `dependencies`. A
**finding** is `{ gate, code, path, message }`, plus `line` when it sits on one import or declaration. The gathered
`findings` must be exactly the gates' own findings, so a consumer never reads a failed gate as passing.

## Budget

`maintenance/budget.json` is read by `readMaintainabilityBudget` and enforced by the analysis:

- `boundary.entryLayers` names the command layers no engine module may import. `boundary.allowedEdges`,
  `boundary.allowedLeaks`, and `boundary.allowedCycles` record the debt 0.2.11 already carried, frozen at its measured
  value: a listed edge passes, a new one fails.
- `complexity.maxLines` and `complexity.maxDepth` are the defaults; `complexity.exceptions` pins a file above them at its
  recorded value, so a large file may shrink but not grow.
- `coverage.minLines`, `coverage.minModuleLines`, and `coverage.minFileLines` are the floors; `coverage.minMeasuredLines`
  is the size below which a file is not judged; `coverage.exceptions` pins a file below the file floor at its recorded
  percentage.
- `dependencies.runtime` names the only bare packages a runtime import may name. Every key of `package.json`
  `dependencies` must appear here, so a new dependency cannot slip in unused.

Every pin is the debt `0.2.11` shipped, not a waiver for new code: a finding the budget does not record fails the gate, and
a pinned value may only shrink toward the default.

## Diagnostics

The readers report every problem before deciding, sorted by path then code, and a shape problem stops the document.

| Code | When |
| --- | --- |
| `maintenance.type` | The document is not an object. |
| `maintenance.version` | `version` is not 1. |
| `maintenance.unknown-key` | A field version 1 does not name. |
| `maintenance.report` | `gates` or `findings` is not a list. |
| `maintenance.gate` | A gate has an unknown id or status, an unknown key, or a status that disagrees with its findings. |
| `maintenance.finding` | A finding has an unknown gate, no code, no path, a non-positive line, or no message. |
| `maintenance.gathered` | `findings` is not every gate's findings gathered in canonical order. |
| `maintenance.boundary-budget` | The boundary budget or one of its edges or cycles is malformed. |
| `maintenance.complexity-budget` | The complexity budget or one of its exceptions is malformed. |
| `maintenance.coverage-budget` | The coverage budget or one of its exceptions is malformed. |
| `maintenance.dependencies-budget` | The dependencies budget is not an object with a `runtime` list. |

## Findings

| Code | Gate | When |
| --- | --- | --- |
| `maintenance.boundary-edge` | `boundary` | An engine module imports a recorded entry layer. |
| `maintenance.contracts-leak` | `boundary` | A `src/contracts/` file imports outside `src/contracts/`. |
| `maintenance.cycle` | `boundary` | A value-import cycle the budget does not record. |
| `maintenance.file-lines` | `complexity` | A file holds more code lines than its limit. |
| `maintenance.file-depth` | `complexity` | A file nests braces deeper than its limit. |
| `maintenance.coverage-total` | `coverage` | Overall line coverage is under the floor. |
| `maintenance.coverage-module` | `coverage` | One module's line coverage is under the module floor. |
| `maintenance.coverage-file` | `coverage` | One large file's line coverage is under its floor. |
| `maintenance.runtime-import` | `dependencies` | A runtime import names a package the budget does not allow. |
| `maintenance.undeclared-budget` | `dependencies` | `package.json` declares a dependency the budget does not name. |

## How the numbers are measured

- **Lines and depth** are read from the source after comments and literal bodies are blanked, so a comment run is not a
  line run and a brace inside a string does not nest. The scanner lives in `src/gates/scan.ts`.
- **Imports** are read by the same scanner, which reads a wrapped statement whole, so a specifier under a multi-line clause
  is attributed to the `import` line and inherits the statement's `type`.
- **Cycles** are the strongly connected components of the value-import graph: a `import type` edge is erased and never
  makes two modules depend on each other.
- **Coverage** is the `lcov` report `npm run test:coverage` writes. The gates only count `src/` files.

## Usage

```bash
npm run gates                                    # every gate but coverage
node scripts/gates.ts --coverage coverage/lcov.info   # every gate, coverage from the lcov report
node scripts/gates.ts --write report.json --summary "$GITHUB_STEP_SUMMARY"
node scripts/gates.ts --json                     # print the report instead of the human summary
```

`npm run test:coverage` runs the suite with Node's coverage and then the gates, writing
`coverage/maintainability.json`. The process exits `1` when any gate failed and `0` otherwise; an unknown option is a usage
error (exit `2`), never silently ignored.

The compiled package ships the same runner at `dist/gates/run.js`, so the case that checks the installed package runs the
gates a consumer installs, not the checkout's copy.

## Fixtures and tests

`test/fixtures/verified-change/maintainability/` holds the representative cases:

- `report-clean.json` — four passing gates and no finding.
- `report-findings.json` — a failing boundary gate and a failing coverage gate, with their findings gathered in order.
- `report-invalid.json` — one value for every report diagnostic above; the positioned problems it must produce.
- `budget.json` — a small well-formed budget the fixture trees are checked against.
- `budget-invalid.json` — one value for every budget diagnostic above; the positioned problems it must produce.
- `expected.json` — the pinned gate order, statuses, and the exact code and path of each problem and finding.

`test/maintainability-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/maintainability-check.test.ts` drives each gate from a generated tree that breaks it and passes a tree that does not,
then runs the gates over this checkout against its committed budget twice and requires byte-identical reports.
`test/verified-change/maintainability.test.ts` is case `acc-0212-maintainability`: it packs the tarball, records its
SHA-256, installs it, and runs the shipped `dist/gates/run.js` against scenario trees from the artifact a user installs.
