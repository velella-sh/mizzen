/**
 * Turn a warm build's {@link InvalidationPlan} into an {@link ActionableReport}: the widest rebuild, why it happened, and
 * the next action.
 *
 * The plan already carries every changed input, the shortest causal chain to each rebuilt output, and the reason a full
 * build was the only safe answer, so the report is a projection and never a second read of the site. The bottleneck is
 * the output reached by the most causes; when the plan is complete, the bottleneck is the full-build reason itself. A
 * fix names the changed input to inspect or the graph entry to add, at the input's own position when the plan has one.
 * Every list is sorted, so the same plan always gives the same report.
 */
import type { ActionableCause, ActionableFailure, ActionableFix, ActionableReport } from "../contracts/actionable.ts";
import type { InvalidationPlan, InvalidationReasonKind, InvalidationStep, PlannedChange } from "../contracts/invalidation.ts";
import type { SourcePos } from "../contracts/source.ts";
import { actionableReport } from "./parse.ts";

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The deepest recorded position in a causal chain: the one closest to the changed input. */
function deepestPos(chain: readonly InvalidationStep[]): SourcePos | undefined {
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const pos = chain[index]?.pos;
    if (pos !== undefined) return pos;
  }
  return undefined;
}

/** The changed input a chain ends at. */
function inputPath(chain: readonly InvalidationStep[]): string {
  return chain.at(-1)?.path ?? chain[0]?.path ?? "";
}

/** A full-build reason mapped to the cause kind a reader compares with a changed input. */
function reasonKind(kind: InvalidationReasonKind): ActionableCause["kind"] {
  return kind === "renamed" || kind === "unknown" ? kind : "global";
}

/** The text a change is listed with. */
function changeDetail(change: PlannedChange): string {
  return change.kind === "renamed" ? `${change.from ?? ""} → ${change.path} (renamed)` : `${change.path} (${change.kind})`;
}

/** The source of every cause the plan names, deduplicated. */
function causesOf(plan: InvalidationPlan, outputs: readonly InvalidationPlan["outputs"][number][]): ActionableCause[] {
  const causes: ActionableCause[] = [];
  const seen = new Set<string>();
  const add = (cause: ActionableCause): void => {
    const key = `${cause.kind}\u0000${cause.detail}\u0000${cause.output ?? ""}\u0000${cause.pos?.file ?? ""}:${cause.pos?.line ?? 0}:${cause.pos?.column ?? 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    causes.push(cause);
  };
  for (const change of [...plan.changes].sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.from ?? "", b.from ?? ""))) {
    add({ kind: change.kind, detail: changeDetail(change) });
  }
  for (const reason of plan.reasons) add({ kind: reasonKind(reason.kind), detail: `Full build: ${reason.detail}` });
  for (const output of outputs) {
    for (const cause of [...output.direct, ...output.transitive]) {
      const pos = deepestPos(cause.chain);
      add({
        kind: cause.kind,
        detail: cause.explanation,
        output: output.url,
        ...(pos === undefined ? {} : { pos }),
      });
    }
  }
  return causes;
}

/** The output reached by the most causes, or the full-build reason when the plan is complete. */
function bottleneckOf(plan: InvalidationPlan, outputs: readonly InvalidationPlan["outputs"][number][]): ActionableReport["bottleneck"] {
  if (outputs.length === 0) {
    return {
      kind: "stage",
      id: "outputs",
      detail: "Nothing was rebuilt; the warm cache answered this build.",
      measure: { unit: "events", value: 0 },
    };
  }
  const reason = plan.complete ? plan.reasons[0] : undefined;
  if (reason !== undefined) {
    return {
      kind: "stage",
      id: "outputs",
      detail: `A full rebuild ran for ${outputs.length} output${outputs.length === 1 ? "" : "s"}: ${reason.detail}`,
      measure: { unit: "events", value: outputs.length },
    };
  }
  const ranked = outputs
    .map((output) => ({ output, causes: output.direct.length + output.transitive.length }))
    .sort((a, b) => b.causes - a.causes || byCodePoint(a.output.url, b.output.url));
  const top = ranked[0]!;
  return {
    kind: "output",
    id: top.output.url,
    detail: `${top.output.url} rebuilds from ${top.causes} cause${top.causes === 1 ? "" : "s"}; start there.`,
    measure: { unit: "causes", value: top.causes },
  };
}

/** The next actions: narrow a full build, or inspect the input the bottleneck rebuild rests on. */
function fixesOf(plan: InvalidationPlan, outputs: readonly InvalidationPlan["outputs"][number][], bottleneck: ActionableReport["bottleneck"]): ActionableFix[] {
  const fixes: ActionableFix[] = [];
  const seen = new Set<string>();
  const add = (fix: ActionableFix): void => {
    const key = `${fix.code}\u0000${fix.detail}\u0000${fix.pos?.file ?? ""}:${fix.pos?.line ?? 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    fixes.push(fix);
  };
  if (plan.complete) {
    for (const reason of plan.reasons) {
      add({ code: "actionable.full-build-reason", detail: `Narrow the next rebuild: ${reason.detail}` });
    }
    for (const change of plan.changes) {
      if (change.kind !== "renamed") continue;
      add({ code: "actionable.register-rename", detail: `Register "${change.from ?? ""} → ${change.path}" in the dependency graph so the next build can narrow.` });
    }
    return fixes;
  }
  const output = outputs.find((entry) => entry.url === bottleneck.id);
  if (output === undefined) return fixes;
  for (const cause of [...output.direct, ...output.transitive]) {
    const pos = deepestPos(cause.chain);
    const input = inputPath(cause.chain);
    if (cause.kind === "unknown" || cause.kind === "global" || cause.kind === "renamed") {
      add({
        code: "actionable.register-input",
        detail: `Add ${input} to the dependency graph so ${output.url} can narrow next time.`,
        ...(pos === undefined ? {} : { pos }),
      });
    } else {
      add({
        code: "actionable.inspect-input",
        detail: `Inspect ${input} to confirm ${output.url} must rebuild.`,
        ...(pos === undefined ? {} : { pos }),
      });
    }
  }
  return fixes;
}

/** The actionable report for one warm build's invalidation plan. */
export function actionableBuildReport(plan: InvalidationPlan): ActionableReport {
  const outputs = [...plan.outputs].sort((a, b) => byCodePoint(a.url, b.url) || byCodePoint(a.id, b.id));
  const bottleneck = bottleneckOf(plan, outputs);
  const failures: ActionableFailure[] = [];
  return actionableReport({
    source: "build",
    bottleneck,
    rebuild: causesOf(plan, outputs),
    fix: fixesOf(plan, outputs, bottleneck),
    failures,
  });
}
