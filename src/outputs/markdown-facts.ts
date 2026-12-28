import type { Nodes, Root } from "mdast";
import type { Page, Site } from "../contracts/content.ts";
import type { Diagnostic } from "../contracts/diagnostic.ts";
import type { SourcePos } from "../contracts/source.ts";
import { codeRefsIn, type CodeRef } from "../drift/code-refs.ts";
import { parseMarkdown, parseMarkdownLinks } from "../markdown/parse.ts";
import { examplesIn } from "../markdown/plugins/example-fence.ts";
import { spanFromPosition, spanProblem } from "../source/spans.ts";

/** One link of a page: the target as written in the source, and the span it occupies. */
export interface LinkEntry {
  /** The link target as written in the source. */
  readonly href: string;
  /** 1-based line in the source file, front matter included. */
  readonly line: number;
  /** 1-based column where the link starts. */
  readonly column: number;
  /** 1-based line where the link ends (the same as `line` for a one-line link). */
  readonly endLine: number;
  /** Column of the link's last character (inclusive). */
  readonly endColumn: number;
}

/** The file and line range a drift claim cites, exactly as the page writes it. */
export interface TargetEntry {
  /** The cited file, relative to the repository root, with forward slashes. */
  readonly file: string;
  /** The first cited line. */
  readonly line: number;
  /** The last cited line of a range; absent when the page names one line. */
  readonly endLine?: number;
  /** The cited column; absent when the page names only lines. */
  readonly column?: number;
}

/** One piece of evidence a trust or drift signal rests on, with its span in the page's source. */
export interface ClaimEntry {
  /** `trust` for a runnable example, `drift` for a code reference. */
  readonly kind: "trust" | "drift";
  /** 1-based line where the claim starts. */
  readonly line: number;
  /** 1-based column where the claim starts. */
  readonly column: number;
  /** 1-based line where the claim ends. */
  readonly endLine: number;
  /** Column of the claim's last character (inclusive). */
  readonly endColumn: number;
  /** Trust only: the example's id, as `examples.json` and the theme know it. */
  readonly example?: string;
  /** Drift only: the citation as `drift.json` writes it, such as `src/app.ts:12`. */
  readonly reference?: string;
  /** Drift only: the file and range the page points at. */
  readonly target?: TargetEntry;
}

/** Where an output reports a finding, which is the engine's `ctx.report`. */
export type Report = (diagnostic: Diagnostic) => void;

