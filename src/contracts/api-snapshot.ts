/**
 * The API Stability and Deprecation contract (#2160, #2176, #2177, #2178): one versioned snapshot of the exports a
 * release publishes, and the verdict on whether a candidate release breaks a promise the baseline did not announce.
 *
 * The snapshot names every public export by the surface it lives on — a CLI command, a checked-in schema, or an SDK
 * export with its normalized signature — and the identity is `surface:id`, the same key the stability contract's
 * snapshot uses. The check joins the two documents: a removal or a signature change is allowed only when the baseline
 * stability snapshot deprecated that entry, named its replacement, and the candidate release reached the declared
 * removal version. A breaking change the baseline never announced is refused, with a positioned problem.
 *
 * The runtime lives in `../pipeline/api-snapshot.ts`; these are the frozen types a consumer reads. A change to a field
 * here is a contract change and bumps `API_SNAPSHOT_VERSION` in `version.ts`.
 */

/** The surface a public export lives on; the same three the stability contract names. */
export type ApiSurface = "cli" | "schema" | "sdk";

/** What one export declares. `variable` folds `const`, `let`, and `var`. */
export type ApiEntryKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "variable"
  | "namespace"
  | "command"
  | "schema";

/** One public export: its surface, its stable id, what it declares, and its normalized shape when the source states one. */
export interface ApiEntry {
  readonly surface: ApiSurface;
  /** The command phrase, the schema name, or the SDK export's name. Unique within a surface. */
  readonly id: string;
  readonly kind: ApiEntryKind;
  /** The normalized arguments or signature; absent when the declaration states none. */
  readonly signature?: string;
}

/** The exports one release publishes, as version 1 reads and writes them. */
export interface ApiSnapshot {
  readonly version: 1;
  /** The release whose exports this is, as a semver string. */
  readonly package: string;
  /** Every export, sorted by surface then id. */
  readonly entries: readonly ApiEntry[];
}

/** One reason a serialized snapshot is not the shape this version reads, positioned by JSON Pointer. */
export interface ApiSnapshotProblem {
  /** JSON Pointer to the offending value, such as `/entries/2/kind`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `api.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized snapshot: the snapshot only when every value passed. */
export interface ApiSnapshotParseResult {
  readonly snapshot?: ApiSnapshot;
  readonly problems: readonly ApiSnapshotProblem[];
}

/** What happened to one export between the baseline and the candidate. */
export type ApiChangeKind = "added" | "removed" | "changed";

/** One difference, with the snapshot position that holds the entry. */
export interface ApiChange {
  readonly surface: string;
  readonly id: string;
  readonly change: ApiChangeKind;
  /** True for a removal or a signature change. */
  readonly breaking: boolean;
  /** True when the baseline stability snapshot announced the change and the candidate reached its removal version. */
  readonly announced: boolean;
  /** `/entries/<i>` in the baseline for a removal or a change, in the candidate for an addition. */
  readonly path: string;
}

/** The compatibility verdict for one candidate release, joined with the baseline stability snapshot. */
export interface ApiReport {
  readonly version: 1;
  readonly baseline: string;
  readonly candidate: string;
  /** True exactly when `problems` is empty. */
  readonly passed: boolean;
  /** Added, removed, and changed exports, sorted by surface, id, then kind. */
  readonly changes: readonly ApiChange[];
  /** Every unannounced breaking change, in baseline order. */
  readonly problems: readonly ApiSnapshotProblem[];
}
