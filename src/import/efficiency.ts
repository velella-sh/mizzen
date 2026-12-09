/**
 * The Existing Importer Efficiency report (`0213-import-efficiency`, #2232–#2235): what one import spent to read and
 * parse its source, as the versioned `ImportEfficiencyReport` that `mizzen import <name> <dir> --efficiency` prints.
 *
 * It is computed from the {@link ImportAnalysis.overhead} the pipeline already gathered, so the report cannot disagree
 * with the import it describes. The savings are the parses and disk reads the old pipeline would have run more than this
 * one: a page used to be parsed for its links, again for its blocks, and again for a target's anchors, and a file was
 * read from disk for each pass. `parsesSaved` and `readsSaved` are per page and per read, so a regression lowers them
 * rather than hiding a negative.
 */
import type { ImportEfficiencyCounts, ImportEfficiencyReport, ImportEfficiencySavings } from "../contracts/import-efficiency.ts";
import { IMPORT_EFFICIENCY_VERSION } from "../contracts/version.ts";
import type { ImportOverhead } from "./analyze.ts";

/**
 * The parses the old pipeline ran beyond this one, per page. The old pipeline parsed every page once to rewrite its
 * links and again to read its block declarations, and a page that was a link target read for its heading anchors was
 * parsed a third time; this stage parses each page once and, for an `.mdx` page, one more time for its block
 * declarations. So the saving is two per page against what this stage ran, never below zero.
 */
function parsesSaved(overhead: ImportOverhead): number {
  return Math.max(0, overhead.pages * 2 - overhead.markdownParses);
}

/**
 * The source reads the old pipeline made from disk beyond this one: every cache hit is a second read of a file the old
 * pipeline would have taken from disk again.
 */
function readsSaved(overhead: ImportOverhead): number {
  return overhead.cacheReads;
}

/** The report for one import, from the overhead the pipeline gathered. */
export function importEfficiencyReport(importer: string, source: string, overhead: ImportOverhead): ImportEfficiencyReport {
  const counts: ImportEfficiencyCounts = {
    pages: overhead.pages,
    markdownParses: overhead.markdownParses,
    frontMatterParses: overhead.frontMatterParses,
    reads: overhead.reads,
    diskReads: overhead.diskReads,
    cacheReads: overhead.cacheReads,
    temporaryFiles: overhead.temporaryFiles,
  };
  const savings: ImportEfficiencySavings = { parsesSaved: parsesSaved(overhead), readsSaved: readsSaved(overhead) };
  return { version: IMPORT_EFFICIENCY_VERSION, importer, source, counts, savings };
}

/** The report as its exact JSON text: two-space indentation with one trailing line feed, so two runs write the same bytes. */
export function importEfficiencyJson(report: ImportEfficiencyReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** One line a person reads: the pages, the parses and splits, the reads, and the savings. */
export function importEfficiencyText(report: ImportEfficiencyReport): string {
  const { counts } = report;
  const parses = `${counts.markdownParses} Markdown parse${counts.markdownParses === 1 ? "" : "s"}`;
  const splits = `${counts.frontMatterParses} front-matter split${counts.frontMatterParses === 1 ? "" : "s"}`;
  const reads = `${counts.reads} source read${counts.reads === 1 ? "" : "s"} (${counts.diskReads} from disk, ${counts.cacheReads} cached)`;
  const temp = `${counts.temporaryFiles} temporary file${counts.temporaryFiles === 1 ? "" : "s"}`;
  return `${report.importer} import of ${report.source}: ${counts.pages} page${counts.pages === 1 ? "" : "s"}, ${parses}, ${splits}, ${reads}, ${temp}; saved ${report.savings.parsesSaved} parse${report.savings.parsesSaved === 1 ? "" : "s"} and ${report.savings.readsSaved} read${report.savings.readsSaved === 1 ? "" : "s"}\n`;
}