/** The compact source-map facts of one page, with its diagnostics in report order. */
export interface SourcemapFacts {
  readonly links: readonly LinkEntry[];
  readonly claims: readonly ClaimEntry[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Facts cached for one page for the lifetime of its site model. */
interface PageFacts {
  sourcemap?: SourcemapFacts;
  relatedLinks?: readonly string[];
}

/** Per-build facts, keyed by the site's pages array so a new build never reads a stale entry. */
const factsBySite = new WeakMap<readonly Page[], Map<Page, PageFacts>>();

function factsEntryOf(site: Site, page: Page): PageFacts {
  let entries = factsBySite.get(site.pages);
  if (entries === undefined) {
    entries = new Map<Page, PageFacts>();
    factsBySite.set(site.pages, entries);
  }
  let entry = entries.get(page);
  if (entry === undefined) {
    entry = {};
    entries.set(page, entry);
  }
  return entry;
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Walks the mdast tree in document (pre-order) order. */
function visit(node: Nodes, visitFn: (n: Nodes) => void): void {
  visitFn(node);
  if ("children" in node) {
    for (const child of node.children) visit(child, visitFn);
  }
}

/**
 * Every Markdown link in the page body, in document order, with its span in the source file. A link node
 * without a position is reported and left out: a line the parser never recorded is worse than no entry.
 */
export function linksOf(tree: Root, source: SourcePos, report: Report = () => {}): LinkEntry[] {
  const links: LinkEntry[] = [];
  visit(tree, (node) => {
    if (node.type !== "link" || node.url === "") return;
    if (node.position === undefined) {
      report({
        id: "sourcemap.missing-position",
        severity: "warning",
        message: `The link to "${node.url}" has no source position, so it is left out of the source map.`,
        pos: source,
        help: "Rebuild the page from its current source.",
      });
      return;
    }
    const span = spanFromPosition(source.file, node.position);
    links.push({
      href: node.url,
      line: span.line,
      column: span.column,
      endLine: span.endLine,
      endColumn: span.endColumn,
    });
  });
  return links;
}

/** The citation as `drift.json` writes it: `path:line`, `path:line-endLine`, or `path:line:column`. */
// shortcut: a copy of drift-report's referenceOf, kept here because that unit does not export it.
function referenceOf(ref: CodeRef): string {
  const lines = ref.endLine === undefined || ref.endLine === ref.line ? `${ref.line}` : `${ref.line}-${ref.endLine}`;
  return `${ref.path}:${lines}${ref.column === undefined ? "" : `:${ref.column}`}`;
}

/** The range a claim starts and ends at, from any span-shaped value. */
function numbersOf(span: {
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
}): Pick<ClaimEntry, "line" | "column" | "endLine" | "endColumn"> {
  return { line: span.line, column: span.column, endLine: span.endLine, endColumn: span.endColumn };
}

/** Claims by position, then kind, then example id or citation, so two runs agree on the order. */
function compareClaims(a: ClaimEntry, b: ClaimEntry): number {
  return (
    a.line - b.line ||
    a.column - b.column ||
    a.endLine - b.endLine ||
    a.endColumn - b.endColumn ||
    byCodePoint(a.kind, b.kind) ||
    byCodePoint(a.example ?? a.reference ?? "", b.example ?? b.reference ?? "")
  );
}

/**
 * The page's trust and drift evidence claims in `tree`, its body parsed at `page.source.line`, in document
 * order. Trust claims are its runnable examples, and drift claims are its `path:line` code references. One
 * whose span no longer fits the page body gets a `sourcemap.stale-range` diagnostic and is left out, so the
 * map never carries a location that names no text. The cited target range is not checked here: whether the
 * code still holds is the drift check's finding, and reading the target file would make the map depend on
 * more than the model.
 */
export function claimsOf(page: Page, tree: Root, report: Report = () => {}): readonly ClaimEntry[] {
  const candidates: ClaimEntry[] = [];
  for (const example of examplesIn(tree)) {
    candidates.push({ kind: "trust", example: example.id, ...numbersOf(example.pos) });
  }
  for (const ref of codeRefsIn(tree, page.source.file)) {
    candidates.push({
      kind: "drift",
      reference: referenceOf(ref),
      target: {
        file: ref.path,
        line: ref.line,
        ...(ref.endLine === undefined ? {} : { endLine: ref.endLine }),
        ...(ref.column === undefined ? {} : { column: ref.column }),
      },
      ...numbersOf(ref.pos),
    });
  }

  const claims: ClaimEntry[] = [];
  for (const claim of candidates) {
    const span = { file: page.source.file, ...numbersOf(claim) };
    const problem = spanProblem(page.markdown, span, page.source.line);
    if (problem === undefined) {
      claims.push(claim);
      continue;
    }
    report({
      id: "sourcemap.stale-range",
      severity: "warning",
      message: `The ${claim.kind} claim at line ${claim.line}, column ${claim.column} is stale: ${problem}, so the source map leaves it out.`,
      help: "Rebuild the page from its current source, or update the claim to match it.",
    });
  }
  return claims.sort(compareClaims);
}

/** Every link target in the Markdown body, in document order: inline links and the definitions references read. */
function markdownLinks(tree: Root): string[] {
  const definitions = new Map<string, string>();
  const direct: string[] = [];
  const references: string[] = [];
  visit(tree, (node) => {
    if (node.type === "definition") definitions.set(node.identifier, node.url);
    else if (node.type === "link") direct.push(node.url);
    else if (node.type === "linkReference") references.push(node.identifier);
  });
  for (const identifier of references) {
    const target = definitions.get(identifier);
    if (target !== undefined) direct.push(target);
  }
  return direct;
}

/** The page's Markdown, the form that carries link positions. Other content is HTML and has no Markdown links. */
function isMarkdown(page: Page): boolean {
  return /\.(?:md|markdown)$/i.test(page.source.file);
}

/** A page's source file, relative to the repository root, with forward slashes on every platform. */
function sourcePath(file: string): string {
  return file.replace(/\\/g, "/");
}

/**
 * True when the full parser's links should match the plain parser's link set for this page. Math blocks remove
 * links, directive labels/parse can rewrite them, GFM footnotes can turn definitions into footnotes, and GFM
 * autolink literals can reshape adjacent text; anything else only adds external autolinks or keeps links intact.
 */
function sharedLinksSafe(markdown: string): boolean {
  if (markdown.includes("::")) return false;
  if (/:[\p{L}\p{N}\p{M}\p{S}_-]+[\[{]/u.test(markdown)) return false;
  if (/(?:^|\n)[^\S\n]*\$\$[^\S\n]*(?=\n|$)/.test(markdown)) return false;
  if (markdown.includes("[^")) return false;
  if (/:\/\/|www\.|@/i.test(markdown)) return false;
  // GFM task lists and tables can consume or split link syntax differently from the plain parser.
  if (/(?:^|\n)[^\S\n]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:[ \t]|$)/.test(markdown)) return false;
  if (markdown.includes("|") && hasTableDelimiter(markdown)) return false;
  return true;
}

/** True when a line is a GFM table delimiter row; its cells are only dashes and optional colons. */
function hasTableDelimiter(markdown: string): boolean {
  for (const line of markdown.split("\n")) {
    if (!line.includes("|")) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
    if (cells.length > 0 && cells.every((cell) => /^[ \t]*:?-{3,}:?[ \t]*$/.test(cell))) return true;
  }
  return false;
}

/** True when a page can contribute a source-map link or claim and so needs a full parse. */
function mayContributeSourcemap(markdown: string): boolean {
  return (
    markdown.includes("[") ||
    markdown.includes("<") ||
    markdown.includes("://") ||
    /www\./i.test(markdown) ||
    markdown.includes("@") ||
    markdown.includes("```") ||
    markdown.includes("~~~") ||
    /:\d|#L\d|&/.test(markdown)
  );
}

function isRecord(page: Page): boolean {
  return page.record !== undefined;
}

/**
 * The source-map facts of one page, parsed at most once per site model. The full parse also supplies the
 * related-pages links when its link set is provably the same as the plain parser's, so the shared cache
 * keeps compact facts and never retains a parse tree.
 */
export async function sourcemapFactsOf(site: Site, page: Page): Promise<SourcemapFacts> {
  const entry = factsEntryOf(site, page);
  if (entry.sourcemap !== undefined) return entry.sourcemap;

  if ((!isMarkdown(page) && !isRecord(page)) || !mayContributeSourcemap(page.markdown)) {
    const facts: SourcemapFacts = { links: [], claims: [], diagnostics: [] };
    entry.sourcemap = facts;
    return facts;
  }

  // A record page's twin comes from its template, so positions name the template body line, not the data record.
  const record = page.record;
  const source = record === undefined
    ? page.source
    : { ...page.source, file: record.template, line: record.templateLine };
  const tree = await parseMarkdown(page.markdown, source.line);
  const diagnostics: Diagnostic[] = [];
  const report: Report = (diagnostic) => diagnostics.push(diagnostic);
  const links = linksOf(tree, { ...source, file: sourcePath(source.file) }, report);
  const claims = claimsOf({ ...page, source }, tree, report);
  const facts: SourcemapFacts = { links, claims, diagnostics };
  entry.sourcemap = facts;
  if (sharedLinksSafe(page.markdown)) entry.relatedLinks = markdownLinks(tree);
  return facts;
}

/**
 * Every raw link target of a Markdown page for the related-pages profile. The page's full parse is shared
 * with the source map when the full parser's links are provably the same; otherwise the plain link parser
 * keeps the output exact.
 */
export async function relatedLinksOf(site: Site, page: Page): Promise<readonly string[]> {
  if (!markdownHasLinks(page.markdown)) return [];
  const entry = factsEntryOf(site, page);
  if (entry.relatedLinks !== undefined) return entry.relatedLinks;

  if (site.config.outputs.sourcemap !== false && sharedLinksSafe(page.markdown)) {
    await sourcemapFactsOf(site, page);
    if (entry.relatedLinks !== undefined) return entry.relatedLinks;
  }

  const links = markdownLinks(parseMarkdownLinks(page.markdown, page.source.line));
  entry.relatedLinks = links;
  return links;
}

/** True when the plain link parser can find a link or definition at all: both need `[` or `<`. */
export function markdownHasLinks(markdown: string): boolean {
  return markdown.includes("[") || markdown.includes("<");
}
