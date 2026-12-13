/**
 * A deterministic invalidation plan over one site's dependency graph: what changed, which page outputs it affects,
 * the shortest causal chain to each of them, and why a full build is the only safe answer when the graph is
 * incomplete.
 *
 * The graph's edges point from a dependent to a dependency, so a plan walks them forwards: an output reaches its
 * page, the page reaches an include or asset, and the include reaches its nested include. A breadth-first walk from
 * each output therefore gives the shortest chain to every changed input, and a visited set makes duplicate edges
 * and cycles terminate. Nothing is guessed from a partial graph: a rename, a changed path with no node, or an
 * unknown plugin, theme, output, or runtime change makes the plan complete, with every output present and the
 * reason recorded.
 *
 * Outputs are `rebuild` or `delete`: a deleted page's own output must disappear, while outputs that depended on it
 * through the navigation or data still rebuild. Direct causes (an edge from the output itself) and transitive ones
 * are kept apart. Every list is sorted by stable ids, so two equivalent graphs and change sets serialize byte for
 * byte alike.
 */
import { INVALIDATION_PLAN_VERSION } from "../contracts/index.ts";
import type {
  GlobalChange,
  InvalidationCause,
  InvalidationChange,
  InvalidationPlan,
  InvalidationPlanParseResult,
  InvalidationPlanProblem,
  InvalidationReason,
  InvalidationReasonKind,
  InvalidationStep,
  InvalidationStepKind,
  PlannedChange,
  PlannedCollection,
  PlannedOutput,
} from "../contracts/index.ts";
import type { SourcePos } from "../contracts/index.ts";
import type { DependencyGraph, DependencyNode } from "./dependency-graph.ts";
import { actionableBuildReport, formatActionableReport } from "../actionable/index.ts";

export type {
  GlobalChange,
  InvalidationCause,
  InvalidationChange,
  InvalidationPlan,
  InvalidationPlanParseResult,
  InvalidationPlanProblem,
  InvalidationReason,
  InvalidationReasonKind,
  InvalidationStep,
  PlannedChange,
  PlannedCollection,
  PlannedOutput,
};

/** What {@link planInvalidation} needs. */
export interface InvalidationPlanOptions {
  /** The graph of the site as it was before the changes. */
  readonly graph: DependencyGraph;
  /** The observed source changes. Each path may be a source path or a node id. */
  readonly changes?: readonly InvalidationChange[];
  /** Changed inputs that have no node or edge in the graph. Any of them forces a complete plan. */
  readonly global?: readonly GlobalChange[];
  /**
   * A reason the whole site had to run when no change set explains it, such as a cold build with no previous render
   * cache. It makes the plan complete and lists every output with this reason; a caller that narrows work leaves it out.
   */
  readonly fullReason?: InvalidationReason;
}

/** Where `mizzen build --diagnose` writes the plan, relative to the site root. */
export const INVALIDATION_PLAN_PATH = ".mizzen/invalidation-plan.json";

/** How strong a change for one node is: a deletion wins over a change. */
const SEED_PRIORITY = { changed: 1, deleted: 2, renamed: 3 } as const;

type SeedKind = keyof typeof SEED_PRIORITY;

/** A change outside the graph, ready to become a cause on every output. */
interface ExternalCause {
  readonly kind: InvalidationCause["kind"];
  readonly node: string;
  readonly label: string;
}

