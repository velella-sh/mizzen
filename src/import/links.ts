/**
 * Rewrites links to imported pages so they name the page's destination instead of its source: `[x](../intro.mdx)`
 * becomes `[x](/guide/intro.md)`, keeping `?query#anchor`. The engine turns a `.md` link into its pretty URL at build
 * time, so a rewritten link needs no config here. External links and links to anything that is not a page are left
 * alone; a page link the mapping cannot resolve is reported at its source file and line and left as written.
 *
 * Every page is parsed once. The tree answers both questions the rewrite asks — where a page's links point, and which
 * heading anchors a target page publishes — so a page that is the target of an anchor link is not parsed a second time.
 * The pipeline can hand in trees it already parsed (see {@link rewriteLinksOf}) so one tree serves the rewrite and the
 * block reader too.
 */
import type { Nodes, Root } from "mdast";
import { posix } from "node:path";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Diagnostic } from "../contracts/index.ts";
import { parseFrontMatter } from "../content/frontmatter.ts";
import { MDX } from "../content/discover.ts";
import { lowerMdx } from "../markdown/mdx.ts";
import { plugin as slugPlugin } from "../markdown/plugins/slug.ts";
import type { ImportedPage } from "./contract.ts";
import type { ImportMapping } from "./mapping.ts";

/** A link to a page's source file, which the engine turns into a URL at build time. */
const PAGE_LINK = /\.(?:md|mdx|markdown)$/i;

/** A scheme (`https:`, `mailto:`) or protocol-relative (`//`) URL, which leaves the site. */
const EXTERNAL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/** One page's internal page links: how many its text writes and how many now name a destination. */
export interface PageLinkCount {
  readonly source: string;
  readonly links: number;
  readonly rewritten: number;
}

/** What {@link rewriteLinks} found. */
export interface LinkRewriteResult {
  readonly pages: readonly ImportedPage[];
  readonly diagnostics: readonly Diagnostic[];
  /** One entry per page, in the order the pages were given. */
  readonly counts: readonly PageLinkCount[];
}

/**
 * One page ready for rewriting: its body, the front matter before it, the parsed tree, and the source line the tree's
 * line 1 names. A tree parsed from the body alone starts at line 1 of the body, so `lineBase` is the body's first source
 * line; a tree already offset to the source file starts at line 1 of the file, so `lineBase` is `1`.
 */
export interface ParsedLinkPage {
  readonly body: string;
  readonly prefix: string;
  readonly tree: Root | undefined;
  readonly lineBase: number;
}

/** A link, an image, or a reference definition, the places a URL is written. */
type PageLink = Extract<Nodes, { type: "link" } | { type: "image" } | { type: "definition" }>;

/** One URL's replacement, by offset in the page body. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Splits `page.md?x=1#top` into its path and the tail to keep verbatim. */
function splitTail(url: string): { readonly path: string; readonly tail: string } {
  const at = url.search(/[?#]/);
  return at === -1 ? { path: url, tail: "" } : { path: url.slice(0, at), tail: url.slice(at) };
}

/** Options of {@link rewriteLinks}: the source base, and the folder a site-root link resolves from. */
export interface LinkRewriteOptions {
  /** The source site's base path, so a link written with it still names a page. */
  readonly base?: string;
  /** The source path of the content root, with a trailing `/`, so `/guide` names `docs/guide` when `srcDir` is `docs`. */
  readonly contentRoot?: string;
}

/** The source path a link names: from the content root, or from the page's own folder. */
function sourceOf(page: string, path: string, contentRoot: string): string {
  return path.startsWith("/") ? `${contentRoot}${path.slice(1)}` : posix.normalize(posix.join(posix.dirname(page), path));
}

/** Visits every node in the tree. */
function eachNode(node: Nodes, visit: (node: Nodes) => void): void {
  visit(node);
  if ("children" in node) for (const child of node.children) eachNode(child, visit);
}

/**
 * Where a link's URL starts in its own source text. The URL is found after the `](` or `]:` that opens it, so a label
 * repeating the URL still rewrites the destination. A URL whose written form differs from its parsed form is left as
 * written.
 */
function urlOffset(body: string, node: PageLink): number | undefined {
  const from = node.position?.start.offset;
  const to = node.position?.end.offset;
  if (from === undefined || to === undefined) return undefined;
  const slice = body.slice(from, to);
  const marker = node.type === "definition" ? "]:" : "](";
  const at = slice.indexOf(marker);
  if (at === -1) return undefined;
  let offset = at + marker.length;
  while (slice[offset] === " " || slice[offset] === "\t") offset++;
  if (slice[offset] === "<") offset++; // an angle-bracketed URL keeps its brackets
  return slice.startsWith(node.url, offset) ? from + offset : undefined;
}

/** The heading anchors a parsed tree publishes, using the same slug rules as the build; the tree already carries them. */
function headingIdsOf(tree: Root | undefined): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const node of tree?.children ?? []) {
    if (node.type !== "heading") continue;
    const id = (node.data as { readonly id?: string } | undefined)?.id;
    if (id !== undefined) ids.add(id);
  }
  return ids;
}

