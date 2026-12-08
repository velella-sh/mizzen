# Data benchmark contract fixtures

The valid and invalid documents `test/benchmark-contract.test.ts` reads through the public contract
(`src/contracts/benchmark.ts`, `src/runtime/benchmark.ts`). The report and budget shapes here are the same ones
`scripts/bench-data.ts` prints and `bench/budget.json` holds, so the contract test pins the format without running a
build.

| File | What it is |
| --- | --- |
| `valid-report.json` | A well-formed version-1 report: five measurements across 1,000 and 10,000 records, with stage timings on the cases that ran one. Reads without a problem. |
| `unknown-key-report.json` | A report whose one measurement carries `wallclock`, a key version 1 does not name. Refused at `/measurements/0/wallclock` with `benchmark.unknown-key`. |
| `valid-budget.json` | A well-formed version-1 budget: the prose keys, a margin, and four cases at two record counts. Reads without a problem. |
| `unknown-key-budget.json` | A budget whose `10000/cold` row carries `warm`, a key a budget row does not name. Refused at `/budgets/10000/cold/warm` with `benchmark.unknown-key`. |
| `valid-ratchet.json` | A well-formed version-1 ratchet whose ceilings equal the `valid-budget.json` rows. Reads without a problem, and the budget reads within it with no finding. |
| `ratchet-loose.json` | A ratchet that holds `1000/cold/cpuMs` below the budget (so the row loosened), and names `10000/warm`, a case the `valid-budget.json` carries at the ceiling but the check is run against a budget without it to reach `benchmark.ratchet-dropped`. |
| `unknown-key-ratchet.json` | A ratchet whose `10000/cold` row carries `wallclock`, a metric a ratchet row does not name. Refused at `/budgets/10000/cold/wallclock` with `benchmark.unknown-key`. |

A reader must never accept a field the contract does not name: a changed number under an old key would otherwise be
read as an unchanged one. The invalid documents exist so that rule has a fixture. The ratchet fixtures pin the rule that
matters to the epic: a committed budget may lower a limit toward its ratchet's ceiling but never raise one above it.