/** One edge of the forward adjacency: what a node depends on. */
interface Link {
  readonly to: string;
  readonly pos?: SourcePos;
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Orders two positions, with a missing position last. */
function comparePos(a: SourcePos | undefined, b: SourcePos | undefined): number {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  return (
    byCodePoint(a.file, b.file) ||
    a.line - b.line ||
    a.column - b.column ||
    a.endLine - b.endLine ||
    a.endColumn - b.endColumn
  );
}

/** The detail of a changed input that the graph cannot model. */
const GLOBAL_DETAIL: Record<GlobalChange, string> = {
  plugin: "A plugin change can affect every page, and the graph cannot read plugin code.",
  theme: "A theme change can affect every page, and the graph cannot read theme files.",
  output: "An output change can write any file, and the graph cannot read output code.",
  runtime: "A runtime change can change rendered output, and the graph cannot model it.",
  unknown: "An input outside the graph changed, so the graph cannot narrow the rebuild.",
};

/** A node a change names: the id alone, its path, or both. */
function matches(nodes: readonly DependencyNode[], value: string): DependencyNode[] {
  return nodes.filter((node) => node.kind !== "output" && (node.id === value || node.path === value));
}

/** Causes sorted by the shortest chain, then the input's stable id. */
function compareCauses(a: InvalidationCause, b: InvalidationCause): number {
  return a.chain.length - b.chain.length || byCodePoint(a.node, b.node) || byCodePoint(a.kind, b.kind);
}

function sortedCauses(causes: readonly InvalidationCause[]): InvalidationCause[] {
  return [...causes].sort(compareCauses);
}

function compareReasons(a: InvalidationReason, b: InvalidationReason): number {
  return byCodePoint(a.kind, b.kind) || byCodePoint(a.detail, b.detail);
}

function compareChanges(a: PlannedChange, b: PlannedChange): number {
  return (
    byCodePoint(a.path, b.path) ||
    byCodePoint(a.from ?? "", b.from ?? "") ||
    byCodePoint(a.kind, b.kind) ||
    byCodePoint(a.node ?? "", b.node ?? "")
  );
}

/**
 * Plans one rebuild without reading the file system: the graph is the truth about the old build, and the change
 * set is what the caller saw happen since. A narrow plan lists only the outputs whose forward walk reaches a
 * changed node; a complete plan lists every output and carries at least one reason.
 */
export function planInvalidation(options: InvalidationPlanOptions): InvalidationPlan {
  const nodes = [...options.graph.nodes].sort((a, b) => byCodePoint(a.id, b.id));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  const forward = new Map<string, Link[]>();
  for (const node of nodes) forward.set(node.id, []);
  for (const edge of options.graph.edges) {
    const links = forward.get(edge.from);
    if (links === undefined) continue;
    if (links.some((link) => link.to === edge.to && comparePos(link.pos, edge.pos) === 0)) continue;
    links.push({ to: edge.to, ...(edge.pos === undefined ? {} : { pos: edge.pos }) });
  }
  for (const links of forward.values()) links.sort((a, b) => byCodePoint(a.to, b.to) || comparePos(a.pos, b.pos));

  const seeds = new Map<string, SeedKind>();
  const changes: PlannedChange[] = [];
  const reasons = new Map<string, InvalidationReason>();
  const externalByReason = new Map<string, ExternalCause>();

  const addReason = (kind: InvalidationReasonKind, detail: string, external: ExternalCause): void => {
    const key = `${kind}\u0000${detail}`;
    reasons.set(key, { kind, detail });
    externalByReason.set(key, external);
  };

  const addSeed = (id: string, kind: SeedKind): void => {
    const current = seeds.get(id);
    if (current === undefined || SEED_PRIORITY[kind] > SEED_PRIORITY[current]) seeds.set(id, kind);
  };

  for (const change of options.changes ?? []) {
    if (change.kind === "renamed") {
      changes.push({ kind: "renamed", path: change.to, from: change.from });
      for (const node of matches(nodes, change.from)) addSeed(node.id, "renamed");
      addReason(
        "renamed",
        `"${change.from}" was renamed to "${change.to}"; the graph has no node for the new path.`,
        { kind: "renamed", node: `rename:${change.from}->${change.to}`, label: `${change.from} → ${change.to}` },
      );
      continue;
    }

    const found = matches(nodes, change.path);
    if (found.length === 0) {
      changes.push({ kind: change.kind, path: change.path });
      addReason("unknown", `The change to "${change.path}" has no node in the dependency graph.`, {
        kind: "unknown",
        node: `unknown:${change.path}`,
        label: change.path,
      });
      continue;
    }
    for (const node of found) {
      addSeed(node.id, change.kind);
      changes.push({ kind: change.kind, path: node.path, node: node.id });
    }
  }

  for (const detail of options.graph.incomplete ?? []) {
    addReason("unknown", detail, { kind: "unknown", node: "unknown:data", label: "unresolved data directive" });
  }

  for (const kind of new Set(options.global ?? [])) {
    addReason(kind, GLOBAL_DETAIL[kind], { kind: "global", node: `global:${kind}`, label: kind });
  }

  if (options.fullReason !== undefined) {
    const { kind, detail } = options.fullReason;
    addReason(kind, detail, {
      kind: kind === "renamed" ? "renamed" : "global",
      node: `full:${kind}`,
      label: kind,
    });
  }

  const externalCauses: ExternalCause[] = [...reasons.keys()]
    .sort((a, b) => byCodePoint(a, b))
    .map((key) => externalByReason.get(key)!);

  const deletedPages = new Set(
    [...seeds].filter(([id, kind]) => kind !== "changed" && nodeById.get(id)?.kind === "page").map(([id]) => id),
  );
  const complete = reasons.size > 0;

  /** The shortest walk from `output` to every node it reaches, with the edge that reached each one. */
  const walk = (output: string): Map<string, { readonly prev: string; readonly pos?: SourcePos }> => {
    const reached = new Map<string, { readonly prev: string; readonly pos?: SourcePos }>();
    const seen = new Set<string>([output]);
    const queue = [output];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      for (const link of forward.get(id) ?? []) {
        if (seen.has(link.to)) continue;
        seen.add(link.to);
        reached.set(link.to, { prev: id, ...(link.pos === undefined ? {} : { pos: link.pos }) });
        queue.push(link.to);
      }
    }
    return reached;
  };