/** The fragment of a kept tail (`?x=1#top`), decoded, or `undefined` when there is none. */
function fragmentOf(tail: string): string | undefined {
  const at = tail.indexOf("#");
  if (at === -1) return undefined;
  const raw = tail.slice(at + 1);
  if (raw === "") return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** A finding at one node's start, in the page's own lines. */
function linkFinding(id: string, message: string, page: ImportedPage, lineBase: number, node: PageLink): Diagnostic {
  const start = node.position?.start;
  const line = start === undefined ? 0 : lineBase + start.line - 1;
  const origin = page.sourceRanges?.find((range) => range.firstLine <= line && line <= range.lastLine);
  return {
    id,
    severity: "warning",
    message,
    ...(start === undefined
      ? {}
      : {
          pos: origin?.pos ?? {
            file: page.source,
            line,
            column: start.column,
            endLine: line,
            endColumn: start.column,
          },
        }),
  };
}

/** The tree a page's rewrite reads, with positions in the page body from line 1: `.md` from the full Markdown stack with slugs, `.mdx` from the lowering. A caller offsets a finding by the body's first source line. */
function parseLinkTree(page: ImportedPage, body: string): Root | undefined {
  if (MDX.test(page.destination)) return lowerMdx(body, page.source, 1).tree;
  const processor = unified().use(remarkParse).use(slugPlugin);
  return processor.runSync(processor.parse(body)) as Root;
}

/**
 * Rewrites every page link in every page, and reports each one the mapping cannot resolve. A link to an imported
 * asset whose copy has a new name is rewritten to that name; a page link whose fragment names no heading on its target
 * is reported and still rewritten. External links and links to anything that is not a page or renamed asset are left
 * alone.
 */
export function rewriteLinks(
  pages: readonly ImportedPage[],
  mappings: readonly ImportMapping[],
  options: LinkRewriteOptions = {},
): LinkRewriteResult {
  const views = new Map<string, ParsedLinkPage>();
  for (const page of pages) {
    const { body, bodyLine } = parseFrontMatter(page.contents, page.source);
    const prefix = page.contents.slice(0, page.contents.length - body.length);
    views.set(page.source, { body, prefix, tree: parseLinkTree(page, body), lineBase: bodyLine });
  }
  return rewritePages(pages, mappings, options, views);
}

/**
 * Rewrites links using pages the caller already parsed. `views` must hold one entry per page, keyed by source; a tree
 * offset to the source file uses `lineBase` 1. The pipeline calls this so one parse of each page serves both the link
 * rewrite and the block reader.
 */
export function rewriteLinksOf(
  pages: readonly ImportedPage[],
  mappings: readonly ImportMapping[],
  views: ReadonlyMap<string, ParsedLinkPage>,
  options: LinkRewriteOptions = {},
): LinkRewriteResult {
  return rewritePages(pages, mappings, options, views);
}

/** The shared rewrite over one prepared view per page. */
function rewritePages(
  pages: readonly ImportedPage[],
  mappings: readonly ImportMapping[],
  options: LinkRewriteOptions,
  views: ReadonlyMap<string, ParsedLinkPage>,
): LinkRewriteResult {
  const base = options.base ?? "";
  const contentRoot = options.contentRoot ?? "";
  const destinations = new Map<string, string>();
  const assets = new Map<string, ImportMapping>();
  for (const mapping of mappings) {
    if (mapping.url === undefined) continue;
    if (mapping.kind === "content") destinations.set(mapping.source, mapping.url);
    else if (mapping.kind === "asset" && mapping.destination !== undefined && mapping.destination !== mapping.source) {
      assets.set(mapping.source, mapping);
    }
  }
  const pageBySource = new Map(pages.map((page) => [page.source, page]));
  const anchors = new Map<string, ReadonlySet<string>>();
  const anchorsOf = (page: ImportedPage): ReadonlySet<string> => {
    let ids = anchors.get(page.source);
    if (ids === undefined) {
      ids = headingIdsOf(views.get(page.source)?.tree);
      anchors.set(page.source, ids);
    }
    return ids;
  };
  const diagnostics: Diagnostic[] = [];
  const rewritten: ImportedPage[] = [];
  const counts: PageLinkCount[] = [];
  for (const page of pages) {
    const view = views.get(page.source);
    const body = view?.body ?? page.contents;
    const prefix = view?.prefix ?? "";
    const lineBase = view?.lineBase ?? 1;
    const tree = view?.tree;
    const edits: Edit[] = [];
    let links = 0;
    let resolved = 0;
    if (tree !== undefined) eachNode(tree, (node) => {
      if (node.type !== "link" && node.type !== "image" && node.type !== "definition") return;
      if (EXTERNAL.test(node.url)) return;
      const { path, tail } = splitTail(node.url);
      if (path === "") return;
      const absolute = path.startsWith("/");
      const written = base !== "" && (path === base || path.startsWith(`${base}/`)) ? path.slice(base.length) : path;
      const asset = assets.get(sourceOf(page.source, written, contentRoot));
      if (asset !== undefined) {
        const start = urlOffset(body, node);
        if (start !== undefined && asset.url !== undefined) {
          edits.push({ start, end: start + node.url.length, text: `${asset.url}${tail}` });
        }
        return;
      }
      const pageLink = PAGE_LINK.test(written) || (/\.ipynb$/i.test(page.source) && /\.ipynb$/i.test(written));
      const candidates = pageLink
        ? [written]
        : absolute
          ? written.endsWith("/")
            ? [`${written}index.md`]
            : [`${written}.md`, `${written}/index.md`]
          : [];
      if (candidates.length === 0) return;
      if (pageLink) links++;
      let destination: string | undefined;
      let target: string | undefined;
      for (const candidate of candidates) {
        const source = sourceOf(page.source, candidate, contentRoot);
        destination = destinations.get(source);
        if (destination !== undefined) {
          target = source;
          break;
        }
      }
      if (destination === undefined) {
        if (!pageLink) return; // an extensionless URL that names no page may be a real non-page URL
        diagnostics.push(linkFinding("import.unresolved-link", `\`${node.url}\` names no imported page; the link is left as written.`, page, lineBase, node));
        return;
      }
      const fragment = fragmentOf(tail);
      const destinationPage = target === undefined ? undefined : pageBySource.get(target);
      if (fragment !== undefined && destinationPage !== undefined && !anchorsOf(destinationPage).has(fragment)) {
        diagnostics.push(
          linkFinding(
            "import.unresolved-anchor",
            `\`#${fragment}\` names no heading in \`${destinationPage.source}\`; the link is rewritten without a matching anchor.`,
            page,
            lineBase,
            node,
          ),
        );
      }
      const start = urlOffset(body, node);
      if (start !== undefined) {
        edits.push({ start, end: start + node.url.length, text: `${destination}${tail}` });
        resolved++;
      }
    });
    let text = body;
    for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
    }
    counts.push({ source: page.source, links, rewritten: resolved });
    rewritten.push({ ...page, contents: prefix + text });
  }
  return { pages: rewritten, diagnostics, counts };
}
