/**
 * The reference half of the dependency graph (`0213-large-site-incremental`): what an image URL in a page or a snippet
 * names, and where it sits, so a page has an edge to each asset and include it references. A URL that names no file in
 * the source folder — external, malformed, or escaping it — names no node, so the graph never guesses a dependency.
 *
 * This module lives beside `dependency-graph.ts` and holds the whole static analysis of one Markdown body, so the graph's
 * builder stays a readable traversal and the analysis can be sliced and replayed without the rest of the graph.
 */
import { posix } from "node:path";
import type { Definition, Nodes, Root } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";

/** A path as the source folder spells it: `/`-separated, with no leading `./`. */
export function normalize(path: string): string {
  return path.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
}

/**
 * A path with every `%`-escape decoded against the `/`-separated segment it sits in, so an encoded separator can never
 * become one. `undefined` when an escape is malformed or decodes to a separator or a NUL: such a reference names no file,
 * and guessing one would put a misleading node in the graph. A segment with no `%` is left exactly as written, so a
 * reference that was never encoded is unaffected.
 *
 * A caller must re-check confinement on the result, since a decoded segment can spell `..` that the written form spelled
 * as `%2e%2e`.
 */
export function decodeSegments(value: string): string | undefined {
  if (!value.includes("%")) return value;
  const segments = value.split("/");
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    if (!segment.includes("%")) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    if (decoded === "" || decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")) return undefined;
    segments[index] = decoded;
  }
  return segments.join("/");
}

/** A source-relative path named by a site-local URL such as `/media/logo.svg`, with `base` removed. */
function localPath(url: string, base: string): string | undefined {
  const clean = url.split(/[?#]/, 1)[0] ?? "";
  if (!clean.startsWith("/")) return undefined;
  if (base !== "" && clean !== base && !clean.startsWith(`${base}/`)) return undefined;
  const withoutBase = base !== "" ? clean.slice(base.length) : clean;
  const encoded = withoutBase.replace(/^\/+/, "");
  if (encoded === "") return undefined;
  const path = decodeSegments(encoded);
  if (path === undefined) return undefined;
  if (path.split("/").some((segment) => segment === "..")) return undefined;
  return path;
}

/** A scheme (`https:`, `mailto:`) or protocol-relative URL, which names no file in the source folder. */
const EXTERNAL = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/**
 * The source-relative path an image URL names from `from`: a root URL goes through {@link localPath}, a relative one
 * resolves from the file that holds it. `undefined` for an external URL, one with a malformed escape, or one that leaves
 * the source folder. Escapes are decoded before the path is resolved, so the edge names the file the built URL reaches,
 * and the parent-segment check runs on the decoded path.
 */
export function referencePath(url: string, base: string, from: string): string | undefined {
  if (url === "" || url.startsWith("#") || EXTERNAL.test(url)) return undefined;
  const clean = url.split(/[?#]/, 1)[0] ?? "";
  if (clean === "") return undefined;
  if (clean.startsWith("/")) return localPath(clean, base);
  const path = decodeSegments(clean);
  if (path === undefined || EXTERNAL.test(path)) return undefined;
  const resolved = posix.normalize(posix.join(posix.dirname(normalize(from)), path));
  if (resolved === "" || resolved === "." || resolved === ".." || resolved.startsWith("../")) return undefined;
  return resolved;
}

/** An image reference found in a Markdown body: its URL and where it starts. */
export interface AssetReference {
  readonly url: string;
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
}

/** True when a Markdown body is worth parsing for image references. */
const MAY_HAVE_IMAGE = /!\[/;

function walkMdast(node: Nodes, visit: (node: Nodes) => void): void {
  visit(node);
  if ("children" in node) for (const child of node.children) walkMdast(child, visit);
}

/**
 * Every image reference in one Markdown body, with the line and column where it starts (1-based within `body`).
 * Reference-style images resolve through their definitions, and unused definitions are ignored.
 */
export function assetReferencesOf(body: string): AssetReference[] {
  if (!MAY_HAVE_IMAGE.test(body)) return [];
  const tree = unified().use(remarkParse).parse(body) as Root;
  const definitions = new Map<string, Definition>();
  walkMdast(tree, (node) => {
    if (node.type === "definition") definitions.set(node.identifier, node);
  });

  const found: AssetReference[] = [];
  const add = (url: string, at: Nodes["position"]): void => {
    if (url === "" || url.startsWith("#") || EXTERNAL.test(url)) return;
    const start = at?.start;
    const end = at?.end;
    if (start === undefined || end === undefined) return;
    found.push({ url, line: start.line, column: start.column, endLine: end.line, endColumn: end.column });
  };
  walkMdast(tree, (node) => {
    if (node.type === "image") add(node.url, node.position);
    else if (node.type === "imageReference") {
      const definition = definitions.get(node.identifier);
      if (definition !== undefined) add(definition.url, node.position);
    }
  });
  return found;
}