  /** The chain from `output` to `seed`, or `[]` when the walk never reached it. */
  const chainOf = (
    output: DependencyNode,
    seed: string,
    reached: ReadonlyMap<string, { readonly prev: string; readonly pos?: SourcePos }>,
  ): InvalidationStep[] => {
    const ids = [seed];
    let current = seed;
    while (current !== output.id) {
      const step = reached.get(current);
      if (step === undefined) return [];
      ids.push(step.prev);
      current = step.prev;
    }
    ids.reverse();
    return ids.map((id, index) => {
      const node = nodeById.get(id);
      const next = ids[index + 1];
      const pos = next === undefined ? undefined : reached.get(next)?.pos;
      return {
        id,
        kind: node?.kind ?? "external",
        path: node?.path ?? id,
        ...(pos === undefined ? {} : { pos }),
      };
    });
  };

  const explanationOf = (chain: readonly InvalidationStep[], kind: InvalidationCause["kind"]): string =>
    `${chain.map((step) => step.path).join(" → ")} (${kind})`;

  const causeOf = (chain: readonly InvalidationStep[], kind: InvalidationCause["kind"], node: string): InvalidationCause => ({
    kind,
    node,
    chain,
    explanation: explanationOf(chain, kind),
  });

  const outputs: PlannedOutput[] = [];
  for (const node of nodes) {
    if (node.kind !== "output") continue;
    const reached = walk(node.id);
    const directLinks = forward.get(node.id) ?? [];
    const direct: InvalidationCause[] = [];
    const transitive: InvalidationCause[] = [];

    for (const [seed, kind] of seeds) {
      const chain = chainOf(node, seed, reached);
      if (chain.length === 0) continue;
      const cause = causeOf(chain, kind, seed);
      if (directLinks.some((link) => link.to === seed)) direct.push(cause);
      else transitive.push(cause);
    }

    if (complete) {
      for (const external of externalCauses) {
        const chain: InvalidationStep[] = [
          { id: node.id, kind: "output", path: node.path },
          { id: external.node, kind: "external", path: external.label },
        ];
        transitive.push(causeOf(chain, external.kind, external.node));
      }
    } else if (direct.length === 0 && transitive.length === 0) {
      continue;
    }

    outputs.push({
      id: node.id,
      url: node.path,
      action: deletedPages.has(node.id) || directLinks.some((link) => deletedPages.has(link.to)) ? "delete" : "rebuild",
      direct: sortedCauses(direct),
      transitive: sortedCauses(transitive),
    });
  }

  outputs.sort((a, b) => byCodePoint(a.id, b.id));

  // A collection is affected when its forward walk reaches a changed node. A changed record alone keeps the scope
  // narrow; anything else (its file, schema, lock, config, or an unknown change) reads the whole collection again.
  const collections: PlannedCollection[] = [];
  for (const node of nodes) {
    if (node.kind !== "collection" || !node.id.startsWith("collection:")) continue;
    const reached = walk(node.id);
    const causes: InvalidationCause[] = [];
    const records: string[] = [];
    let wide = complete;
    for (const [seed, kind] of seeds) {
      const chain = chainOf(node, seed, reached);
      if (chain.length === 0) continue;
      causes.push(causeOf(chain, kind, seed));
      if (nodeById.get(seed)?.kind === "record") records.push(nodeById.get(seed)!.path.slice(node.path.length + 1));
      else wide = true;
    }
    if (complete) {
      for (const external of externalCauses) {
        const chain: InvalidationStep[] = [
          { id: node.id, kind: "collection", path: node.path },
          { id: external.node, kind: "external", path: external.label },
        ];
        causes.push(causeOf(chain, external.kind, external.node));
      }
    }
    if (causes.length === 0) continue;
    collections.push({
      id: node.id,
      name: node.path,
      scope: wide ? "full" : "records",
      records: wide ? [] : records.sort(byCodePoint),
      causes: sortedCauses(causes),
    });
  }
  collections.sort((a, b) => byCodePoint(a.id, b.id));

