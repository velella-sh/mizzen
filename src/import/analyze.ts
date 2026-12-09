/**
 * The one pipeline every `mizzen import` path runs: read the source, let the importer convert it, complete the inventory,
 * map every file, rewrite links, and report accuracy and coverage. `mizzen import` and `mizzen import --corpus` both call
 * this, so a corpus case and a preview can never disagree about how a source migrated.
 *
 * Each page is parsed once. Its tree answers both the link rewrite and the block reader, and its front matter is split
 * once, so a plain `.md` page costs one Markdown parse and one front-matter split instead of the two or three each used
 * to cost. The source reads each file from disk at most once. {@link ImportAnalysis.overhead} records what the parse and
 * the reads cost, which `mizzen import --efficiency` reports.
 */
import type { Diagnostic } from "../contracts/index.ts";
import { documentOfMarkdown, markdownDocumentOf } from "../markdown/document.ts";
import { accuracyReport, type AccuracyReport } from "./accuracy.ts";
import type { Importer, ImportOutcome, ImportedPage, ImportSource } from "./contract.ts";
import { coverageReport, type CoverageReport } from "./coverage.ts";
import { inventoryOf } from "./inventory.ts";
import { rewriteLinksOf, type ParsedLinkPage } from "./links.ts";
import { buildMappings, type ImportMapping } from "./mapping.ts";
import { parseImportPages, type ParsedImportPage } from "./page-parse.ts";
import { readImportSource } from "./source.ts";

/** What one import spent to read and parse its source, all deterministic for the same input. */
export interface ImportOverhead {
  /** Content pages the importer produced. */
  readonly pages: number;
  /** Markdown parses the shared stage ran: one per page, plus one per `.mdx` page read for its blocks. */
  readonly markdownParses: number;
  /** Front-matter splits the shared stage ran: one per page. */
  readonly frontMatterParses: number;
  /** Every source read the importer made, cached or not. */
  readonly reads: number;
  /** The reads that went to disk. A file is read from disk at most once. */
  readonly diskReads: number;
  /** The reads the source served from bytes it had already read. */
  readonly cacheReads: number;
  /** Temporary files the import created and removed outside the destination; the shared pipeline creates none. */
  readonly temporaryFiles: number;
}

/** Everything one import computed: the source read, the mapping, and the two reports the preview and the corpus share. */
export interface ImportAnalysis {
  readonly source: ImportSource;
  readonly outcome: ImportOutcome;
  readonly mappings: readonly ImportMapping[];
  /** The pages after link rewriting, which is what the generated project writes. */
  readonly pages: readonly ImportedPage[];
  /** Every diagnostic: the importer's, the mapping's, the link rewriter's, in that order. */
  readonly diagnostics: readonly Diagnostic[];
  readonly accuracy: AccuracyReport;
  readonly coverage: CoverageReport;
  /** What reading and parsing the source cost, for the efficiency report. */
  readonly overhead: ImportOverhead;
}

/**
 * Every block declaration the generated pages carry that the shared Markdown model refuses, at its source line. A `.md`
 * page reuses the tree the link rewrite parsed; an `.mdx` page reads its blocks from a full-stack parse of its body,
 * because the MDX lowering refuses the raw HTML a block marker is.
 */
async function blockDiagnostics(
  pages: readonly ImportedPage[],
  parsed: ReadonlyMap<string, ParsedImportPage>,
): Promise<{ readonly diagnostics: readonly Diagnostic[]; readonly parses: number }> {
  const diagnostics: Diagnostic[] = [];
  let parses = 0;
  for (const page of pages) {
    if (!/\.mdx?$/i.test(page.destination)) continue;
    const view = parsed.get(page.source);
    if (view === undefined) continue;
    if (view.kind === "md" && view.tree !== undefined) {
      const { diagnostics: found } = markdownDocumentOf({ file: page.source, tree: view.tree, markdown: view.body, bodyLine: view.bodyLine });
      diagnostics.push(...found);
      continue;
    }
    const { diagnostics: found } = await documentOfMarkdown(view.body, page.source, view.bodyLine);
    parses += 1;
    diagnostics.push(...found);
  }
  return { diagnostics, parses };
}

/** Reads `root` and runs the pipeline for `importer`; the caller decides what to do with the result. */
export async function analyzeImport(importer: Importer, root: string): Promise<ImportAnalysis> {
  const source = readImportSource(root);
  const outcome = await importer.import(source);
  const { files } = inventoryOf(source.files, outcome.files);
  const { mappings, diagnostics } = buildMappings(files, outcome.pages, outcome.assets, outcome.config, outcome.urls, outcome.base);
  const parsed = await parseImportPages(outcome.pages);
  const views = new Map<string, ParsedLinkPage>();
  for (const [sourcePath, page] of parsed.pages) {
    views.set(sourcePath, { body: page.body, prefix: page.prefix, tree: page.tree, lineBase: 1 });
  }
  const links = rewriteLinksOf(outcome.pages, mappings, views, {
    ...(outcome.base === undefined ? {} : { base: outcome.base }),
    ...(outcome.contentRoot === undefined ? {} : { contentRoot: outcome.contentRoot }),
  });
  const blocks = await blockDiagnostics(outcome.pages, parsed.pages);
  const found = [...outcome.diagnostics, ...diagnostics, ...links.diagnostics, ...blocks.diagnostics];
  const accuracy = accuracyReport(links.pages, mappings, found);
  const coverage = coverageReport(links.pages, mappings, links.counts);
  const overhead: ImportOverhead = {
    pages: outcome.pages.length,
    markdownParses: parsed.parses + blocks.parses,
    frontMatterParses: parsed.frontMatterParses,
    reads: source.stats.reads,
    diskReads: source.stats.diskReads,
    cacheReads: source.stats.cacheHits,
    temporaryFiles: 0,
  };
  return { source, outcome, mappings, pages: links.pages, diagnostics: found, accuracy, coverage, overhead };
}
