/**
 * Turn a recorded trace into an {@link ActionableReport}: the slowest stage, the decisions that explain the work, the
 * events that failed, and the next action.
 *
 * A trace already records each event's stage, status, reason, optional position, and optional duration, so the report
 * is derived and never measured twice. The bottleneck is the stage with the largest recorded duration; when no stage
 * recorded one, it is the stage with the most events. Rebuild causes are the recorded decisions, refusals, and
 * approvals with a reason. Failures are the events that failed or were refused. Nothing here reads a clock, a file, or
 * a model, so the same trace always gives the same report.
 */
import type { ActionableCause, ActionableFailure, ActionableFix, ActionableReport } from "../contracts/actionable.ts";
import type { SourcePos } from "../contracts/source.ts";
import type { TraceDocument, TraceEvent, TraceStage } from "../contracts/trace.ts";
import { actionableReport } from "./parse.ts";

/** Every stage, in the order the report breaks ties. */
const STAGES: readonly TraceStage[] = ["context", "edit", "verify", "decision", "handoff"];

/** One stage's recorded work. */
interface StageWork {
  readonly stage: TraceStage;
  readonly events: number;
  readonly ms: number;
}

/** The position an event recorded, when it carries both a file and a span. */
function eventPos(event: TraceEvent): SourcePos | undefined {
  const span = event.links?.span;
  if (event.file === undefined || span === undefined) return undefined;
  return { file: event.file, line: span.line, column: span.column, endLine: span.endLine, endColumn: span.endColumn };
}

/** The stage with the largest duration, or the most events when no stage recorded one. */
function bottleneckOf(work: readonly StageWork[]): ActionableReport["bottleneck"] {
  const timed = work.filter((row) => row.ms > 0);
  if (timed.length > 0) {
    const top = timed.reduce((best, row) => (row.ms > best.ms ? row : best));
    return {
      kind: "stage",
      id: top.stage,
      detail: `${top.stage} is the slowest stage: it recorded ${top.ms} ms across ${top.events} event${top.events === 1 ? "" : "s"}.`,
      measure: { unit: "ms", value: top.ms },
    };
  }
  const used = work.filter((row) => row.events > 0);
  if (used.length > 0) {
    const top = used.reduce((best, row) => (row.events > best.events ? row : best));
    return {
      kind: "stage",
      id: top.stage,
      detail: `${top.stage} recorded the most events (${top.events}); no stage recorded a duration.`,
      measure: { unit: "events", value: top.events },
    };
  }
  return {
    kind: "stage",
    id: "none",
    detail: "The trace recorded no event, so it names no bottleneck.",
    measure: { unit: "events", value: 0 },
  };
}

/** The reasons the trace recorded, deduplicated in event order. */
function rebuildOf(trace: TraceDocument): ActionableCause[] {
  const causes: ActionableCause[] = [];
  const seen = new Set<string>();
  for (const event of trace.events) {
    if (event.reason === undefined) continue;
    const output = event.result ?? undefined;
    const key = `${event.reason}\u0000${output ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pos = eventPos(event);
    causes.push({
      kind: "event",
      detail: event.reason,
      ...(output === undefined ? {} : { output }),
      ...(pos === undefined ? {} : { pos }),
    });
  }
  return causes;
}

/** The events that failed or were refused, in event order. */
function failuresOf(trace: TraceDocument): ActionableFailure[] {
  return trace.events.flatMap((event) => {
    if (event.status !== "failed" && event.status !== "refused") return [];
    const pos = eventPos(event);
    return [{
      code: event.status === "failed" ? "actionable.failed" : "actionable.refused",
      detail: `${event.capability} ${event.status}${event.reason === undefined ? "" : `: ${event.reason}`}`,
      sequence: event.sequence,
      ...(pos === undefined ? {} : { pos }),
      ...(event.result === null ? {} : { output: event.result }),
    }];
  });
}

/** The next actions: resolve every failure, then shrink the slowest stage. */
function fixOf(trace: TraceDocument, bottleneck: ActionableReport["bottleneck"]): ActionableFix[] {
  const fixes: ActionableFix[] = [];
  const seen = new Set<string>();
  const add = (fix: ActionableFix): void => {
    const key = `${fix.code}\u0000${fix.detail}\u0000${fix.pos?.file ?? ""}:${fix.pos?.line ?? 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    fixes.push(fix);
  };
  for (const event of trace.events) {
    if (event.status !== "failed" && event.status !== "refused") continue;
    const pos = eventPos(event);
    add({
      code: "actionable.rerun-failed",
      detail: `Resolve ${event.capability}${pos === undefined ? "" : ` at ${pos.file}:${pos.line}`} and re-run the ${event.stage} stage.`,
      ...(pos === undefined ? {} : { pos }),
    });
  }
  if (bottleneck.measure.unit === "ms" && bottleneck.measure.value > 0) {
    add({
      code: "actionable.slowest-stage",
      detail: `Spend less time in the ${bottleneck.id} stage: it recorded ${bottleneck.measure.value} ms, the largest share.`,
    });
  }
  return fixes;
}

/** The actionable report for one recorded trace. */
export function actionableTraceReport(trace: TraceDocument): ActionableReport {
  const work: StageWork[] = STAGES.map((stage) => {
    const events = trace.events.filter((event) => event.stage === stage);
    return { stage, events: events.length, ms: events.reduce((sum, event) => sum + (event.durationMs ?? 0), 0) };
  });
  const bottleneck = bottleneckOf(work);
  return actionableReport({
    source: "trace",
    bottleneck,
    rebuild: rebuildOf(trace),
    fix: fixOf(trace, bottleneck),
    failures: failuresOf(trace),
  });
}
