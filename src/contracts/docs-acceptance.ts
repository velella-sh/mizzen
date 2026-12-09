/**
 * The Documentation Acceptance contract: the versioned manifest and report that prove a first-time user can follow
 * the guides and examples against the installed package.
 *
 * A guide carries runnable fences (`test`), and each one gets a page-local id such as `example-3`. A manifest names
 * the fences that are part of acceptance and the repository test that proves the command succeeds, so the check is
 * explicit instead of inferred: an id that names no fence, or one declared twice, is refused rather than guessed.
 *
 * Running the declared tests writes a report — one outcome per declared fence — and `mizzen check site` surfaces that
 * report at the fence's own source line. The manifest is `docs-acceptance.json` at the site root; the report is
 * `.mizzen/docs-acceptance.json`. Both are version 1, and a field this version does not name is refused instead of
 * being dropped.
 *
 * The runtime lives in `../docs-acceptance/`; these are the frozen types a consumer reads. A change to a field here is
 * a contract change and bumps `DOCS_ACCEPTANCE_VERSION` in `version.ts`.
 */

/** One declared acceptance check: a guide fence and the repository test that proves its command. */
export interface DocsAcceptanceCheck {
  /** The guide's source file, relative to the site root, such as `install.md`. */
  readonly page: string;
  /** The fence's page-local id, such as `example-3`. */
  readonly id: string;
  /** The repository test that proves the command, relative to the repository root. */
  readonly test: string;
}

/** The manifest: every guide fence that is part of acceptance and the test that proves it. */
export interface DocsAcceptanceManifest {
  /** The manifest version. Only 1 exists. */
  readonly version: 1;
  /** The declared checks, in the order a reader wrote them. */
  readonly checks: readonly DocsAcceptanceCheck[];
}

/** How a declared check ended: its test passed, failed, or was not run. */
export type DocsAcceptanceState = "passed" | "failed" | "not-run";

/** One check's outcome, matched back to the manifest by page and id. */
export interface DocsAcceptanceResult {
  /** The guide's source file, relative to the site root. */
  readonly page: string;
  /** The fence's page-local id. */
  readonly id: string;
  /** The repository test the outcome came from. */
  readonly test: string;
  /** Whether the test passed, failed, or did not run. */
  readonly state: DocsAcceptanceState;
  /** What the test reported, such as its first failure line, when it has one. */
  readonly detail?: string;
}

/** The report: one outcome per declared check, sorted by page then id, so the same run serializes the same bytes. */
export interface DocsAcceptanceReport {
  /** The report version. Only 1 exists. */
  readonly version: 1;
  /** Every declared check's outcome, sorted by page then id. */
  readonly checks: readonly DocsAcceptanceResult[];
}

/** One reason a serialized document is not the shape this version reads, positioned by JSON Pointer. */
export interface DocsAcceptanceProblem {
  /** JSON Pointer to the offending value, such as `/checks/2/test`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `docs-acceptance.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a manifest: the manifest only when every value passed. */
export interface DocsAcceptanceManifestParseResult {
  readonly manifest?: DocsAcceptanceManifest;
  readonly problems: readonly DocsAcceptanceProblem[];
}

/** The result of reading a report: the report only when every value passed. */
export interface DocsAcceptanceReportParseResult {
  readonly report?: DocsAcceptanceReport;
  readonly problems: readonly DocsAcceptanceProblem[];
}
