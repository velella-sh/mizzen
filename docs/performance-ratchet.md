# Performance budget enforcement

Status: version 1, specified for 0.2.12 (`0212-performance-ratchet`, #2170, #2171, #2172). The contract types ship from
`@velella/mizzen/contracts` with `DATA_BENCHMARK_RATCHET_VERSION`; the reader and the check live in
`src/runtime/benchmark.ts`, and the JSON schema ships as `schema/benchmark-ratchet.schema.json`.

The data benchmark already measures a cold build, a warm build, a one-record change, and the search index on a generated
site, and `bench/budget.json` already turns those numbers into a gate: `node scripts/bench-data.ts --check bench/budget.json`
fails when a measurement is over its limit. That budget could still move the wrong way — a pull request could raise a
number and every later run would gate against the looser limit. This note fixes the piece that stops that: a **ratchet**
beside each budget that a committed limit may only tighten toward.

## The public entry points

- `node scripts/bench-data.ts --check bench/budget.json --ratchet bench/ratchet.json` gates a measurement **and** the
  committed budget: a build over its limit is a `benchmark` row that prints `**over budget**`, and a budget that raised a
  limit or dropped a case the ratchet names is a `benchmark.ratchet-loosened` or `benchmark.ratchet-dropped` finding.
- The CI benchmark history (`bench/history/data-benchmark.json`, `bench/last-run.json`) is unchanged: a scheduled run
  still records the medians and the docs still publish them. The ratchet gates the budget those runs are added beside, so
  a published history can never sit next to a loosened limit.
- The release workflow runs the `data benchmark` workflow at the release ref (`performance`), so a loosened budget blocks
  a release: the ratchet check runs before any build, so a release fails in seconds rather than after a nightly.

## The two documents

A **budget** (`bench/budget.json`) is the version-1 document `scripts/bench-data.ts` already reads: a limit per record
count and case, with `ms` (wall-time information once `cpuMs` is set), `cpuMs` (the gated time), `peakMb` (the gated
memory), and `indexKb` for the search index. The official baseline in
[performance-baseline.md](performance-baseline.md) extends the same file with `version`, `scope`, and `gateway` fields.

A **ratchet** (`bench/ratchet.json`) is the same shape with each metric's ceiling: the highest number the matching budget
row may hold. `bench/ratchet-large.json` sits beside `bench/budget-large.json` for the 50,000-record case.

| Field | Required | Meaning |
| --- | --- | --- |
| `note` | no | Prose on where the ceilings came from; never read by the check. |
| `method` | no | Prose on the tightening rule; never read by the check. |
| `budgets` | yes | Ceilings keyed by record count, then case, then metric (`ms`, `cpuMs`, `peakMb`, `indexKb`). |

The ratchet is read through `readDataBenchmarkRatchet`, which refuses any key version 1 does not name with
`benchmark.unknown-key`, so a typo in a metric sets no ceiling at all rather than silently passing.

## The rule: only tighten

`checkRatchet(budget, ratchet)` compares the committed budget to its ratchet:

- A budget row **above** its ceiling is a regression: `benchmark.ratchet-loosened` at `/budgets/<records>/<case>/<metric>`,
  the pointer to the exact key to change.
- A case or metric the ratchet names that the budget **no longer carries** is a quiet loosening:
  `benchmark.ratchet-dropped` at the budget row it dropped.
- A budget row **below** its ceiling is a tightening. Nothing fails; the check counts it, and `--write-ratchet <file>`
  writes the ratchet back with that lower number as the new ceiling, so the next checkout can only tighten further.

A change that makes a build faster lowers `bench/budget.json`, runs the gate, and writes the tightened ratchet in one
step:

```bash
node scripts/bench-data.ts --check bench/budget.json --ratchet bench/ratchet.json --write-ratchet bench/ratchet.json
```

`checkRatchet` returns `next` — the ratchet lowered to the budget's own numbers where they are below the ceilings — only
when nothing loosened, because lowering the ratchet to hide a regression is exactly what the check exists to refuse.

## Diagnostics and source locations

A finding names a stable code and a JSON pointer. The gate reads the committed budget's own text, so it also points at
the **line and column** of the key:

```
bench/budget.json:52:25  benchmark.ratchet-loosened /budgets/10000/cold/cpuMs: 10000/cold cpuMs is 900000, above the ratchet's 756000; the budget may only tighten.
```

| Code | When |
| --- | --- |
| `benchmark.ratchet-loosened` | A budget row is above its ratchet ceiling. |
| `benchmark.ratchet-dropped` | A case or metric the ratchet names is missing from the budget. |
| `benchmark.unknown-key` | A ratchet row names a metric version 1 does not name. |
| `benchmark.number` | A ceiling is not a finite number of at least 0. |
| `benchmark.case` | A ratchet names a case that is not one of the four. |
| `benchmark.records` | A ratchet record count is not a whole number written as a string. |

A finding exits the gate with code 1. A ratchet the contract refuses exits 2, the same code an unreadable argument uses,
because there is nothing to check.

## Fixtures and tests

The ratchet fixtures live in `test/fixtures/benchmark/`:

| Fixture | Expected |
| --- | --- |
| `valid-ratchet.json` | Reads without a problem; its ceilings equal `bench/budget.json`, so the committed budget is within it. |
| `ratchet-loose.json` | A ceiling below the budget (`benchmark.ratchet-loosened`) and a case the budget dropped (`benchmark.ratchet-dropped`). |
| `unknown-key-ratchet.json` | Refused at `/budgets/10000/cold/wallclock` with `benchmark.unknown-key`. |

`test/benchmark-ratchet-spec.test.ts` is case `acc-0212-performance-ratchet-1`: it reads the fixtures through the contract,
and checks that the committed budget sits exactly at the committed ratchet, that a raised limit and a dropped row are the
named findings, and that a lowered budget tightens the next ratchet and never loosens it.
`test/benchmark-ratchet-gate.test.ts` is case `acc-0212-performance-ratchet-2`: it runs the gate from `scripts/bench-data.ts`,
confirms a loosened budget fails before a build runs with the finding at the budget key's line, and that a lowered budget
writes the tightened ratchet back with `--write-ratchet`.
`test/verified-change/performance-ratchet.test.ts` is case `acc-0212-performance-ratchet-3`: it compiles and packs the
tarball, records its SHA-256, extracts the compiled `runtime/benchmark.js` as a consumer receives it, and runs the ratchet
check twice — both runs pass the committed pair, refuse the raised budget at its key, and are byte-identical.

## Conformance

- A committed budget may lower any limit toward its ratchet's ceiling and may never raise one above it.
- A dropped case or metric the ratchet names is a finding, not a silent pass.
- The check runs before any measurement, so a loosened budget blocks CI and a release in seconds.
- `--write-ratchet` writes the tightened ratchet, so the ceilings follow a faster build down.
- The findings are deterministic and sorted by record count, case, then metric.
