/**
 * The public Documentation and Release Consistency contract (#2070, #2092, #2093): the two Markdown tables a site may
 * generate from code, their version, and the positioned problems a reader reports.
 *
 * The tables stay Markdown so a reader sees them where they are written. `parseDocsTruthTable` reads one back and
 * refuses an unknown column, a malformed row, or a value of the wrong shape with a stable code and a line, so the
 * documentation gate can tell a stale table from an unreadable one instead of guessing.
 *
 * The runtime that renders and checks the tables lives in `../docs-truth/`; these are the frozen types a consumer reads.
 * A change to a field here is a contract change and bumps `DOCS_TRUTH_VERSION` in `version.ts`.
 */

/** The tables version 1 names. A marker that names another id is refused instead of ignored. */
export type DocsTruthTableId = "version" | "theme-contract";

/** One row of the generated version table: a contract, the constant it is read from, and the version this build ships. */
export interface DocsTruthVersionRow {
  readonly contract: string;
  readonly constant: string;
  readonly version: string;
}

/** One row of the generated theme-contract table: a contract version, the release that shipped it, and what it added. */
export interface DocsTruthThemeContractRow {
  readonly version: string;
  readonly release: string;
  readonly adds: string;
}

/** One refused table, positioned by line within the table text the reader was given. */
export interface DocsTruthProblem {
  /** Stable identifier, such as `docs-truth.unknown-column`; never reused for another meaning. */
  readonly id: string;
  /** The 1-based line within the supplied table text. */
  readonly line: number;
  /** What is wrong, and what a correct table names instead. */
  readonly message: string;
}

/** Either the rows a table names, or every problem that stopped the reader; never both. */
export interface DocsTruthParseResult<T> {
  readonly rows?: readonly T[];
  readonly problems: readonly DocsTruthProblem[];
}
