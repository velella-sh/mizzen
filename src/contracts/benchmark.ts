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

/** The render pool's setup and wait times, recorded when a benchmark build started a render pool. */
export interface DataBenchmarkWorkers {
  /** The worker threads the pool was asked to start. */
  readonly count: number;
  /** Creating the worker threads, in whole milliseconds. */
  readonly spawnMs: number;
  /** Serializing the site snapshot once and sending it to every worker, in whole milliseconds. */
  readonly transferMs: number;
  /** Waiting for every worker to load the theme and report ready or fail, in whole milliseconds. */
  readonly initMs: number;
  /** Waiting for worker page results while outputs rendered pages, in whole milliseconds. */
  readonly renderWaitMs: number;
}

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
  /** Render pool setup and wait times, present when the measured build started a render pool. */
  readonly workers?: DataBenchmarkWorkers;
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
  /** Output files written because their bytes changed (`0213-large-site-incremental`); selective writes. Absent from older reports. */
  readonly writtenFiles?: number;
  /** Output files linked from the previous build because their bytes did not change. Absent from older reports. */
  readonly reusedFiles?: number;
  /** Pages whose dependencies were replayed from a persisted slice rather than read again. Absent from older reports. */
  readonly persistedDeps?: number;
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

/** One field of a measurement or budget row that a ratchet can hold a ceiling for. */
export type DataBenchmarkMetric = "ms" | "cpuMs" | "peakMb" | "indexKb";

/**
 * The performance budget ratchet (`0212-performance-ratchet`): the ceilings a committed `bench/budget.json` may only
 * tighten toward, keyed by record count and then case. It is the same document shape as a budget, so the two are read
 * side by side: the ratchet records where each limit stood when it was last accepted, and a budget row above its
 * ceiling — or a row the ratchet names that the budget dropped — is a regression. The ratchet never gates a measurement;
 * it gates the committed budget, so a change that silently raises a limit fails before CI measures anything.
 */
export interface DataBenchmarkRatchet {
  /** A prose note on where the ceilings came from; never read by the check. */
  readonly note?: string;
  /** A prose note on the tightening rule; never read by the check. */
  readonly method?: string;
  /** Ceilings keyed by record count, then by case name, then by metric. */
  readonly budgets: Readonly<Record<string, Readonly<Record<string, Readonly<Partial<Record<DataBenchmarkMetric, number>>>>>>>;
}

/** A ratchet read from an untrusted document: the ratchet, or every reason it was refused. */
export interface DataBenchmarkRatchetResult {
  readonly ratchet?: DataBenchmarkRatchet;
  readonly problems: readonly DataBenchmarkProblem[];
}

/** One finding from checking a committed budget against its ratchet: a loose or dropped limit with a stable code. */
export interface DataBenchmarkRatchetFinding {
  /** Stable code: `benchmark.ratchet-loosened` or `benchmark.ratchet-dropped`. */
  readonly code: string;
  /** JSON pointer into the budget file the finding is about, such as `/budgets/10000/cold/cpuMs`. */
  readonly path: string;
  /** What is loose, in one sentence. */
  readonly message: string;
  /** The metric the finding is about. */
  readonly metric: DataBenchmarkMetric;
  /** The record count and case the finding is about. */
  readonly records: number;
  readonly case: DataBenchmarkCase;
}

/** The result of checking a committed budget against its ratchet. */
export interface DataBenchmarkRatchetCheck {
  /** The loose or dropped limits, sorted by records, case, then metric. */
  readonly findings: readonly DataBenchmarkRatchetFinding[];
  /**
   * The ratchet lowered to the committed budget's own numbers, only where a row is below its ceiling. A caller writes it
   * back after it lowers the budget, so the next checkout can only tighten further. It is absent when the budget already
   * loosened a limit, because writing a looser ratchet would hide the regression.
   */
  readonly next?: DataBenchmarkRatchet;
  /** How many ceilings tightened, for a summary line. */
  readonly tightened: number;
}
