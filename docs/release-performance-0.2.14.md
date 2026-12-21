# Official performance baseline for 0.2.14

Status: complete (`0214-final-performance-baseline`, epic #2260, work items #2261, #2262, #2263). This record names the
public contract, the recorded baseline, and the evidence a reader can rerun. The contract is
[performance-baseline.md](performance-baseline.md); the existing data benchmark and ratchet rules are in
[performance.md](performance.md) and [performance-ratchet.md](performance-ratchet.md).

## Contract and fixtures (#2261)

Version 1 lives in `src/contracts/performance-baseline.ts` and ships from `@velella/mizzen/contracts` with
`PERFORMANCE_BASELINE_VERSION`. It defines the six-item scope (`cold`, `warm`, `one-record`, `memory`, `search`,
`gateway`), the four gateway cases (`startup`, `snapshot`, `session`, `concurrent`), the budget with its `gateway`
ceilings, and the history records. `src/runtime/performance-baseline.ts` reads both documents with positioned
diagnostics, refuses unknown fields and unknown inputs, and returns every problem with a JSON Pointer and line/column.

Valid and invalid fixtures live in `test/fixtures/performance-baseline/`; `test/performance-baseline-spec.test.ts`
pins every stable `performance-baseline.*` code, its path, and its source position.

## Implementation (#2262)

`bench/budget.json` now carries version 1, the canonical scope, the existing data budgets, and gateway ceilings.
`bench/history/performance-baseline.json` records the data benchmark's cold, warm, one-record, and search baselines
from `bench/last-run.json`, including `peakMb` for the memory scope and `indexKb` for search, plus one record for each
gateway case with its measured time and deterministic counts.

`checkPerformanceBaselineHistory` reports `performance-baseline.regressed`, `performance-baseline.missing-baseline`,
and `performance-baseline.missing-budget` findings at the budget key's line and column.
`node scripts/bench-baseline.ts` runs the check: exit `0` when every baseline fits, `1` on a regression or missing
baseline, and `2` on a refused or unreadable document. `scripts/bench-data.ts` continues to read the same budget through
the existing strict data reader.

## Installed acceptance (#2263)

`test/verified-change/final-performance-baseline.test.ts` is case `acc-0214-final-performance-baseline`: it packs the
tarball, records the tarball SHA-256, installs the tarball into a clean project, and runs the scenario twice with the
installed binary. `scripts/acceptance/performance-baseline.ts` reads `bench/budget.json` and
`bench/history/performance-baseline.json` twice, requires no problem and no finding, runs the installed gateway
benchmark twice over fresh sites, and confirms both runs agree on the digest and every count and fit the gateway
ceilings. The scenario records its test identifier, commit, and tarball SHA-256 so a release can cite the run.

## Evidence

| Area | Command | Result |
| --- | --- | --- |
| Contract, fixtures, diagnostics, regressions | `node --test test/performance-baseline-spec.test.ts` | 7 tests pass |
| Committed baseline and gate exit codes | `node --test test/release-performance-0.2.14.test.ts` | 3 tests pass |
| Committed gateway and data baselines | `node scripts/bench-baseline.ts` | 12 records fit `bench/budget.json` |
| Installed tarball, twice | `node --test test/verified-change/final-performance-baseline.test.ts` | case `acc-0214-final-performance-baseline` passes |
| Existing budget and ratchet gates | `node --test test/bench-data.test.ts test/benchmark-ratchet-spec.test.ts` | pass |
