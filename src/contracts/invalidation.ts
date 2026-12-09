/**
 * The public Incremental Outputs contract (#2065, #2077, #2078): what one warm build had to rebuild, as a versioned
 * `InvalidationPlan` that `mizzen build --diagnose` writes to `.mizzen/invalidation-plan.json`.
 *
 * A plan is derived from the dependency graph and the pages whose render key missed, so the affected set is narrowed
 * from evidence rather than guessed. When the graph cannot name the affected set (a rename, a changed path with no
 * node, or a plugin, theme, output, or runtime change) the plan is `complete` and lists every output with the reason
 * recorded. Every list is sorted, and the plan carries source positions, so two equivalent builds serialize byte for
 * byte alike and a failure points at the line that caused it.
 *
 * The runtime lives in `../pipeline/invalidation.ts`; these are the frozen types a consumer reads. A change to a field
 * here is a contract change and bumps `INVALIDATION_PLAN_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** A source change the caller observed. Paths and node ids are both accepted. */
export type InvalidationChange =
  | { readonly kind: "changed"; readonly path: string }
  | { readonly kind: "deleted"; readonly path: string }
  | { readonly kind: "renamed"; readonly from: string; readonly to: string };

/** An input outside the graph: the graph cannot see its files, so it can narrow nothing. */
export type GlobalChange = "plugin" | "theme" | "output" | "runtime" | "unknown";

/** Why a complete build is required. */
export type InvalidationReasonKind = GlobalChange | "renamed";

/** What a dependency node stands for, plus a change the graph could not model. */
export type InvalidationStepKind =
  | "page"
  | "include"
  | "data"
  | "navigation"
  | "asset"
  | "output"
  | "record"
  | "collection"
  | "external";

/** One conservative full-build reason, with the detail a person can act on. */
export interface InvalidationReason {
  readonly kind: InvalidationReasonKind;
  readonly detail: string;
}

/** One direct change as the plan records it. */
export interface PlannedChange {
  readonly kind: "changed" | "deleted" | "renamed";
  /** The path after the change; for a rename, the new path. */
  readonly path: string;
  /** The old path of a rename. */
  readonly from?: string;
  /** The graph node the path resolved to, when it has one. */
  readonly node?: string;
}

/** One step of a causal chain, from an output towards the input that changed. */
export interface InvalidationStep {
  /** Node id, or a synthetic id for a change outside the graph. */
  readonly id: string;
  readonly kind: InvalidationStepKind;
  /** Path relative to the source folder, an output URL, or a human label for an external change. */
  readonly path: string;
  /** Where the next step is declared, when the dependency has a source position. */
  readonly pos?: SourcePos;
}

/** One reason an output is affected, with its shortest causal chain. */
export interface InvalidationCause {
  readonly kind: "changed" | "deleted" | "renamed" | "global" | "unknown";
  /** The changed node's id, or a synthetic id for a change outside the graph. */
  readonly node: string;
  /** From the output to the changed input; the first step is this output. */
  readonly chain: readonly InvalidationStep[];
  /** The chain as one line, such as `output:/alpha/ → alpha.md (changed)`. */
  readonly explanation: string;
}

/** What happens to one page output. */
export interface PlannedOutput {
  /** The output node's id. */
  readonly id: string;
  /** The output URL. */
  readonly url: string;
  /** `delete` when the page itself is gone; otherwise the page is rebuilt. */
  readonly action: "rebuild" | "delete";
  /** Changes the output depends on directly, sorted by chain length then node id. */
  readonly direct: readonly InvalidationCause[];
  /** Changes reached through another node, sorted by chain length then node id. */
  readonly transitive: readonly InvalidationCause[];
}

/**
 * What happens to the artifacts that read one collection as a whole: its feeds and search entries, and the lists the
 * outputs above already name. A record-level change leaves the other records alone; a change to the collection's
 * source file, schema, lock, or config cannot say which record moved, so every record of it is read again.
 */
export interface PlannedCollection {
  /** The collection node's id. */
  readonly id: string;
  /** The collection's name. */
  readonly name: string;
  /** `records` when the plan names the records that moved; `full` when the whole collection is read again. */
  readonly scope: "records" | "full";
  /** Ids of the records that changed, are new in the graph's view, or were deleted; empty for `full`. */
  readonly records: readonly string[];
  /** Why the collection is affected, shortest chains first. */
  readonly causes: readonly InvalidationCause[];
}

/**
 * How the dependency graph of a warm build was resolved (`0213-large-site-incremental`, #2220). A large site rebuilds
 * its graph from the dependency slices the previous build persisted, so the pages whose render key did not change are
 * never read again; only a page that changed is parsed. The counts make that precision observable: `persisted` are the
 * nodes served from a stored slice, `parsed` are the ones read again, and `edges` is the whole resolved graph.
 */
export interface InvalidationDependencies {
  /** Pages and includes whose dependencies this build read and parsed again, because their render key changed. */
  readonly parsed: number;
  /** Pages and includes whose dependencies came from the slice the previous build stored, so nothing was read. */
  readonly persisted: number;
  /** Every dependency edge the resolved graph holds, whichever way its node was resolved. */
  readonly edges: number;
}

/**
 * What the build physically did to the output folder (`0213-large-site-incremental`, #2220). A warm build writes only
 * the files whose bytes changed and links the rest from the previous output, so a one-record edit touches one page and
 * leaves the others in place. `written` plus `reused` is every file the new output holds; `deleted` is a file the
 * previous output held and this one does not.
 */
export interface InvalidationWrites {
  /** Files whose bytes were written: their content differs from the previous output. */
  readonly written: number;
  /** Files linked from the previous output, because their bytes did not change, so their inode stays the same. */
  readonly reused: number;
  /** Files the previous output held that this build's output does not, and the swap removed. */
  readonly deleted: number;
}

/** The answer: whether every output must be rebuilt, and what to do with each. */
export interface InvalidationPlan {
  /** True when the graph cannot name the affected set, so every output is listed. */
  readonly complete: boolean;
  /** Conservative full-build reasons, sorted; empty for a narrow plan. */
  readonly reasons: readonly InvalidationReason[];
  /** Direct changes, normalized to node ids where possible, sorted by path. */
  readonly changes: readonly PlannedChange[];
  /** Affected outputs only, sorted by id. Unaffected outputs are absent. */
  readonly outputs: readonly PlannedOutput[];
  /** Affected collections only, sorted by id: the ones whose feeds and indexes must be rebuilt. */
  readonly collections: readonly PlannedCollection[];
  /**
   * How the graph was resolved, so a large site's precise dependencies are visible. Present on a build that resolved a
   * dependency graph; absent from a whole-build cache hit, where no graph ran.
   */
  readonly dependencies?: InvalidationDependencies;
  /**
   * What the build wrote and reused, so selective writes are visible. Present on a build that wrote the output; absent
   * from a whole-build cache hit, whose restore is measured by the content manifest's store counts instead.
   */
  readonly writes?: InvalidationWrites;
}

/** One reason a serialized plan is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface InvalidationPlanProblem {
  /** JSON Pointer to the offending value, such as `/outputs/0/action`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `invalidation-plan.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized plan: the plan only when every value passed. */
export interface InvalidationPlanParseResult {
  readonly plan?: InvalidationPlan;
  readonly problems: readonly InvalidationPlanProblem[];
}
