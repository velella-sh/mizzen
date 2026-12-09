/**
 * The Existing Importer Efficiency contract (`0213-import-efficiency`, #2232–#2235): what one import spent to read and
 * parse its source, as a versioned `ImportEfficiencyReport` that `mizzen import <name> <dir> --efficiency` prints.
 *
 * The report is the public record of the epic's outcome: an import used to parse every page two or three times — once
 * to rewrite its links, once to read its block declarations, and once for the anchors of a page that was the target of
 * an anchor link — and read a file from disk again for each pass. This report names, for one source, how many pages the
 * import carried, how many Markdown parses and front-matter splits it ran, how many times it read the source and how many
 * of those reads the cache served, and the temporary files it created outside the destination. Every number is
 * deterministic for the same source, so two runs of the same scenario agree.
 *
 * The runner lives in `../import/efficiency.ts`, the reader in `../runtime/import-efficiency.ts`; these are the frozen
 * types a consumer reads. A change to a field here is a contract change and bumps `IMPORT_EFFICIENCY_VERSION` in
 * `version.ts`.
 */

/** The version this build writes and reads. */
export type ImportEfficiencyVersion = 1;

/**
 * One measured count. `pages` is the content pages the import carried; `markdownParses` and `frontMatterParses` are the
 * parses and splits the shared stage ran; `reads`, `diskReads`, and `cacheReads` are the source reads, the ones that went
 * to disk, and the ones the cache served; `temporaryFiles` is how many temporary files the import created and removed.
 */
export interface ImportEfficiencyCounts {
  /** Content pages the importer produced. */
  readonly pages: number;
  /** Markdown parses the shared stage ran: one per page, plus one per `.mdx` page read for its block declarations. */
  readonly markdownParses: number;
  /** Front-matter splits the shared stage ran: one per page. */
  readonly frontMatterParses: number;
  /** Every source read the import made, cached or not. */
  readonly reads: number;
  /** The reads that went to disk. A file is read from disk at most once. */
  readonly diskReads: number;
  /** The reads the source served from bytes it had already read. */
  readonly cacheReads: number;
  /** Temporary files the import created and removed outside the destination. The shared pipeline creates none. */
  readonly temporaryFiles: number;
}

/**
 * What one import saved against the old pipeline. `parsesSaved` is how many Markdown parses the one-parse-per-page stage
 * avoided, and `readsSaved` how many source reads the byte cache avoided. Both are non-negative, so a regression shows up
 * as a smaller saving rather than a hidden negative.
 */
export interface ImportEfficiencySavings {
  /** Markdown parses the old pipeline would have run beyond this one, per page. */
  readonly parsesSaved: number;
  /** Source reads the old pipeline would have made from disk beyond this one. */
  readonly readsSaved: number;
}

/** The report one import's efficiency measurement prints. */
export interface ImportEfficiencyReport {
  /** The report format. Only 1 exists. */
  readonly version: ImportEfficiencyVersion;
  /** The importer the measured import named, such as `docusaurus`. */
  readonly importer: string;
  /** The source path the import read, relative to the working directory, using `/`. */
  readonly source: string;
  /** Nested counts, so the report shows the reads and parses beside what they cost to compute. */
  readonly counts: ImportEfficiencyCounts;
  /** What one parse per page and the byte cache saved against the old pipeline. */
  readonly savings: ImportEfficiencySavings;
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface ImportEfficiencyProblem {
  /** JSON Pointer to the offending value, such as `/counts/markdownParses`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `import-efficiency.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface ImportEfficiencyParseResult {
  readonly report?: ImportEfficiencyReport;
  readonly problems: readonly ImportEfficiencyProblem[];
}