  const uniqueChanges = new Map<string, PlannedChange>();
  for (const change of changes) {
    const key = `${change.kind}\u0000${change.path}\u0000${change.from ?? ""}\u0000${change.node ?? ""}`;
    if (!uniqueChanges.has(key)) uniqueChanges.set(key, change);
  }

  return {
    complete,
    reasons: [...reasons.values()].sort(compareReasons),
    changes: [...uniqueChanges.values()].sort(compareChanges),
    outputs,
    collections,
  };
}

/** One step as the plan file spells it, with a fixed key order. */
function stepJson(step: InvalidationStep): Record<string, unknown> {
  return {
    id: step.id,
    kind: step.kind,
    path: step.path,
    ...(step.pos === undefined
      ? {}
      : {
          pos: {
            file: step.pos.file,
            line: step.pos.line,
            column: step.pos.column,
            endLine: step.pos.endLine,
            endColumn: step.pos.endColumn,
          },
        }),
  };
}

function causeJson(cause: InvalidationCause): Record<string, unknown> {
  return {
    kind: cause.kind,
    node: cause.node,
    explanation: cause.explanation,
    chain: cause.chain.map(stepJson),
  };
}

/**
 * The plan as JSON with a trailing newline. Every list is sorted here as well, so two plans built from equivalent
 * graphs and change sets are byte-identical whatever order the caller inserted them in.
 */
export function serializeInvalidationPlan(plan: InvalidationPlan): string {
  const reasons = [...plan.reasons].sort(compareReasons).map((reason) => ({ kind: reason.kind, detail: reason.detail }));
  const changes = [...plan.changes].sort(compareChanges).map((change) => ({
    kind: change.kind,
    path: change.path,
    ...(change.from === undefined ? {} : { from: change.from }),
    ...(change.node === undefined ? {} : { node: change.node }),
  }));
  const outputs = [...plan.outputs].sort((a, b) => byCodePoint(a.id, b.id)).map((output) => ({
    id: output.id,
    url: output.url,
    action: output.action,
    direct: sortedCauses(output.direct).map(causeJson),
    transitive: sortedCauses(output.transitive).map(causeJson),
  }));

  const collections = [...plan.collections].sort((a, b) => byCodePoint(a.id, b.id)).map((collection) => ({
    id: collection.id,
    name: collection.name,
    scope: collection.scope,
    records: [...collection.records].sort(byCodePoint),
    causes: sortedCauses(collection.causes).map(causeJson),
  }));

  return `${JSON.stringify(
    {
      version: INVALIDATION_PLAN_VERSION,
      complete: plan.complete,
      reasons,
      changes,
      outputs,
      collections,
      ...(plan.dependencies === undefined
        ? {}
        : { dependencies: { parsed: plan.dependencies.parsed, persisted: plan.dependencies.persisted, edges: plan.dependencies.edges } }),
      ...(plan.writes === undefined
        ? {}
        : { writes: { written: plan.writes.written, reused: plan.writes.reused, deleted: plan.writes.deleted } }),
    },
    null,
    2,
  )}\n`;
}

/**
 * The plan as a short human report, read from the same causes: the changed inputs, then every affected output and
 * the shortest chain from it to each change. A plan that affects no output is an empty string, so a report requested
 * after a build that rebuilt nothing prints nothing. Lists are sorted here as well, so the report is deterministic.
 */
