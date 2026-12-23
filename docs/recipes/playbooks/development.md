---
version: 1
scope: development
title: Develop the engine
---

# Develop the engine

## When to use

You are changing the engine, a contract, or its tests, and you want the same checks CI runs before you open a pull
request.

## Steps

1. Install both checkouts. The tests and the docs site read Lateen beside this repository.

```sh
npm ci
(cd ../lateen && npm ci)
```

2. Make the change, then run the smallest tier that proves it.

```sh
npm run typecheck
node scripts/test.ts unit
node scripts/test.ts contract
node scripts/test.ts package
```

3. Before a pull request, run the whole suite, the gates, and the docs site check.

```sh
npm test
npm run gates
node bin/mizzen.ts check site
```

`npm test` writes each tier's outcome and time to `.mizzen/test-suites.json`. `npm run gates` checks module boundaries,
file complexity, and runtime dependencies against `maintenance/budget.json`; `npm run test:coverage` adds the
line-coverage gate.

## Diagnostics

| Code | What it means |
| --- | --- |
| `test-suite.failed` | A test failed. The report names its tier and the file and line the runner recorded. |
| `maintenance.boundary-edge` | A module imports across a layer edge the budget does not allow. |
| `maintenance.contracts-leak` | A contract imports an engine module instead of staying a leaf. |
| `maintenance.cycle` | Modules import each other in a cycle the budget does not pin. |
| `maintenance.file-lines` | A file is longer than its budget entry. |
| `maintenance.file-depth` | A file nests deeper than its budget entry. |
| `maintenance.coverage-file` | A file is under its line-coverage floor. |
| `maintenance.runtime-import` | Shipped code imports a package that is not a declared runtime dependency. |

## Recovery

Fix the first failure, then rerun only its tier with `node scripts/test.ts <tier>`. When a coverage floor is the only
failure, run `npm run test:coverage` to see the per-file report, and add the test beside the others in `test/`. When a
complexity pin is the only failure, split the file instead of raising the pin: a pinned value may only shrink.
