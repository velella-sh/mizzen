# Official Performance Baseline fixtures

- `valid-budget.json` — version 1 budget carrying the six-item scope, the data benchmark ceilings, and the four gateway
  time ceilings.
- `valid-history.json` — version 1 history recording the data and gateway baselines that fit the valid budget.
- `invalid-budget.json` — wrong version, incomplete scope, unknown key, negative margin, unknown budget row field,
  negative time, unknown case and record count, missing gateway cases, wrong gateway row type, non-numeric time, and
  unknown gateway fields.
- `invalid-history.json` — wrong version, incomplete scope, unknown key, duplicate data record, wrong types and counts,
  unknown kind, and missing gateway cases.

`test/performance-baseline-spec.test.ts` pins the stable diagnostic codes, JSON Pointer paths, and source line and column
for both invalid fixtures, and checks the committed `bench/budget.json` and `bench/history/performance-baseline.json`.