export function formatInvalidationReport(plan: InvalidationPlan): string {
  if (plan.outputs.length === 0) return "";
  const changes = [...plan.changes].sort(compareChanges).map((change) =>
    change.kind === "renamed" ? `${change.from} → ${change.path} (renamed)` : `${change.path} (${change.kind})`,
  );
  const lines = [`changed: ${changes.length === 0 ? "an input outside the graph" : changes.join(", ")}`];
  for (const reason of [...plan.reasons].sort(compareReasons)) lines.push(`full build: ${reason.detail}`);
  for (const output of [...plan.outputs].sort((a, b) => byCodePoint(a.id, b.id))) {
    lines.push(`${output.action}: ${output.url}`);
    for (const cause of sortedCauses([...output.direct, ...output.transitive])) lines.push(`  ${cause.explanation}`);
  }
  return `${lines.join("\n")}\n`;
}

/** The same plan as the actionable report both public entry points render: the bottleneck, the causes, and the fix. */
export function formatActionableBuildReport(plan: InvalidationPlan): string {
  return formatActionableReport(actionableBuildReport(plan));
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const PLAN_KEYS = ["version", "complete", "reasons", "changes", "outputs", "collections", "dependencies", "writes"] as const;

/** The fields one dependency summary carries. */
const DEPENDENCY_KEYS = ["parsed", "persisted", "edges"] as const;
/** The fields one write summary carries. */
const WRITE_KEYS = ["written", "reused", "deleted"] as const;

/** The step kinds a chain may name, matching the dependency node kinds plus the external marker. */
const STEP_KINDS: ReadonlySet<InvalidationStepKind> = new Set([
  "page",
  "include",
  "data",
  "navigation",
  "asset",
  "output",
  "record",
  "collection",
  "external",
]);

const REASON_KINDS: ReadonlySet<InvalidationReasonKind> = new Set(["plugin", "theme", "output", "runtime", "unknown", "renamed"]);
const CHANGE_KINDS: ReadonlySet<PlannedChange["kind"]> = new Set(["changed", "deleted", "renamed"]);
const CAUSE_KINDS: ReadonlySet<InvalidationCause["kind"]> = new Set(["changed", "deleted", "renamed", "global", "unknown"]);
const ACTIONS: ReadonlySet<PlannedOutput["action"]> = new Set(["rebuild", "delete"]);
const SCOPES: ReadonlySet<PlannedCollection["scope"]> = new Set(["records", "full"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): InvalidationPlanProblem {
  return { path, code, message };
}

/** True for a source position the plan may carry: five numbers, with the end not before the start. */
function isPos(value: unknown): value is SourcePos {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"] as const;
  if (Object.keys(value).some((key) => !(keys as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "") return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** Validates one causal step at `/…/chain/<index>`. */
function stepProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!isRecord(value)) return [problem(path, "invalidation-plan.step", "Write every chain step as { id, kind, path }, plus pos when the dependency has one.")];
  const problems: InvalidationPlanProblem[] = [];
  if (typeof value["id"] !== "string" || value["id"] === "") problems.push(problem(`${path}/id`, "invalidation-plan.step", "Give every chain step a non-empty id."));
  if (typeof value["kind"] !== "string" || !STEP_KINDS.has(value["kind"] as InvalidationStepKind)) {
    problems.push(problem(`${path}/kind`, "invalidation-plan.step", `Write kind as one of ${[...STEP_KINDS].join(", ")}.`));
  }
  if (typeof value["path"] !== "string" || value["path"] === "") problems.push(problem(`${path}/path`, "invalidation-plan.step", "Give every chain step a path or label."));
  if (value["pos"] !== undefined && !isPos(value["pos"])) problems.push(problem(`${path}/pos`, "invalidation-plan.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  return problems;
}

/** Validates one cause at `/…/<index>`. */
function causeProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!isRecord(value)) return [problem(path, "invalidation-plan.cause", "Write every cause as { kind, node, explanation, chain }.")];
  const problems: InvalidationPlanProblem[] = [];
  if (typeof value["kind"] !== "string" || !CAUSE_KINDS.has(value["kind"] as InvalidationCause["kind"])) {
    problems.push(problem(`${path}/kind`, "invalidation-plan.cause", `Write cause kind as one of ${[...CAUSE_KINDS].join(", ")}.`));
  }
  if (typeof value["node"] !== "string" || value["node"] === "") problems.push(problem(`${path}/node`, "invalidation-plan.cause", "Give every cause a non-empty node id."));
  if (typeof value["explanation"] !== "string" || value["explanation"] === "") problems.push(problem(`${path}/explanation`, "invalidation-plan.cause", "Give every cause a one-line explanation."));
  if (!Array.isArray(value["chain"]) || value["chain"].length === 0) {
    problems.push(problem(`${path}/chain`, "invalidation-plan.chain", "Write every cause chain as a non-empty list of steps from the output to the changed input."));
  } else {
    value["chain"].forEach((step, index) => problems.push(...stepProblems(step, `${path}/chain/${index}`)));
  }
  return problems;
}

/** Validates a list of causes at `/…`. */
function causesProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!Array.isArray(value)) return [problem(path, "invalidation-plan.type", "Write this field as a list of causes.")];
  const problems: InvalidationPlanProblem[] = [];
  value.forEach((cause, index) => problems.push(...causeProblems(cause, `${path}/${index}`)));
  return problems;
}

/** Validates one output at `/outputs/<index>`. */
function outputProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!isRecord(value)) return [problem(path, "invalidation-plan.output", "Write every output as { id, url, action, direct, transitive }.")];
  const problems: InvalidationPlanProblem[] = [];
  if (typeof value["id"] !== "string" || value["id"] === "") problems.push(problem(`${path}/id`, "invalidation-plan.output", "Give every output a non-empty id."));
  if (typeof value["url"] !== "string") problems.push(problem(`${path}/url`, "invalidation-plan.output", "Write the output URL as a string."));
  if (typeof value["action"] !== "string" || !ACTIONS.has(value["action"] as PlannedOutput["action"])) {
    problems.push(problem(`${path}/action`, "invalidation-plan.output", 'Write action as "rebuild" or "delete".'));
  }
  problems.push(...causesProblems(value["direct"], `${path}/direct`));
  problems.push(...causesProblems(value["transitive"], `${path}/transitive`));
  return problems;
}

