/**
 * The MCP and Session Efficiency contract (`0213-gateway-efficiency`, #2224–#2227): what one session benchmark
 * measured, as a versioned `SessionBenchmarkReport` that `mizzen mcp --benchmark` prints.
 *
 * The benchmark is the public record of the epic's outcome: it measures MCP startup, a snapshot rebuild after a source
 * change, a long read-only session, and a batch of concurrent calls, and it reports the work each case did beside its
 * time. `fingerprints` and `rebuilds` are the deterministic half — a coalesced concurrent batch must run one source walk,
 * not one per call — so two runs over the same input write the same counts and the same output digest even though their
 * times differ.
 *
 * The runner lives in `../mcp/benchmark.ts`, the reader in `../runtime/session-benchmark.ts`; these are the frozen types
 * a consumer reads. A change to a field here is a contract change and bumps `SESSION_BENCHMARK_VERSION` in `version.ts`.
 */

/** The version this build writes and reads. */
export type SessionBenchmarkVersion = 1;

/** The four costs the benchmark measures, in the order a report lists them. */
export type SessionBenchmarkCase = "startup" | "snapshot" | "session" | "concurrent";

/** One measured case: its total time, the operations it performed, and the work it did. */
export interface SessionBenchmarkMeasurement {
  /** Which cost this measured. */
  readonly case: SessionBenchmarkCase;
  /** Total wall time of the case's operations, in milliseconds. Information, never deterministic across machines. */
  readonly ms: number;
  /** Operations the case performed: site opens, snapshot rebuilds, or tool calls. Always at least 1. */
  readonly calls: number;
  /** `ms` divided by `calls`: the mean cost of one operation in milliseconds. */
  readonly perCallMs: number;
  /** Full source-tree fingerprints the case ran. A coalesced concurrent batch runs one, not one per call. */
  readonly fingerprints: number;
  /** Full builds the case ran. An unchanged session runs none after its startup. */
  readonly rebuilds: number;
}

/** The report one benchmark run prints. */
export interface SessionBenchmarkReport {
  /** The report format. Only 1 exists. */
  readonly version: SessionBenchmarkVersion;
  /** The Node version the benchmark ran on. */
  readonly node: string;
  /** The platform, such as `linux`. */
  readonly platform: string;
  /** The architecture, such as `x64`. */
  readonly arch: string;
  /** How many times the startup and snapshot cases ran; the session and concurrent cases run one batch. */
  readonly runs: number;
  /** SHA-256 of the measured build's output: `path\0sha256` per file, sorted by path, hashed once more. Deterministic for the same input. */
  readonly digest: string;
  /** Every case, one per {@link SessionBenchmarkCase}, in canonical order. */
  readonly measurements: readonly SessionBenchmarkMeasurement[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface SessionBenchmarkProblem {
  /** JSON Pointer to the offending value, such as `/measurements/1/calls`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `session-benchmark.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface SessionBenchmarkParseResult {
  readonly report?: SessionBenchmarkReport;
  readonly problems: readonly SessionBenchmarkProblem[];
}
