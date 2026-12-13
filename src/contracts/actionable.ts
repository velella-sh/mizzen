/**
 * The Actionable Observability contract: one versioned report that connects an observed build or trace to the
 * bottleneck, the reason the work happened, and the next action. Both public entry points — `mizzen build --report`
 * and `mizzen trace show` — render this document, so a reader never has to open a second tool to learn what to do.
 *
 * The report carries no hidden telemetry: every field is derived from the build's own invalidation plan or the trace's
 * own recorded events, and timing is used only when the trace recorded it. A failure names a stable code and, when the
 * source has one, an exact position. The document is closed: a reader refuses an unknown key instead of dropping it.
 *
 * The runtime lives in `../actionable/`; these are the frozen types a consumer reads. A change to a field here is a
 * contract change and bumps `ACTIONABLE_REPORT_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The only actionable report version. */
export type ActionableReportVersion = 1;

/** What the report explains: a warm build's rebuild or a recorded agent trace. */
export type ActionableSource = "trace" | "build";

/** The unit a bottleneck is measured in: recorded milliseconds, recorded events, or an output's causes. */
export type ActionableMeasureUnit = "ms" | "events" | "causes";

/** The one thing worth looking at first, and the measurement that made it the bottleneck. */
export interface ActionableBottleneck {
  /** Whether the bottleneck is a build stage or one output. */
  readonly kind: "stage" | "output";
  /** The stage id, the output URL, or `none` when the source recorded nothing. */
  readonly id: string;
  /** One sentence that says what the bottleneck is and why it is first. */
  readonly detail: string;
  /** The number behind the choice, in a unit a reader can compare. */
  readonly measure: {
    readonly unit: ActionableMeasureUnit;
    readonly value: number;
  };
}

/** Why the observed work happened: a recorded decision, a changed input, or a full-build reason. */
export interface ActionableCause {
  /** What kind of cause this is; `event` is a recorded decision, refusal, or approval. */
  readonly kind: "changed" | "deleted" | "renamed" | "global" | "unknown" | "event";
  /** One sentence that names the cause, such as a decision reason or an invalidation chain. */
  readonly detail: string;
  /** The output or result the cause affects, when it names one. */
  readonly output?: string;
  /** Where the cause is, when the source recorded a position. */
  readonly pos?: SourcePos;
}

/** One concrete next action, with a stable code so a tool can group or suppress it. */
export interface ActionableFix {
  /** Stable identifier, such as `actionable.inspect-input`. */
  readonly code: string;
  /** What to do next, in one sentence. */
  readonly detail: string;
  /** Where to look, when the source recorded a position. */
  readonly pos?: SourcePos;
}

/** One failure the report locates, so a reader can jump to it instead of searching. */
export interface ActionableFailure {
  /** Stable identifier, such as `actionable.failed` or `actionable.refused`. */
  readonly code: string;
  /** What failed, in one sentence. */
  readonly detail: string;
  /** Where it failed, when the source recorded a position. */
  readonly pos?: SourcePos;
  /** The trace event sequence, when the source is a trace. */
  readonly sequence?: number;
  /** The output the failure belongs to, when the source is a build. */
  readonly output?: string;
}

/** The report both public entry points render. */
export interface ActionableReport {
  /** The report version. Only 1 exists. */
  readonly version: ActionableReportVersion;
  /** Whether this report came from a build or a trace. */
  readonly source: ActionableSource;
  /** The one thing worth looking at first. */
  readonly bottleneck: ActionableBottleneck;
  /** Why the observed work happened, in first-appearance order. */
  readonly rebuild: readonly ActionableCause[];
  /** The next actions, in the order a reader should take them. */
  readonly fix: readonly ActionableFix[];
  /** The failures the source recorded, each with a stable code and, when known, a position. */
  readonly failures: readonly ActionableFailure[];
}

/** One reason a serialized document is not the shape this version reads, positioned by JSON Pointer. */
export interface ActionableReportProblem {
  /** JSON Pointer to the offending value, such as `/rebuild/1/kind`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `actionable.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface ActionableReportParseResult {
  readonly report?: ActionableReport;
  readonly problems: readonly ActionableReportProblem[];
}
