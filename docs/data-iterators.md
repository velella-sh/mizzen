# Lazy data processing

Status: version 1, specified for 0.2.11 (`0211-data-iterators`, #2120, #2136, #2137, #2138). This note fixes the public
contract. The runtime that derives the report lives in `src/data/iterators.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `DATA_ITERATOR_VERSION`, and the JSON schema ships as
`schema/data-iterators.schema.json`.

A site's records are read once and processed one at a time. A transformation step maps one record, a `filter` drops or
keeps one, and an aggregation folds one record into an accumulator per group instead of collecting the records it
summarized. The report makes that seam observable: `mizzen data transform --json` prints it under `iterators`, beside
the preview's sample. The store is a report, not an output: nothing here is written to the site.

## Version boundary

- `DATA_ITERATOR_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with
  `data-iterator.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a step means, to how a source is read, or to an existing field
  bumps the version.
- The reader is `parseDataIteratorReport(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `collections` | yes | One entry per collection the config declares, in config order. |

A **collection** is `{ name, source, read, records, held, materialized, operators }`.

- `read` is how the source's bytes were read: `whole` for a YAML, JSON, or CSV file, an `https:` source, or a package;
  `lines` for an NDJSON source, read one record per line; `rows` for a SQLite database, read one row at a time.
- `records` is `{ read, kept }`: what the source gave, and what the collection keeps after validation.
- `held` is `{ records }`: what the finished collection holds. A build keeps its records because pages read them more
  than once, so `materialized` is `true`; `held.records` matches `records.kept`.
- `operators` is every step that touched the records, in the order it ran, and is empty for a collection with no rules.

An **operator** is `{ name, kind, mode, buffered }`.

- `name` is `transform:<rule>` for a transformation step, using the step's `id` or `step-<position>`, and the operator's
  own name — `join`, `aggregate` — otherwise.
- `kind` is `transform`, `filter`, `select`, `remove`, `dedupe`, `join`, or `aggregate`.
- `mode` is `streaming` when the step emits a record as it reads it, and `blocking` when it must read ahead.
- `buffered` is how many records the step holds at once. A streaming step holds exactly one; a blocking step holds what
  it indexed — a join holds the records of its secondary sources, and an aggregate holds one accumulator per group.

## What a report promises

- **A transformation step streams.** `transform`, `filter`, `select`, `remove`, and `dedupe` read one record at a time.
  `dedupe` keeps only the keys it has seen, not the records themselves. So a rule chain of any length costs one working
  array, not one copy of every record per step.
- **An aggregation keeps accumulators.** `aggregate` folds each record into a counter, a running total, a set of distinct
  values, or a bound per group; it never keeps the group's records. A summary of 160,000 source rows over eight groups
  adds a few megabytes of identifiers, not the fifty or more megabytes of the records themselves. The `inputs` field a
  summary record carries is the group members' ids, which is what the dependency graph reads.
- **A join indexes its secondaries.** `join` reads its own source and then indexes each secondary source by key; the
  primary side is streamed through that index. It is `blocking` because it must hold the sources it indexed.
- **Byte-identical for equivalent loads.** Collections are in config order, and the report holds no timestamp or
  unordered map, so two loads over the same input serialize the same bytes, with one trailing LF.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
report.

| Code | When |
| --- | --- |
| `data-iterator.type` | The document, or one field, has the wrong JSON type. |
| `data-iterator.version` | `version` is not 1. |
| `data-iterator.unknown-key` | A top-level field version 1 does not name. |
| `data-iterator.collection` | A collection has an unknown read kind, a non-numeric count, a non-boolean `materialized`, or an unknown key. |
| `data-iterator.operator` | An operator has no name, an unknown kind or mode, a non-numeric `buffered`, or an unknown key. |

## Fixtures and tests

`test/fixtures/verified-change/data-iterators/` holds the representative cases:

- `report-streaming.json` — a YAML collection read whole and an NDJSON collection read line by line, every step
  `streaming`.
- `report-blocking.json` — an aggregate and a join, each `blocking`, each naming how many records it holds.
- `report-invalid.json` — one value for every diagnostic above, with the positioned problems it must produce.
- `expected.json` — the pinned cases, their read kinds, their blocking operators, and the exact code and path of each
  problem.

`test/data-iterators-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/data-iterators.test.ts` runs the real CLI: an NDJSON collection is read line by line, every rule streams one
record, a joined collection blocks on what it indexed, and two runs write the same bytes.
`test/data-iterators-memory.test.ts` loads the same source with and without an aggregate and proves the aggregate's
retained memory does not grow with the source. `test/verified-change/data-iterators.test.ts` is case
`acc-0211-data-iterators`: it packs and installs the package and runs the installed binary, confirming the report from
the artifact a user installs.
