/**
 * The public Long-Running Reliability contract (#2159, #2173, #2174, #2175): what one soak run found, as a versioned
 * `SoakReport` that `mizzen soak` writes to `.mizzen/soak.json`.
 *
 * A docs engine is only dependable if it stays dependable while it keeps running. This report is the public record of
 * that promise: it repeats a build, drives a long-running watch session, runs concurrent gateway calls, and recovers
 * from a crash — then names what each scenario left behind. Every scenario either leaves the reference bytes exactly
 * as they were and leaks no state, process, or memory, or reports the leak it found.
 *
 * The runtime lives in `../soak/run.ts`; these are the frozen types a consumer reads. A change to a field here is a
 * contract change and bumps `SOAK_REPORT_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The four long-running situations a soak exercises, in the order a report lists them. */
export type SoakScenarioId = "repeated-builds" | "watch-session" | "concurrent-gateway" | "crash-recovery";

/** What one scenario produced: the reference bytes and no leak, output or state that must never have leaked, or a check the platform cannot run. */
export type SoakStatus = "passed" | "failed" | "skipped";

/** What a scenario checks for after it stops, so a leak names its own kind instead of a bare failure. */
export type SoakLeakKind = "staging" | "temporary" | "resource" | "lock";

/** One kind of leak and how many of it the scenario found after it stopped. */
export interface SoakLeak {
  /** What leaked: a build staging folder, a temporary folder, an open resource, or a cache lock. */
  readonly kind: SoakLeakKind;
  /** How many were found; always at least 1. */
  readonly count: number;
}

/** One long-running situation and its outcome: a stable id, what happened, and the facts a reader checks it with. */
export interface SoakScenario {
  /** The situation this scenario exercised. */
  readonly id: SoakScenarioId;
  /** `passed` when the reference bytes came back and nothing leaked, `skipped` when the platform cannot run it, `failed` otherwise. */
  readonly status: SoakStatus;
  /** How many times the scenario repeated its operation: builds, rebuilds, calls, or recovery attempts. Always at least 1. */
  readonly cycles: number;
  /** SHA-256 of the output the scenario left; present exactly when `status` is `passed`. */
  readonly digest?: string;
  /** How many output files the scenario verified; present exactly when `status` is `passed`. */
  readonly files?: number;
  /** What the scenario left behind, when it leaked something; present only when `status` is `failed` and a leak was found. */
  readonly leaks?: readonly SoakLeak[];
  /** Why the platform could not run the scenario; present exactly when `status` is `skipped`. */
  readonly note?: string;
  /** Where a `failed` scenario points, so a failure names the state or output it found. Present when `status` is `failed`. */
  readonly pos?: SourcePos;
}

/** The report: the reference output's digest and one entry per scenario, in canonical order. */
export interface SoakReport {
  /** SHA-256 of the reference output: `path\0sha256` of every file, sorted by path, hashed once more. */
  readonly digest: string;
  /** Every scenario, one per {@link SoakScenarioId}, in canonical order. */
  readonly scenarios: readonly SoakScenario[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface SoakProblem {
  /** JSON Pointer to the offending value, such as `/scenarios/2/status`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `soak.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface SoakParseResult {
  readonly report?: SoakReport;
  readonly problems: readonly SoakProblem[];
}
