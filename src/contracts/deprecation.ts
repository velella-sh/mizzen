/**
 * The Deprecation Closure (#2268): one versioned ledger closes every deprecated public entry of a release - what
 * replaces it, the first release that may remove it, and the upgrade-guide document that carries its migration - and
 * the verdict that joins the ledger with the stability snapshot and the guide.
 *
 * These types are type-only. The reader and check live in `../stability/closure.ts`.
 */
import type { StabilitySurface } from "./stability.ts";

/** One deprecated entry and everything a consumer needs to leave it. */
export interface DeprecationEntry {
  readonly surface: StabilitySurface;
  /** The deprecated command, schema name, or SDK export. */
  readonly id: string;
  /** What a consumer moves to, as `surface:id`. */
  readonly replacement: string;
  /** The first release that may remove the entry, as a release version like `0.3.0`. */
  readonly removeIn: string;
  /** The upgrade-guide document that carries the migration, such as `docs/upgrade-0.2.14.md`. */
  readonly migration: string;
}

/** Every deprecation one release closes, as version 1 reads and writes it. */
export interface DeprecationLedger {
  readonly version: 1;
  /** The release that closes these paths, as a semver string. */
  readonly package: string;
  /** Every entry, sorted by surface then id. */
  readonly entries: readonly DeprecationEntry[];
}

/** One reason a serialized ledger is not the shape this version reads, positioned by JSON Pointer. */
export interface DeprecationProblem {
  /** JSON Pointer to the offending value, such as `/entries/1/removeIn`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `deprecation.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized ledger: the ledger only when every value passed. */
export interface DeprecationParseResult {
  readonly ledger?: DeprecationLedger;
  readonly problems: readonly DeprecationProblem[];
}

/** Whether one recorded deprecation is fully closed, or still misses a promise or a migration. */
export type DeprecationStatus = "closed" | "open";

/** One ledger entry and the verdict the snapshot and the guide gave it. */
export interface DeprecationClosure {
  readonly surface: string;
  readonly id: string;
  readonly replacement: string;
  readonly removeIn: string;
  readonly migration: string;
  readonly status: DeprecationStatus;
  /** `/entries/<i>` in the ledger. */
  readonly path: string;
}

/** The closure verdict for one release. */
export interface DeprecationReport {
  readonly version: 1;
  readonly package: string;
  /** True exactly when `problems` is empty. */
  readonly passed: boolean;
  /** One row per ledger entry, sorted by surface then id. */
  readonly closures: readonly DeprecationClosure[];
  /** Every open path, in ledger order then snapshot order. */
  readonly problems: readonly DeprecationProblem[];
}
