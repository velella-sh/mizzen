# Memory-efficient processing at scale

Status: version 1, specified for 0.2.10 (`0210-streaming-scale`, #2080, #2081, #2082). The contract types compile into
`dist/contracts/benchmark.js` and ship from `@velella/mizzen/contracts` with `DATA_BENCHMARK_VERSION`. The readers that
validate an untrusted document compile into `dist/runtime/benchmark.js`.

The build turns records into pages, and the work that turns them is bounded per page. This note covers the one place
it was not — the `related` output kept a score for every pair of pages — and the contract that makes the benchmark a
document a consumer can check, not just a table a person reads.

## Terms

- **Pair score** — `2 × shared internal links + 1 × shared headings` between two pages. `related.json` holds each page's
  five highest.
- **Bounded top-K** — keeping only the best `K` items seen so far, in order, and dropping the rest as they arrive, so the
  memory a page's relations cost does not grow with the number of pages it could relate to.
- **Record index** — a `Map` from a record's id to the record, built once per collection, so a record page reads its
  source record by key instead of scanning every record of its collection.
- **Contract reader** — `readDataBenchmarkReport` / `readDataBenchmarkBudget`, which refuse a document with a key
  version 1 does not name, at that key's path, instead of reading it and ignoring it.

## The change

Two structures grew with the square of the site, and both are now bounded.

1. **`related.json` kept every pair.** `relatedPages` built the full pairwise score for every pair of doc pages, pushed
   each into both pages' lists, and only then sorted and sliced each list to five. On a 10,000-record fixture that is
   ~50 million pair scores alive at once; the 10,000-record build peaked at 4.3 GB, and the `related` output alone added
   ~2.5 GB. It now keeps a bounded, ordered list of each page's five best relations and inserts a qualifying pair in
   place, so the retained entries are exactly what the file holds. The result is byte-identical: a test proves the
   bounded list equals the old full-matrix result on the shapes that matter (a capped list, a later pair that only ties
   the cap, a pair that beats it, and ties ordered by URL). Peak memory at 10,000 records fell from 4.3 GB to 1.8 GB.

2. **A record page scanned its collection.** `recordPropsOf`, `isFallbackCopy`, the navigation collection list, the URL
   lock, and the `:::` directive context each did `collection.records.find((r) => r.id === id)` for every page. On a
   collection of 25,000 records and 25,000 pages that is 625 million comparisons. A `recordById` helper now builds one
   id index per collection, keyed by the collection object so it never outlives the model, and every one of those call
   sites reads through it. A duplicate id (already an error the loader reports) keeps the first, so the lookup returns
   what the scan returned.

The build is also chunked at the profile seams: `buildRecordPages` already builds page URLs per collection and
language, and `relatedPages` reads its page profiles in chunks of 256 so the parsed trees of one chunk are dropped
before the next. Nothing about the output changes; only what is alive at once does.

## The benchmark contract

`scripts/bench-data.ts` prints a report and reads a budget. Both are now version-1 documents with a fixed key set:

- **Report** — `node`, `platform`, `arch`, optional `cpu` and `theme`, `runs`, and `measurements`. Each measurement has
  `records`, `case` (one of `cold`, `warm`, `one-record`, `search`), `ms`, `peakMb`, and the optional
  `renderedPages`/`cachedPages`/`indexKb`, `cpuMs`/`userMs`/`systemMs`, and `timings` (including an optional `workers`
  object with the render pool's spawn, transfer, init, and render-wait timings when the measured build started a render pool).
- **Budget** — optional `note`, `method`, and `margin`, and a `budgets` map from a record count to its cases, each a row
  of `ms`, optional `cpuMs`, `peakMb`, and optional `indexKb`.

A document with a key the contract does not name is refused at that key with `benchmark.unknown-key`, so a number
renamed under an old key is never read as the old one. `--report <saved.json>` and `--check <budget.json>` read through
the same readers and exit 2 on a refused document, because there is nothing to check.

## The 50,000-record case

The epic adds a benchmark for 50,000 records. A full build of 50,000 pages is far longer than the 10,000-record build
(peak memory ~1.8 GB, time in the tens of minutes on one core), so it runs as its own scheduled job
(`benchmark-large` in `.github/workflows/benchmark.yml`), one cold build at one run, gated on memory rather than a
median time. It is skipped when a release calls the benchmark workflow, so a release keeps the duration it had. The
50,000-record fixture is over the default per-collection limits (10,000 records, 2 MB), so `fixtures/data-large`
names the limits it raises for that size only; the 1,000 and 10,000 fixtures stay byte-identical.

## Diagnostics

| Code | Where | When |
| --- | --- | --- |
| `benchmark.unknown-key` | the document reader | A report or budget holds a key version 1 does not name. |
| `benchmark.case` | the document reader | A measurement or budget row names a case that is not one of the four. |
| `benchmark.number` | the document reader | A number is negative, not finite, or not a number where one is required. |
| `benchmark.records` | the budget reader | A record count is not a whole number written as a string. |
| `benchmark.measurements` / `benchmark.budgets` | the document reader | The required list or map is absent or empty. |

## Fixture and expected results

The fixtures live in `test/fixtures/benchmark/`:

| Fixture | Expected |
| --- | --- |
| `valid-report.json` | Reads without a problem; five measurements across 1,000 and 10,000 records. |
| `unknown-key-report.json` | Refused at `/measurements/0/wallclock`. |
| `valid-budget.json` | Reads without a problem; four cases at two record counts. |
| `unknown-key-budget.json` | Refused at `/budgets/10000/cold/warm`. |

`test/benchmark-contract.test.ts` reads them through the contract and checks the committed `bench/budget.json` and
`bench/budget-large.json`. `test/output-related.test.ts` proves the bounded list equals the old full-matrix result.
`test/verified-change/streaming-scale.test.ts` is case `acc-0210-streaming-scale-3`: it compiles the package into a
temporary folder, builds a generated data site twice to byte-identical output, and checks that the compiled reader
accepts a report and refuses an unknown key.

## Conformance

- `related.json` is byte-identical to the previous implementation on the same model.
- A build's peak memory is bounded per record, not per pair of records.
- A report or budget with an unknown key is refused at that key, with a stable code.
- The 50,000-record case runs in its own scheduled job and does not lengthen a release.

Registering this scenario in the release ledger happens with the release epic, which owns `release/scope.json`; this
note and the acceptance test are the ledger evidence until then.
