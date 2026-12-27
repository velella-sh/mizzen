/**
 * The Operations and Maintenance Playbooks contract (#2276-#2279): one Markdown page per maintenance scope, its
 * versioned front matter, and the positioned problems a reader reports.
 *
 * A playbook is documentation, not an action: nothing here runs a command. Its front matter is a closed version 1
 * document, so a field this release does not name is refused instead of guessed or dropped, and every problem names
 * the page, line, and column a reader opens.
 */

/** The maintenance scopes version 1 names. Each scope has exactly one playbook page. */
export type PlaybookScope = "development" | "regression" | "performance" | "incident" | "release";

/** The version 1 front matter of one playbook page. */
export interface PlaybookFrontMatter {
  readonly version: 1;
  readonly scope: PlaybookScope;
  readonly title: string;
}

/** One positioned problem in a playbook page, at a 1-based line and column. */
export interface PlaybookProblem {
  /** The page path, relative to the playbooks folder, with forward slashes. */
  readonly path: string;
  /** Stable identifier, such as `playbook.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead. */
  readonly message: string;
  readonly line: number;
  readonly column: number;
}

/** The parsed front matter and the first body line, or every reason the page was refused. */
export interface PlaybookParseResult {
  readonly frontMatter?: PlaybookFrontMatter;
  /** The 1-based line after the closing `---`; the body starts there. */
  readonly bodyLine: number;
  readonly problems: readonly PlaybookProblem[];
}