/** Validates one collection at `/collections/<index>`. */
function collectionProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!isRecord(value)) return [problem(path, "invalidation-plan.collection", "Write every collection as { id, name, scope, records, causes }.")];
  const problems: InvalidationPlanProblem[] = [];
  if (typeof value["id"] !== "string" || value["id"] === "") problems.push(problem(`${path}/id`, "invalidation-plan.collection", "Give every collection a non-empty id."));
  if (typeof value["name"] !== "string" || value["name"] === "") problems.push(problem(`${path}/name`, "invalidation-plan.collection", "Give every collection a name."));
  if (typeof value["scope"] !== "string" || !SCOPES.has(value["scope"] as PlannedCollection["scope"])) {
    problems.push(problem(`${path}/scope`, "invalidation-plan.collection", 'Write scope as "records" or "full".'));
  }
  if (!Array.isArray(value["records"]) || !value["records"].every((record) => typeof record === "string")) {
    problems.push(problem(`${path}/records`, "invalidation-plan.collection", "Write records as a list of record ids; leave it empty for a full scope."));
  }
  problems.push(...causesProblems(value["causes"], `${path}/causes`));
  return problems;
}

/** Validates one full-build reason at `/reasons/<index>`. */
function reasonProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "kind" && key !== "detail")) {
    return [problem(path, "invalidation-plan.reason", "Write every reason as { kind, detail }.")];
  }
  const problems: InvalidationPlanProblem[] = [];
  if (typeof value["kind"] !== "string" || !REASON_KINDS.has(value["kind"] as InvalidationReasonKind)) {
    problems.push(problem(`${path}/kind`, "invalidation-plan.reason", `Write reason kind as one of ${[...REASON_KINDS].join(", ")}.`));
  }
  if (typeof value["detail"] !== "string" || value["detail"] === "") problems.push(problem(`${path}/detail`, "invalidation-plan.reason", "Give every reason a one-sentence detail."));
  return problems;
}

/** Validates one recorded change at `/changes/<index>`. */
function changeProblems(value: unknown, path: string): InvalidationPlanProblem[] {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "kind" && key !== "path" && key !== "from" && key !== "node")) {
    return [problem(path, "invalidation-plan.change", "Write every change as { kind, path }, plus from for a rename and node for a resolved path.")];
  }
  const problems: InvalidationPlanProblem[] = [];
  if (typeof value["kind"] !== "string" || !CHANGE_KINDS.has(value["kind"] as PlannedChange["kind"])) {
    problems.push(problem(`${path}/kind`, "invalidation-plan.change", `Write change kind as one of ${[...CHANGE_KINDS].join(", ")}.`));
  }
  if (typeof value["path"] !== "string" || value["path"] === "") problems.push(problem(`${path}/path`, "invalidation-plan.change", "Give every change a non-empty path."));
  if (value["from"] !== undefined && (typeof value["from"] !== "string" || value["from"] === "")) problems.push(problem(`${path}/from`, "invalidation-plan.change", "Write from as the old path of a rename, or leave it out."));
  if (value["node"] !== undefined && (typeof value["node"] !== "string" || value["node"] === "")) problems.push(problem(`${path}/node`, "invalidation-plan.change", "Write node as the resolved graph node id, or leave it out."));
  return problems;
}

