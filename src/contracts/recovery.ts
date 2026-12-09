/**
 * The public Recovery Without State Loss contract (#2240, #2241, #2242, #2243): what one recovery pass found, as a
 * versioned `RecoveryReport` that `mizzen reproduce` writes to `.mizzen/recovery.json`, and the `RecoveryReceipt` it
 * writes to `.mizzen/recovery-receipt.json` when it had to move state.
 *
 * A build leaves state behind: a cache lock, a cache entry, a staging folder, a replaced output, or a migration journal.
 * A process that dies can leave that state half-written. This contract is the public record of what recovery did with
 * it: which hazard it found, whether it recovered, preserved, or failed, and where the moved bytes now live. Healthy
 * state is never deleted: recovery moves an abandoned artifact into the quarantine folder the report names, and the
 * receipt lets `mizzen reproduce --rollback` put it back without overwriting a path that has since become healthy.
 *
 * The runtime lives in `../recovery/report.ts` and `../recovery/run.ts`; these are the frozen types a consumer reads.
 * A change to a field here is a contract change and bumps `RECOVERY_VERSION` or `RECOVERY_RECEIPT_VERSION` in
 * `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The hazards recovery recognises, in the order a report lists them. */
export type RecoveryHazard =
  | "cache-lock"
  | "cache-staging"
  | "cache-entry"
  | "build-staging"
  | "build-replaced"
  | "migration-journal";

/** What one action produced: state recovered, state preserved because its owner is alive, or a hazard recovery failed to handle. */
export type RecoveryStatus = "recovered" | "preserved" | "failed";

/** The outcome of a pass: nothing to do, something recovered, or at least one action failed. */
export type RecoveryOutcome = "clean" | "recovered" | "failed";

/** One hazard and what recovery did with it. */
export interface RecoveryAction {
  /** Stable identifier: the hazard and the affected path, so two equivalent runs name the same action. */
  readonly id: string;
  /** The hazard this action handled. */
  readonly hazard: RecoveryHazard;
  /** `recovered` when state was moved, `preserved` when a live owner kept it, `failed` when it could not be handled. */
  readonly status: RecoveryStatus;
  /** The affected path, relative to the site root, with `/` separators. */
  readonly path: string;
  /** Where the moved bytes now live, relative to the site root; present exactly when `status` is `recovered`. */
  readonly quarantine?: string;
  /** A stable diagnostic code, such as `recovery.cache-lock-abandoned`; present when the action has a reason to name. */
  readonly code?: string;
  /** Where the hazard sits, so a failure points at the file or folder it names. */
  readonly pos?: SourcePos;
}

/** The report: the outcome of a pass and one entry per hazard it handled, in canonical order. */
export interface RecoveryReport {
  /** The report format version, always 1. */
  readonly version: 1;
  /** `clean` when there was nothing to do, `recovered` when every found hazard was handled, `failed` otherwise. */
  readonly outcome: RecoveryOutcome;
  /** Every action, sorted by hazard then path. */
  readonly actions: readonly RecoveryAction[];
  /** The rollback receipt's path, relative to the site root; present exactly when at least one move was made. */
  readonly receipt?: string;
}

/** One path recovery moved, and where it moved it to. */
export interface RecoveryMove {
  /** The path before the move, relative to the site root. */
  readonly from: string;
  /** The path after the move, relative to the site root. */
  readonly to: string;
  /** `quarantine` moves a damaged artifact aside; `restore` puts a healthy replaced output back. */
  readonly kind: "quarantine" | "restore";
}

/** The rollback receipt: every move one recovery pass made, so a later run can put the bytes back. */
export interface RecoveryReceipt {
  /** The receipt format version, always 1. */
  readonly version: 1;
  /** SHA-256 over the moves, so the same recovered state gives the same receipt id. */
  readonly id: string;
  /** The action ids this receipt belongs to, sorted. */
  readonly actions: readonly string[];
  /** Every move, in the order recovery made it. */
  readonly moves: readonly RecoveryMove[];
}

/** One reason a serialized report or receipt is not the shape this version reads, positioned by JSON Pointer. */
export interface RecoveryProblem {
  /** JSON Pointer to the offending value, such as `/actions/2/status`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `recovery.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized recovery report: the report only when every value passed. */
export interface RecoveryReportParseResult {
  readonly report?: RecoveryReport;
  readonly problems: readonly RecoveryProblem[];
}

/** The result of reading a serialized rollback receipt: the receipt only when every value passed. */
export interface RecoveryReceiptParseResult {
  readonly receipt?: RecoveryReceipt;
  readonly problems: readonly RecoveryProblem[];
}

/** What `mizzen reproduce --rollback` did with a receipt. */
export interface RecoveryRollbackResult {
  /** The receipt id that was read. */
  readonly id: string;
  /** Paths put back, sorted. */
  readonly restored: readonly string[];
  /** Paths left alone because another healthy path already occupies them, sorted. */
  readonly preserved: readonly string[];
}
