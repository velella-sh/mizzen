/**
 * One parse per imported page. The shared pipeline needs a page's body for three jobs — rewriting its links, reading
 * its heading anchors, and reporting the block declarations the Markdown model refuses — and each used to parse the
 * page on its own, so a plain `.md` page was parsed up to three times and its front matter up to four. Here the front
 * matter is split once and one tree is built, then handed to every reader of that page.
 *
 * A `.md` page uses the full Markdown stack, so the same tree carries its heading anchors (the slug plugin runs there)
 * and its block entries; a `.mdx` page uses the MDX lowering, which runs the slug plugin too. The parse count is
 * returned beside the map, so `mizzen import --efficiency` can show that a plain site costs one parse per page.
 */
import type { Root } from "mdast";
import { MDX } from "../content/discover.ts";
import { parseFrontMatter } from "../content/frontmatter.ts";
import { lowerMdx } from "../markdown/mdx.ts";
import { parseMarkdown } from "../markdown/parse.ts";
import type { ImportedPage } from "./contract.ts";

/** One page, split and parsed once: the body, its first line, the tree, and the text before the body. */
export interface ParsedImportPage {
  readonly source: string;
  readonly body: string;
  /** The 1-based source line where `body` starts, from the front matter. */
  readonly bodyLine: number;
  /** Everything in the page's contents before its body, so a rewrite can put the front matter back unchanged. */
  readonly prefix: string;
  /** The tree with positions in the full source file; `undefined` when an MDX page could not be lowered. */
  readonly tree: Root | undefined;
  /** `md` when the full Markdown stack parsed it, `mdx` when the MDX lowering did. */
  readonly kind: "md" | "mdx";
}

/** Every parsed page, keyed by its source path, and the work the parse cost. */
export interface ParsedImportPages {
  readonly pages: ReadonlyMap<string, ParsedImportPage>;
  /** Markdown parses performed here: one per page. */
  readonly parses: number;
  /** Front-matter splits performed: exactly one per page. */
  readonly frontMatterParses: number;
}

/**
 * Splits and parses every page once. A `.md` page is parsed with the full Markdown stack; an `.mdx` page is lowered,
 * which yields no tree when it carries a component the subset refuses, so a rewrite leaves that page as written.
 */
export async function parseImportPages(pages: readonly ImportedPage[]): Promise<ParsedImportPages> {
  const parsed = new Map<string, ParsedImportPage>();
  let parses = 0;
  let frontMatterParses = 0;
  for (const page of pages) {
    const front = parseFrontMatter(page.contents, page.source);
    frontMatterParses += 1;
    const prefix = page.contents.slice(0, page.contents.length - front.body.length);
    let tree: Root | undefined;
    let kind: "md" | "mdx";
    if (MDX.test(page.destination)) {
      kind = "mdx";
      tree = lowerMdx(front.body, page.source, front.bodyLine).tree;
    } else {
      kind = "md";
      tree = await parseMarkdown(front.body, front.bodyLine);
    }
    parses += 1;
    parsed.set(page.source, { source: page.source, body: front.body, bodyLine: front.bodyLine, prefix, tree, kind });
  }
  return { pages: parsed, parses, frontMatterParses };
}
