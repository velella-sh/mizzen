/**
 * The one pipeline every `mizzen import` path runs: read the source, let the importer convert it, complete the inventory,
 * map every file, rewrite links, and report accuracy and coverage. `mizzen import` and `mizzen import --corpus` both call
 * this, so a corpus case and a preview can never disagree about how a source migrated.
 */
import type { Diagnostic } from "../contracts/index.ts";
import { parseFrontMatter } from "../content/frontmatter.ts";
import { documentOfMarkdown } from "../markdown/document.ts";
import { accuracyReport, type AccuracyReport } from "./accuracy.ts";
import type { Importer, ImportOutcome, ImportedPage, ImportSource } from "./contract.ts";
import { coverageReport, type CoverageReport } from "./coverage.ts";
import { inventoryOf } from "./inventory.ts";
import { rewriteLinks } from "./links.ts";
import { buildMappings, type ImportMapping } from "./mapping.ts";
import { readImportSource } from "./source.ts";

/** Everything one import computed: the source read, the mapping, and the two reports the preview and the corpus share. */
export interface ImportAnalysis {
  readonly source: ImportSource;
  readonly outcome: ImportOutcome;
  readonly mappings: readonly ImportMapping[];
  /** The pages after link rewriting, which is what the generated project writes. */
  readonly pages: readonly ImportedPage[];
  /** Every diagnostic: the importer's, the mapping's, and the link rewriter's, in that order. */
  readonly diagnostics: readonly Diagnostic[];
  readonly accuracy: AccuracyReport;
  readonly coverage: CoverageReport;
}

/** Every block declaration the generated pages carry that the shared Markdown model refuses, at its source line. */
async function blockDiagnostics(pages: readonly ImportedPage[]): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];
  for (const page of pages) {
    if (!/\.mdx?$/i.test(page.destination)) continue;
    const front = parseFrontMatter(page.contents, page.source);
    const { diagnostics: found } = await documentOfMarkdown(front.body, page.source, front.bodyLine);
    diagnostics.push(...found);
  }
  return diagnostics;
}

/** Reads `root` and runs the pipeline for `importer`; the caller decides what to do with the result. */
export async function analyzeImport(importer: Importer, root: string): Promise<ImportAnalysis> {
  const source = readImportSource(root);
  const outcome = await importer.import(source);
  const { files } = inventoryOf(source.files, outcome.files);
  const { mappings, diagnostics } = buildMappings(files, outcome.pages, outcome.assets, outcome.config, outcome.urls, outcome.base);
  const links = rewriteLinks(outcome.pages, mappings, {
    ...(outcome.base === undefined ? {} : { base: outcome.base }),
    ...(outcome.contentRoot === undefined ? {} : { contentRoot: outcome.contentRoot }),
  });
  const blocks = await blockDiagnostics(outcome.pages);
  const found = [...outcome.diagnostics, ...diagnostics, ...links.diagnostics, ...blocks];
  const accuracy = accuracyReport(links.pages, mappings, found);
  const coverage = coverageReport(links.pages, mappings, links.counts);
  return { source, outcome, mappings, pages: links.pages, diagnostics: found, accuracy, coverage };
}
