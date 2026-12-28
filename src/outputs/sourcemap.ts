import type { Page, Site } from "../contracts/content.ts";
import type { Output, OutputContext, OutputFile } from "../contracts/output.ts";
import { isAppPage } from "./app-pages.ts";
import { sourcemapFactsOf, type ClaimEntry, type LinkEntry } from "./markdown-facts.ts";

export { claimsOf, linksOf } from "./markdown-facts.ts";

/** Where the map lands, relative to the output folder. */
const FILE = "sourcemap.json";

/** One heading of a page, as the source map records it. */
interface Section {
  /** The `id` the heading has in the built HTML. */
  readonly id: string;
  /** Heading level, 1 to 6. */
  readonly level: number;
  /** The file the heading is written in: the data file for a field, the template for shared wording. */
  readonly file: string;
  /** 1-based line in the source file, front matter included. */
  readonly line: number;
  /** 1-based column where the heading starts. */
  readonly column: number;
  /** 1-based line where the heading ends (the same as `line` for a one-line heading). */
  readonly endLine: number;
  /** Column of the heading's last character (inclusive). */
  readonly endColumn: number;
  /** The heading's plain text, as the built page shows it. */
  readonly text: string;
}

/** One block of a page: its stable id and the exact source range it occupies. */
interface BlockEntry {
  /** The block's stable identifier, the same one the page's HTML carries as `data-block`. */
  readonly id: string;
  /** The file the block is written in: the page's source, or a data file for a field-placed block. */
  readonly file: string;
  /** 1-based line where the block starts. */
  readonly line: number;
  /** 1-based column where the block starts. */
  readonly column: number;
  /** 1-based line where the block ends. */
  readonly endLine: number;
  /** Column of the block's last character (inclusive). */
  readonly endColumn: number;
}

/** One page of the map. `sections`, `links`, and `claims` are always present, in document order. */
interface PageEntry {
  /** The page's URL path from the site root, as the model writes it. */
  readonly url: string;
  /** The source file, relative to the repository root, with forward slashes. */
  readonly source: string;
  /** The template a record page was instantiated from, when the page is a record page. */
  readonly template?: string;
  /** Headings in document order. */
  readonly sections: readonly Section[];
  /** Links in document order. */
  readonly links: readonly LinkEntry[];
  /** Trust and drift claims in document order: examples first, then code references at each position. */
  readonly claims: readonly ClaimEntry[];
  /** Stable blocks in document order; absent on a site that builds no block ids. */
  readonly blocks?: readonly BlockEntry[];
}

/** A page's source file, relative to the repository root, with forward slashes on every platform. */
function sourcePath(page: Page, file = page.source.file): string {
  return file.replace(/\\/g, "/");
}

/**
 * Writes `sourcemap.json`: one entry per document page, naming its source file and,
 * for every heading, Markdown link, and trust or drift claim, the exact range in the source that produced it.
 *
 * The positions are the ones the model kept. A page's headings already carry their source line, so sections read
 * `page.headings` directly. Links are inline nodes the model does not keep, so the output reads compact per-page facts
 * shared with the related output, parsing each page at most once per build; `page.source.line` is the line its body
 * starts on, so positions come back relative to the whole file, front matter included.
 *
 * App pages are left out: they are programs, not documents, and the spec's source map is about content. Pages are
 * sorted by URL and each list stays in document order, so the same model gives the same bytes.
 *
 * ## Claims
 *
 * `claims` is where a page's trust and drift signals touch the source, so a consumer can go from a
 * `trust.json` reason or a `drift.json` finding to the exact text it rests on:
 *
 * - `trust` claims are the page's runnable examples (`test` fences); `example` is the id the example
 *   report and the theme use, and the span covers the whole fence.
 * - `drift` claims are the page's `path:line` code references; the span covers the reference in the page,
 *   `reference` is the citation as `drift.json` writes it, and `target` is the file and line range the
 *   page names, exactly as written.
 *
 * A claim whose span no longer fits `page.markdown` is stale: the output reports one
 * `sourcemap.stale-range` diagnostic and leaves the claim out, because a location that names no text is
 * worse than none. A link node without a position gets `sourcemap.missing-position` for the same reason.
 * The target range is carried, never checked or adjusted: whether the cited code still holds is the drift
 * check's finding, and reading the target file would make the map depend on more than the model. A review's
 * evidence is the page's git history rather than text, so it has no claim; the page entry is its location.
 *
 * ## Blocks
 *
 * `blocks` lists each stable block id with the exact range it occupies, when the build carries block ids. It names
 * the same id the block's HTML element carries as `data-block`, so a consumer can go from an id to the text and the
 * other way without reading either output.
 */
export const sourcemap: Output = {
  name: "sourcemap",
  parallel: true,
  async run(site: Site, ctx: OutputContext): Promise<readonly OutputFile[]> {
    const options = { pages: site.pages };
    const pages: PageEntry[] = [];

    for (const page of site.pages) {
      if (page.kind !== "doc" || isAppPage(page.url, options)) continue;

      const sections: Section[] = page.headings.map((heading) => ({
        id: heading.id,
        level: heading.depth,
        file: heading.pos.file.replace(/\\/g, "/"),
        line: heading.pos.line,
        column: heading.pos.column,
        endLine: heading.pos.endLine,
        endColumn: heading.pos.endColumn,
        text: heading.text,
      }));

      // A record page's twin is its template with fields filled in, so its links are read at the template's body.
      const facts = await sourcemapFactsOf(site, page);
      for (const diagnostic of facts.diagnostics) ctx.report(diagnostic);
      const links = facts.links;
      const claims = facts.claims;

      pages.push({
        url: page.url,
        source: sourcePath(page),
        ...(page.record === undefined ? {} : { template: sourcePath(page, page.record.template) }),
        sections,
        links,
        claims,
        ...(page.blocks === undefined
          ? {}
          : {
            blocks: page.blocks.map((block) => ({
              id: block.id,
              file: sourcePath(page, block.pos.file),
              line: block.pos.line,
              column: block.pos.column,
              endLine: block.pos.endLine,
              endColumn: block.pos.endColumn,
            })),
          }),
      });
    }

    const json = `${JSON.stringify({ version: 0, pages }, null, 2)}\n`;
    return [{ path: FILE, contents: json }];
  },
};
