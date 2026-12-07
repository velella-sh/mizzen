/**
 * The data benchmark contract (`0210-streaming-scale`): the document `scripts/bench-data.ts` prints, the stage
 * timings one measurement carries, and the budget file it is checked against.
 *
 * The benchmark is the public entry point for memory-efficient processing at scale. Its report and budget are JSON
 * documents a consumer reads offline. Version 1 owns the key set of both: a document with a key version 1 does not
 * name is refused with a diagnostic that points at the key, never read and ignored, so a changed number can never be
 * mistaken for an unchanged one. The types here are type-only; the readers that validate an untrusted document live in
 * `src/runtime/benchmark.ts`.
 */

/** One case the benchmark measures: a cold build, a warm whole-build cache hit, a build after one record changed, and the search index alone. */
export type DataBenchmarkCase = "cold" | "warm" | "one-record" | "search";

/** Where one build spent its wall time, in milliseconds. */
export interface DataBenchmarkStages {
  /** Reading the site and building its model: config, discovery, front matter, Markdown, HTML, collections, and evidence. */
  readonly dataMs: number;
  /** Rendering pages through the theme, summed over every page the build rendered. */
  readonly renderMs: number;
  /** Running the outputs and checking their files, not counting the page renders they asked for. */
  readonly outputsMs: number;
  /** Writing the site, the manifest, and the cache entry. */
  readonly writeMs: number;
}

/** One measured case at one record count: the median of its runs. */
export interface DataBenchmarkMeasurement {
  /** Records the generated site held. */
  readonly records: number;
  /** Which of the four cases this is. */
  readonly case: DataBenchmarkCase;
  /** Median wall time of the runs, in milliseconds. Information once a budget gates CPU time. */
  readonly ms: number;
  /** Median CPU time (user plus system) of the build process, in milliseconds. Absent from reports saved before it was recorded. */
  readonly cpuMs?: number;
  /** Median user CPU time of the build process, in milliseconds. */
  readonly userMs?: number;
  /** Median system CPU time of the build process, in milliseconds. */
  readonly systemMs?: number;
  /** Median peak resident memory of the build process, in megabytes. This is what the memory budget gates. */
  readonly peakMb: number;
  /** Doc pages the build rendered, as a median over the runs. Absent from a history entry that does not keep it. */
  readonly renderedPages?: number;
  /** Doc pages served from the per-page render cache, as a median over the runs. Absent from a history entry that does not keep it. */
  readonly cachedPages?: number;
  /** Size of the search index in kilobytes for the `search` case; `0` for the others. Absent from a history entry that does not keep it. */
  readonly indexKb?: number;
  /** Median of each build stage's time; absent for `search` and for `warm`, where no stage ran. */
  readonly timings?: DataBenchmarkStages;
}

/** The report one benchmark run prints. */
export interface DataBenchmarkReport {
  /** The Node version the benchmark ran on. */
  readonly node: string;
  /** The platform, such as `linux`. */
  readonly platform: string;
  /** The architecture, such as `x64`. */
  readonly arch: string;
  /** The CPU model, so a published table says which machine its numbers belong to. */
  readonly cpu?: string;
  /** The theme version the benchmark rendered with. */
  readonly theme?: string;
  /** How many times each case ran; the report holds the median. */
  readonly runs: number;
  /** One entry per record count and case. */
  readonly measurements: readonly DataBenchmarkMeasurement[];
}

/** One budgeted case: the limits a measurement of it may not exceed. */
export interface DataBenchmarkBudgetRow {
  /** Wall-time limit in milliseconds. Information when `cpuMs` is set, else gated. */
  readonly ms: number;
  /** CPU-time limit in milliseconds; when present it is the time that is gated. */
  readonly cpuMs?: number;
  /** Peak-memory limit in megabytes. Always gated. */
  readonly peakMb: number;
  /** Search-index size limit in kilobytes, for the `search` case. */
  readonly indexKb?: number;
}

/** The budget file `--check` reads: a limit per record count and case. */
export interface DataBenchmarkBudget {
  /** A prose note on where the numbers came from; never read by the check. */
  readonly note?: string;
  /** A prose note on the measuring method; never read by the check. */
  readonly method?: string;
  /** The multiplier each measured number was given before it became a budget. */
  readonly margin?: Readonly<Record<string, number>>;
  /** Budgets keyed by record count, then by case name. */
  readonly budgets: Readonly<Record<string, Readonly<Record<string, DataBenchmarkBudgetRow>>>>;
}

/** One reason a document was refused: where the key sits, a stable code, and what to do. */
export interface DataBenchmarkProblem {
  /** JSON pointer to the offending value, such as `/measurements/0/peakMb`; `""` is the whole document. */
  readonly path: string;
  /** Stable code, such as `benchmark.unknown-key`. */
  readonly code: string;
  /** What is wrong, in one sentence. */
  readonly message: string;
}

/** A report read from an untrusted document: the report, or every reason it was refused. */
export interface DataBenchmarkReportResult {
  readonly report?: DataBenchmarkReport;
  readonly problems: readonly DataBenchmarkProblem[];
}

/** A budget read from an untrusted document: the budget, or every reason it was refused. */
export interface DataBenchmarkBudgetResult {
  readonly budget?: DataBenchmarkBudget;
  readonly problems: readonly DataBenchmarkProblem[];
}
