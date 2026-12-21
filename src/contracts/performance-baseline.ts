/**
 * The Official Performance Baseline contract (`0214-final-performance-baseline`, #2260–#2263): the versioned budget in
 * `bench/budget.json` and the recorded baseline history in `bench/history/performance-baseline.json`.
 *
 * Version 1 covers every performance dimension the epic names: the data benchmark's cold, warm, one-record, and search
 * cases, peak memory (`peakMb`), and the MCP gateway's startup, snapshot, session, and concurrent cases. Both documents
 * list the same six-item `scope` in canonical order. A document with an unknown key, a missing scope entry, or a value
 * outside its shape is refused with a stable `performance-baseline.*` code positioned at the offending line and column.
 *
 * The frozen types live here; the positioned readers and the regression check live in
 * `src/runtime/performance-baseline.ts`.
 */
import type { DataBenchmarkBudgetRow, DataBenchmarkCase } from "./benchmark.ts";
import type { SessionBenchmarkCase } from "./session-benchmark.ts";
import type { SourcePos } from "./source.ts";

/** The version this build writes and reads. */
export type PerformanceBaselineVersion = 1;

/** The performance dimensions a baseline records and a budget may gate, in canonical scope order. */
export type PerformanceBaselineScope = "cold" | "warm" | "one-record" | "memory" | "search" | "gateway";

/** The four gateway cases a baseline measures, in report order. */
export type PerformanceBaselineGatewayCase = SessionBenchmarkCase;

/** One gateway budget row: the ceiling for the case's wall time in milliseconds. */
export interface PerformanceBaselineGatewayBudgetRow {
  /** Wall-time limit in milliseconds, a finite number of at least 0. */
  readonly ms: number;
}

/** The gateway part of a baseline budget: one row per gateway case. */
export type PerformanceBaselineGatewayBudget = Readonly<Record<PerformanceBaselineGatewayCase, PerformanceBaselineGatewayBudgetRow>>;

/** The budget in `bench/budget.json`: the data benchmark budget plus the gateway ceilings and the baseline scope. */
export interface PerformanceBaselineBudget {
  /** The budget format. Only 1 exists. */
  readonly version: PerformanceBaselineVersion;
  /** Every dimension this version covers, in canonical order. */
  readonly scope: readonly PerformanceBaselineScope[];
  /** A prose note on where the numbers came from; never read by the check. */
  readonly note?: string;
  /** A prose note on the measuring method; never read by the check. */
  readonly method?: string;
  /** The multiplier each measured number was given before it became a budget. */
  readonly margin?: Readonly<Record<string, number>>;
  /** Data budgets keyed by record count, then by case name. */
  readonly budgets: Readonly<Record<string, Readonly<Record<string, DataBenchmarkBudgetRow>>>>;
  /** Gateway time ceilings keyed by gateway case. */
  readonly gateway: PerformanceBaselineGatewayBudget;
}

/** One recorded data benchmark baseline: the data cases and peak memory at one record count. */
export interface PerformanceBaselineDataRecord {
  /** Discriminator for a data benchmark record. */
  readonly kind: "data";
  /** Records the measured site held, a whole number of at least 1. */
  readonly records: number;
  /** The benchmark case the measurement ran. */
  readonly case: DataBenchmarkCase;
  /** Median wall time in milliseconds. */
  readonly ms: number;
  /** Median CPU time in milliseconds, when the report recorded it. */
  readonly cpuMs?: number;
  /** Median peak resident memory in megabytes; the record for the `memory` scope. */
  readonly peakMb: number;
  /** Search index size in kilobytes, for the `search` case. */
  readonly indexKb?: number;
}

/** One recorded gateway baseline: the deterministic counts plus the measured wall time of one gateway case. */
export interface PerformanceBaselineGatewayRecord {
  /** Discriminator for a gateway record. */
  readonly kind: "gateway";
  /** The gateway case the measurement ran. */
  readonly case: PerformanceBaselineGatewayCase;
  /** Measured wall time in milliseconds. */
  readonly ms: number;
  /** Operations the case performed, a whole number of at least 1. */
  readonly calls: number;
  /** `ms` divided by `calls`, in milliseconds. */
  readonly perCallMs: number;
  /** Full source-tree fingerprints the case ran. */
  readonly fingerprints: number;
  /** Full builds the case ran. */
  readonly rebuilds: number;
}

/** One recorded baseline in the history, either a data measurement or a gateway measurement. */
export type PerformanceBaselineHistoryRecord = PerformanceBaselineDataRecord | PerformanceBaselineGatewayRecord;

/** The baseline history file: every recorded baseline for version 1 in canonical order. */
export interface PerformanceBaselineHistory {
  /** The history format. Only 1 exists. */
  readonly version: PerformanceBaselineVersion;
  /** Every dimension the history covers, in canonical order. */
  readonly scope: readonly PerformanceBaselineScope[];
  /** Recorded baselines, in canonical order: data records by record count then case, then gateway records by case. */
  readonly records: readonly PerformanceBaselineHistoryRecord[];
}

/** One reason a baseline document was refused: where it sits, a stable code, and what to do. */
export interface PerformanceBaselineProblem {
  /** JSON Pointer to the offending value, such as `/gateway/startup/ms`; `""` is the whole document. */
  readonly path: string;
  /** Stable code, such as `performance-baseline.unknown-key`. */
  readonly code: string;
  /** What is wrong, in one sentence. */
  readonly message: string;
  /** Line and column of the offending key or value. */
  readonly pos?: SourcePos;
}

/** A budget read from an untrusted text: the budget, or every reason it was refused. */
export interface PerformanceBaselineBudgetResult {
  readonly budget?: PerformanceBaselineBudget;
  readonly problems: readonly PerformanceBaselineProblem[];
}

/** A history read from an untrusted text: the history, or every reason it was refused. */
export interface PerformanceBaselineHistoryResult {
  readonly history?: PerformanceBaselineHistory;
  readonly problems: readonly PerformanceBaselineProblem[];
}

/** One finding from comparing recorded history with the budget: a regression or a missing record. */
export interface PerformanceBaselineFinding {
  /** Stable code: `performance-baseline.regressed`, `performance-baseline.missing-baseline`, or `performance-baseline.missing-budget`. */
  readonly code: string;
  /** JSON Pointer into the budget file the finding is about. */
  readonly path: string;
  /** What is over or missing, in one sentence. */
  readonly message: string;
  /** Line and column in the budget file, when a position map was supplied. */
  readonly pos?: SourcePos;
}

/** The outcome of checking history against a budget: every finding, sorted by path then code. */
export interface PerformanceBaselineCheckResult {
  readonly findings: readonly PerformanceBaselineFinding[];
}

/** A position lookup from a JSON Pointer to a source location, usually built from the parsed budget text. */
export type PerformanceBaselinePosition = (pointer: string) => SourcePos | undefined;
