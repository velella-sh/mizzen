/**
 * The build's side of Index and Sync Efficiency: the one provider-neutral index the build stores, the previous index a
 * report compares against, the report itself, and the index a later sync reads. The pipeline calls this after its
 * outputs ran, so the index is built once per build.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Diagnostic, Site, SearchEfficiencyPagefind, SearchEfficiencyReport, SearchIndex } from "../contracts/index.ts";
import { pagefindFactsOf, sharedSearchIndex } from "../outputs/search-index.ts";
import {
  readStoredSearchIndex,
  searchEfficiencyReport,
  serializeSearchIndex,
  SEARCH_INDEX_PATH,
} from "./report.ts";

/** What the pipeline knows when it asks for the build's search state. */
export interface SearchBuildOptions {
  /** The site root, where the index and the report are written. */
  readonly root: string;
  /** The site whose outputs just ran. */
  readonly site: Site;
  /** True for `mizzen build --diagnose`, which also writes the report. */
  readonly diagnose: boolean;
  /** True for a build that persists its index for the next sync. */
  readonly cache: boolean;
  /** Where a finding about the previous index goes, at its own file. */
  readonly report: (diagnostic: Diagnostic) => void;
}

/** What the build carries after its search work. */
export interface SearchBuildState {
  /** The index this build wrote, when it needed one. */
  readonly index?: SearchIndex;
  /** The efficiency report, only with `--diagnose`. */
  readonly report?: SearchEfficiencyReport;
}

/** What the report says Pagefind did, from the facts the output recorded during this run. */
function pagefindOf(site: Site, index: SearchIndex): SearchEfficiencyPagefind {
  if (site.config.outputs.search === false) return { mode: "disabled", records: 0, reused: false };
  const facts = pagefindFactsOf(site);
  return { mode: "records", records: facts?.records ?? index.documents.length, reused: facts?.reused ?? false };
}

/**
 * The index a build shares and, with `--diagnose`, the report over it. A site with `search: false` has no index, and a
 * build that neither diagnoses nor caches never builds one. An unreadable previous index is a warning at its own file
 * and the build is treated as the first one.
 */
export async function searchBuildOf(options: SearchBuildOptions): Promise<SearchBuildState> {
  if ((!options.diagnose && !options.cache) || options.site.config.search === false) return {};
  const index = sharedSearchIndex(options.site);
  if (!options.diagnose) return { index };
  const stored = await readStoredSearchIndex(options.root);
  if (stored.problems.length > 0) {
    options.report({
      id: "search-efficiency.previous-invalid",
      severity: "warning",
      message: `The previous search index cannot be read: ${stored.problems[0]!.message}`,
      pos: { file: SEARCH_INDEX_PATH, line: 1, column: 1, endLine: 1, endColumn: 1 },
      help: "Delete the file, or run a build to replace it.",
    });
  }
  return {
    index,
    report: searchEfficiencyReport({
      index,
      previous: stored.index ?? null,
      pagefind: pagefindOf(options.site, index),
    }),
  };
}

/** Stores the index a later sync reads as `previous`; a read-only site root still publishes, so this is best effort. */
export async function persistSearchIndex(root: string, index: SearchIndex | undefined): Promise<void> {
  if (index === undefined) return;
  const abs = join(root, SEARCH_INDEX_PATH);
  await mkdir(dirname(abs), { recursive: true }).catch(() => undefined);
  await writeFile(abs, serializeSearchIndex(index)).catch(() => undefined);
}
