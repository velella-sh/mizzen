/**
 * The Contract Freeze (#2264): one versioned record of the public contracts a release publishes, and the verdict on
 * whether a candidate release changed one without the compatibility or deprecation path the record demands.
 *
 * A contract is identified by `surface:id` and carries the version a consumer reads it with: the API snapshot, the
 * checked-in schema set, the CLI surface, the theme surface, the agent schema, and the public stability contract. A
 * version change is breaking by definition, because each contract's own version boundary says additive changes keep
 * the version; a theme minor bump is the one additive change, since its major is the incompatible boundary.
 *
 * The runtime lives in `../contract/freeze.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `CONTRACT_FREEZE_VERSION` in `version.ts`.
 */

/** The contract a frozen entry belongs to, in the order a freeze lists them. */
export type ContractSurface = "api" | "schema" | "cli" | "theme" | "agent" | "stability";

/** One contract a release publishes: its stable identity, the version it is read with, and its deprecation state. */
export interface ContractEntry {
  readonly surface: ContractSurface;
  /** Stable name within the surface, such as `snapshot` or `lateen`. Unique within a surface. */
  readonly id: string;
  /** The contract version a consumer reads it with, such as `1` or `1.12`. */
  readonly version: string;
  readonly state: "active" | "deprecated";
  /** What a deprecated entry becomes; required before it may be removed or changed. */
  readonly replacement?: string;
  /** The first release that may remove or change it, as a release version like `0.3.0`. */
  readonly removeIn?: string;
}

/** The contracts one release publishes, as version 1 reads and writes them. */
export interface ContractFreeze {
  readonly version: 1;
  /** The release whose contracts this is, as a semver string. */
  readonly package: string;
  /** Every contract, sorted by surface then id. */
  readonly entries: readonly ContractEntry[];
}

/** One reason a serialized freeze is not the shape this version reads, positioned by JSON Pointer. */
export interface ContractFreezeProblem {
  /** JSON Pointer to the offending value, such as `/entries/2/version`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `contract.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized freeze: the freeze only when every value passed. */
export interface ContractFreezeParseResult {
  readonly freeze?: ContractFreeze;
  readonly problems: readonly ContractFreezeProblem[];
}

/** What happened to one contract between the baseline and the candidate. */
export type ContractChangeKind = "added" | "removed" | "changed";

/** One difference, with the baseline position that holds the entry. */
export interface ContractChange {
  readonly surface: string;
  readonly id: string;
  readonly change: ContractChangeKind;
  /** True when the change is allowed by the baseline's deprecation or by an additive theme minor bump. */
  readonly compatible: boolean;
  /** `/entries/<i>` in the baseline for a removal or a change, in the candidate for an addition. */
  readonly path: string;
}

/** The compatibility verdict for one candidate release. */
export interface ContractFreezeReport {
  readonly version: 1;
  readonly baseline: string;
  readonly candidate: string;
  /** True exactly when `problems` is empty. */
  readonly passed: boolean;
  /** Added, removed, and changed contracts, sorted by surface, id, then kind. */
  readonly changes: readonly ContractChange[];
  /** Every unannounced breaking change, in baseline order. */
  readonly problems: readonly ContractFreezeProblem[];
}