/** True for a whole number of at least 0, the only value a count takes. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Validates one additive summary block at `/dependencies` or `/writes`: an object naming exactly the given keys, each a
 * whole number of at least 0. A block with a key this version does not name, or a value that is not a count, is refused
 * rather than read as if it were absent.
 */
function countsProblems(value: unknown, path: string, keys: readonly string[], code: string, noun: string): InvalidationPlanProblem[] {
  if (!isRecord(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    return [problem(path, code, `Write ${noun} as { ${keys.join(", ")} }, each a whole number of at least 0.`)];
  }
  const problems: InvalidationPlanProblem[] = [];
  for (const key of keys) {
    if (!isCount(value[key])) problems.push(problem(`${path}/${key}`, code, `Write ${key} as a whole number of at least 0.`));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly InvalidationPlanProblem[]): InvalidationPlanProblem[] {
  return [...problems].sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message));
}

/**
 * Reads a serialized plan and rejects anything this version does not name. Version 1 owns the fields above; a top-level
 * key it does not name, a wrong version, a bad action, kind, scope, reason, change, cause, step, or position is a
 * positioned problem rather than a silent drop. Every problem is reported before deciding, and a shape problem stops
 * the plan, because a plan over a guessed shape is not the one a consumer reads.
 */
export function parseInvalidationPlan(value: unknown): InvalidationPlanParseResult {
  if (!isRecord(value)) return { problems: [problem("", "invalidation-plan.type", "Supply the plan as a JSON object.")] };

  const problems: InvalidationPlanProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(PLAN_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "invalidation-plan.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== INVALIDATION_PLAN_VERSION) {
    problems.push(problem("/version", "invalidation-plan.version", `Set version to ${INVALIDATION_PLAN_VERSION}; this release reads no other version.`));
  }
  if (typeof value["complete"] !== "boolean") {
    problems.push(problem("/complete", "invalidation-plan.type", "Write complete as true or false."));
  }

  const reasons = value["reasons"];
  if (!Array.isArray(reasons)) problems.push(problem("/reasons", "invalidation-plan.type", "Write reasons as a list, empty for a narrow plan."));
  else reasons.forEach((reason, index) => problems.push(...reasonProblems(reason, `/reasons/${index}`)));

  const changes = value["changes"];
  if (!Array.isArray(changes)) problems.push(problem("/changes", "invalidation-plan.type", "Write changes as a list."));
  else changes.forEach((change, index) => problems.push(...changeProblems(change, `/changes/${index}`)));

  const outputs = value["outputs"];
  if (!Array.isArray(outputs)) problems.push(problem("/outputs", "invalidation-plan.type", "Write outputs as a list, empty when nothing rebuilds."));
  else outputs.forEach((output, index) => problems.push(...outputProblems(output, `/outputs/${index}`)));

  const collections = value["collections"];
  if (!Array.isArray(collections)) problems.push(problem("/collections", "invalidation-plan.type", "Write collections as a list."));
  else collections.forEach((collection, index) => problems.push(...collectionProblems(collection, `/collections/${index}`)));

  if (value["dependencies"] !== undefined) {
    problems.push(...countsProblems(value["dependencies"], "/dependencies", DEPENDENCY_KEYS, "invalidation-plan.dependencies", "dependencies"));
  }
  if (value["writes"] !== undefined) {
    problems.push(...countsProblems(value["writes"], "/writes", WRITE_KEYS, "invalidation-plan.writes", "writes"));
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };

  // A complete plan must say why; a narrow plan over an empty reason list is the whole point of the optimization.
  if (value["complete"] === true && (reasons as readonly unknown[]).length === 0) {
    return {
      problems: [problem("/reasons", "invalidation-plan.reason", "A complete plan must record at least one full-build reason.")],
    };
  }

  return { plan: value as unknown as InvalidationPlan, problems: [] };
}
