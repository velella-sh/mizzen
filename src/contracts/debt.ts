/**
 * The Debt Closure or Scheduling contract (#2284): one versioned ledger records every `shortcut:` marker in the scoped
 * sources as either resolved or scheduled with an owner and a rationale, and the review outcome says whether any debt
 * is hidden, missing, or claimed resolved while its marker remains.
 *
 * These types are type-only. The reader, scanner, and review live in `../gates/debt.ts`.
 */

/** Whether a recorded debt was resolved in the source or scheduled for later. */
export type DebtStatus = "resolved" | "scheduled";

/** One `shortcut:` marker and what the release decided about it. */
export interface DebtEntry {
  /** Stable identifier, lowercase words joined by dashes. */
  readonly id: string;
  /** Repository-relative source path, such as `src/data/public.ts`. */
  readonly path: string;
  /** 1-based line of the `shortcut:` marker. */
  readonly line: number;
  /** 1-based column of the `shortcut:` token. */
  readonly column: number;
  readonly status: DebtStatus;
  /** Who owns the scheduled debt; required when scheduled. */
  readonly owner?: string;
  /** Why the debt is scheduled instead of fixed now; required when scheduled. */
  readonly rationale?: string;
}

/** Every recorded shortcut in a release and the source roots the ledger covers. */
export interface DebtLedger {
  readonly version: 1;
  /** The release whose debt this records, as a semver string. */
  readonly package: string;
  /** Repository-relative source roots the ledger covers, sorted, such as `src` and `test`. */
  readonly scope: readonly string[];
  /** Every entry, sorted by path, line, column, then id. */
  readonly entries: readonly DebtEntry[];
}

/** One problem: a JSON Pointer into the ledger for shape errors, or a source location for review findings. */
export interface DebtProblem {
  /** JSON Pointer such as `/entries/1/status`, or a repository-relative source path for a review finding. */
  readonly path: string;
  /** 1-based source line; present on review findings. */
  readonly line?: number;
  /** 1-based source column; present on review findings. */
  readonly column?: number;
  /** Stable identifier, such as `debt.unknown-key` or `debt.hidden-shortcut`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized ledger: the ledger only when every value passed. */
export interface DebtLedgerParseResult {
  readonly ledger?: DebtLedger;
  readonly problems: readonly DebtProblem[];
}

/** One `shortcut:` marker found in a source file. */
export interface ShortcutMarker {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  /** The source line, trimmed. */
  readonly text: string;
}

/** What the review found for one ledger entry. */
export type DebtRowOutcome = "resolved" | "scheduled" | "open";

/** One ledger entry and the verdict the source scan gave it. */
export interface DebtReviewEntry {
  readonly id: string;
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly status: DebtStatus;
  readonly owner?: string;
  readonly rationale?: string;
  readonly outcome: DebtRowOutcome;
}

/** Whether the release closed its debt ledger: every debt resolved or scheduled and no hidden shortcuts. */
export type DebtReviewOutcome = "closed" | "open";

/** The review outcome for one release. */
export interface DebtReviewReport {
  readonly version: 1;
  readonly package: string;
  readonly scope: readonly string[];
  /** `closed` exactly when `problems` is empty. */
  readonly outcome: DebtReviewOutcome;
  /** One row per ledger entry, in canonical order. */
  readonly entries: readonly DebtReviewEntry[];
  /** Every hidden marker and every entry that disagrees with the source, sorted by location. */
  readonly problems: readonly DebtProblem[];
}
