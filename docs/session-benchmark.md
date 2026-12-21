# MCP and session efficiency

Status: version 1, specified for 0.2.13 (`0213-gateway-efficiency`, #2224, #2225, #2226, #2227). This note fixes the
public contract. The runner lives in `src/mcp/benchmark.ts`, the reader in `src/runtime/session-benchmark.ts`, and the
entry layer in `src/cli/mcp.ts`; the frozen types ship from `@velella/mizzen/contracts` with
`SESSION_BENCHMARK_VERSION`, and the JSON schema ships as `schema/session-benchmark.schema.json`.

`mizzen mcp --benchmark` measures the four costs the epic is about and prints one versioned report. It serves nothing
and reads no stdin: it builds a scratch copy of the site, measures, prints JSON to stdout, and exits. A human line goes
to stderr.

```bash
mizzen mcp [dir] --theme <dir> --benchmark [--runs <n>]
```

## Version boundary

- `SESSION_BENCHMARK_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with
  `session-benchmark.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a case means, to the set of cases, or to an existing field bumps
  the version.
- The reader is `readSessionBenchmarkReport(value)`. It returns either the report or a list of
  `{ path, code, message }` problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `node`, `platform`, `arch` | yes | The runtime the benchmark ran on, so a published number names its machine. |
| `runs` | yes | How many times the startup and snapshot cases ran. |
| `digest` | yes | SHA-256 of the measured build's output: `path\0sha256` per file, sorted by path, hashed once more. |
| `measurements` | yes | Every case, one per id, in canonical order. |

A **measurement** is `{ case, ms, calls, perCallMs, fingerprints, rebuilds }`.

- `case` is `startup`, `snapshot`, `session`, or `concurrent`, in that order.
- `ms` is the total wall time of the case's operations, in milliseconds. The benchmark report itself never gates on it,
  because a shared runner's time moves; the official baseline records it in `bench/history/performance-baseline.json`
  beside a wall-time ceiling in `bench/budget.json`, checked by `node scripts/bench-baseline.ts`.
- `calls` is the operations the case performed: site opens, snapshot rebuilds, or tool calls. It is at least 1, so a
  run that did nothing cannot read as a measurement.
- `perCallMs` is `ms / calls`.
- `fingerprints` is how many full source-tree walks the case ran. A coalesced concurrent batch runs one, not one per
  call.
- `rebuilds` is how many full builds the case ran. A read-only session runs none after its startup.

## What a report promises

- **Startup builds once.** `startup` opens the site `runs` times and reports their total time. One open performs one
  fingerprint and one build.
- **A snapshot rebuilds once.** `snapshot` adds a page, forces one rebuild, and repeats that for `runs` cycles. Each
  cycle performs one fingerprint and one build — the walk the refresh already needed is the walk the rebuild uses.
- **A long session checks each call once.** `session` makes `calls` sequential `list_pages` calls without changing the
  site. Each call performs exactly one fingerprint and no build. Two walks per call is the regression this case
  catches.
- **Concurrent calls coalesce.** `concurrent` starts `calls` tool calls in one batch. The calls share one refresh, so
  the case performs exactly one fingerprint and no build. Without coalescing it would perform one per call.

The `startup`, `snapshot`, `session`, and `concurrent` counts are deterministic for the same input, and so is `digest`;
two runs agree on them even though `ms` differs. The installed-package acceptance case runs the benchmark twice and
compares those values.

## Diagnostics

The reader reports one problem per refusal, sorted by JSON Pointer and then code:

| Code | Where | Meaning |
| --- | --- | --- |
| `session-benchmark.type` | `""` | The document is not a JSON object. |
| `session-benchmark.unknown-key` | the key | A field version 1 does not name. |
| `session-benchmark.version` | `/version` | The version is not `1`. |
| `session-benchmark.string` | `/node`, `/platform`, `/arch` | The value is not a non-empty string. |
| `session-benchmark.runs` | `/runs` | `runs` is not a whole number of at least 1. |
| `session-benchmark.digest` | `/digest` | The digest is not 64 lowercase hexadecimal characters. |
| `session-benchmark.measurements` | `/measurements` | The value is not a non-empty array. |
| `session-benchmark.measurement` | `/measurements/<i>` | One entry is not an object. |
| `session-benchmark.case` | `/measurements/<i>/case` | The case is not one of the four. |
| `session-benchmark.duplicate-case` | `/measurements/<i>/case` | A case appears more than once. |
| `session-benchmark.missing-case` | `/measurements` | A case is absent. |
| `session-benchmark.number` | `/measurements/<i>/ms`, `/perCallMs` | A time is not a finite number of at least 0. |
| `session-benchmark.calls` | `/measurements/<i>/calls` | `calls` is not a whole number of at least 1. |
| `session-benchmark.count` | `/measurements/<i>/fingerprints`, `/rebuilds` | A count is not a whole number of at least 0. |

An unknown `--benchmark` input — an option the parser does not know, or a `--runs` value that is not a whole number of
at least one — is refused with exit `2` before the benchmark starts.

## What the epic changed

- A refresh computes the source fingerprint once and hands it to the rebuild, so a refresh walks the tree once instead
  of twice.
- Concurrent calls share one in-flight refresh, so a batch of `n` calls walks the tree once instead of `n` times.
- The benchmark's `fingerprints` counts are the deterministic evidence of both changes.
