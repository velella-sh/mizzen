/**
 * The versioned Index and Sync Efficiency report: what one `mizzen build` made of its provider-neutral search index,
 * how Pagefind was fed, and how much of the next provider sync is already done. A change to a field here is a contract
 * change and bumps `SEARCH_EFFICIENCY_VERSION` in `version.ts`.
 */
import type { SearchIndex } from "./search-migration.ts";

/** One indexed snapshot: the same digest the provider sync names. */
export interface SearchEfficiencyIndex {
  /** The provider-neutral index version this report read. */
  readonly version: 1;
  /** SHA-256 of the index's documents as canonical JSON, as `SearchIndex.digest` computes it. */
  readonly digest: string;
  /** How many documents the index holds. */
  readonly documents: number;
}

/** How Pagefind was built from the index. */
export interface SearchEfficiencyPagefind {
  /** `records` when Pagefind read the index's documents, `disabled` when the site writes no Pagefind index. */
  readonly mode: "records" | "disabled";
  /** Pagefind records written, or 0 when Pagefind is disabled. */
  readonly records: number;
  /** True when the build returned an index Pagefind had already written for the same content. */
  readonly reused: boolean;
}

/** The index the previous build left for the next sync. */
export interface SearchEfficiencyPrevious {
  /** SHA-256 of the previous index's documents. */
  readonly digest: string;
  /** How many documents the previous index holds. */
  readonly documents: number;
}

/** What changed between the previous index and this one, counted by stable document id. */
export interface SearchEfficiencyChange {
  /** Documents whose id is new. */
  readonly added: number;
  /** Documents whose id exists with different bytes. */
  readonly updated: number;
  /** Ids this index no longer holds. */
  readonly deleted: number;
  /** Documents whose id and bytes are unchanged. */
  readonly unchanged: number;
}

/**
 * The report `mizzen build --diagnose` writes to `.mizzen/search-efficiency.json`. It is derived only from the build's
 * own values: the index it wrote, how Pagefind read it, the index a previous build left at
 * `.mizzen/search-index.json`, and the difference between the two.
 */
export interface SearchEfficiencyReport {
  /** The report format version; a reader accepts only 1. */
  readonly version: 1;
  /** The index this build wrote and a provider sync receives. */
  readonly index: SearchEfficiencyIndex;
  /** How Pagefind was built from that index. */
  readonly pagefind: SearchEfficiencyPagefind;
  /** The previous build's index, or `null` when this build wrote the first one. */
  readonly previous: SearchEfficiencyPrevious | null;
  /** The work the next sync would do, or `null` when there is no previous index. */
  readonly change: SearchEfficiencyChange | null;
}

/** One reason a stored index or report is not the shape version 1 reads, positioned by JSON Pointer. */
export interface SearchEfficiencyProblem {
  /** JSON Pointer of the value that is wrong; empty for the document itself. */
  readonly path: string;
  /** A stable `search-efficiency.*` code. */
  readonly code: string;
  /** What to change, in one sentence. */
  readonly message: string;
}

/** Either a report or every reason the value is not one, never both. */
export interface SearchEfficiencyReportParseResult {
  readonly report?: SearchEfficiencyReport;
  readonly problems: readonly SearchEfficiencyProblem[];
}

/** Either the provider-neutral index a previous build stored, or every reason it cannot be read. */
export interface SearchEfficiencyIndexParseResult {
  readonly index?: SearchIndex;
  readonly problems: readonly SearchEfficiencyProblem[];
}
