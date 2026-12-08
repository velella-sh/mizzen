/**
 * The Unified Markdown Document runtime: one parse of a page body gives the blocks every workflow reads.
 *
 * `markdownDocumentOf` turns a parsed page into a versioned `MarkdownDocument`: each top-level block's id, ordinal,
 * kind, exact span, own Markdown, and fingerprint. Rendering, Markdown twins, diffs, imports, and edits read the same
 * blocks, so a block keeps one id and one span instead of each workflow deriving its own.
 *
 * `readMarkdownDocument` is the strict reader for a serialized document: it refuses a version, key, kind, ordinal,
 * position, or fingerprint this version does not name instead of guessing, and reports every problem positioned by
 * JSON Pointer. `serializeMarkdownDocument` writes canonical JSON with one trailing line feed, so two equal documents
 * serialize the same bytes.
 *
 * This module never reads a file and never invents a span: every position comes from the parsed tree, and a block's
 * source is the slice of the body its span names.
 */
import type { Nodes } from "mdast";
import type {
  Diagnostic,
  MarkdownBlock,
  MarkdownBlockKind,
  MarkdownDocument,
  MarkdownDocumentParseResult,
  MarkdownDocumentProblem,
} from "../contracts/index.ts";
import { MARKDOWN_DOCUMENT_VERSION } from "../contracts/version.ts";
import { BLOCK_ID, blockFingerprint } from "../blocks/id.ts";
import { blockEntriesOf, type BlocksOfOptions } from "../blocks/parse.ts";
import { canonicalJson } from "../data/canonical.ts";
import { readHeadingAttrs } from "./heading-attrs.ts";
import { parseMarkdown } from "./parse.ts";

/** The kinds a document may name; every block kind the contract defines. */
const KINDS: ReadonlySet<MarkdownBlockKind> = new Set([
  "heading",
  "paragraph",
  "list",
  "table",
  "code",
  "blockquote",
  "html",
  "thematic-break",
  "directive",
  "other",
]);

/** The block kind a top-level node names. */
function kindOf(node: Nodes): MarkdownBlockKind {
  switch (node.type) {
    case "heading":
    case "paragraph":
    case "list":
    case "table":
    case "code":
    case "blockquote":
    case "html":
      return node.type;
    case "thematicBreak":
      return "thematic-break";
    case "containerDirective":
    case "leafDirective":
    case "textDirective":
    case "tabsBlock":
      return "directive";
    default:
      return "other";
  }
}

/** The literal text a node renders with: text and code, not markup or breaks. */
function textOf(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  let out = "";
  if ("children" in node) {
    for (const child of node.children) out += textOf(child);
  }
  return out;
}

/** A document and the findings of the parse that produced it. */
export interface MarkdownDocumentResult {
  readonly document: MarkdownDocument;
  readonly diagnostics: readonly Diagnostic[];
}

/** A heading's plain text: its trailing `{#id}` and `{.flag}` block is not part of what a reader sees. */
function headingTextOf(node: Nodes): string | undefined {
  if (node.type !== "heading") return undefined;
  const raw = textOf(node).trim();
  const attrs = readHeadingAttrs(raw);
  return (attrs.kind === "attrs" ? attrs.attrs.text : raw).trim();
}

/**
 * The document of a parsed page. Blocks are in document order and numbered from 1; a block's section heading is the
 * nearest heading at or before it, and a heading is its own section's heading. A declaration the parser refuses is
 * reported with its file and line, and the block still gets an automatic id, exactly as `blocksOf` does.
 */
export function markdownDocumentOf(options: BlocksOfOptions): MarkdownDocumentResult {
  const { entries, diagnostics } = blockEntriesOf(options);
  const blocks: MarkdownBlock[] = [];
  let heading: string | undefined;
  for (const [index, entry] of entries.entries()) {
    const { node, block, source } = entry;
    const kind = kindOf(node);
    const own = headingTextOf(node);
    if (own !== undefined && own !== "") heading = own;
    blocks.push({
      id: block.id,
      ordinal: index + 1,
      kind,
      pos: block.pos,
      markdown: source,
      fingerprint: block.fingerprint ?? blockFingerprint(source),
      ...(block.declared === true ? { declared: true } : {}),
      ...(block.anchor === undefined ? {} : { anchor: block.anchor }),
      ...(heading === undefined ? {} : { heading }),
      ...(node.type === "heading" ? { level: node.depth } : {}),
      ...(node.type === "code" && typeof node.lang === "string" && node.lang !== "" ? { language: node.lang } : {}),
    });
  }
  return {
    document: { version: MARKDOWN_DOCUMENT_VERSION, file: options.file, markdown: options.markdown, blocks },
    diagnostics,
  };
}

/** The document of a Markdown body, parsed at its first source line. */
export async function documentOfMarkdown(markdown: string, file: string, bodyLine = 1): Promise<MarkdownDocumentResult> {
  return markdownDocumentOf({ file, tree: await parseMarkdown(markdown, bodyLine), markdown, bodyLine });
}

/** One block as JSON, with the optional fields it has, so the serialized bytes are stable. */
function blockJson(block: MarkdownBlock): Record<string, unknown> {
  return {
    id: block.id,
    ordinal: block.ordinal,
    kind: block.kind,
    pos: {
      file: block.pos.file,
      line: block.pos.line,
      column: block.pos.column,
      endLine: block.pos.endLine,
      endColumn: block.pos.endColumn,
    },
    markdown: block.markdown,
    fingerprint: block.fingerprint,
    ...(block.declared === undefined ? {} : { declared: block.declared }),
    ...(block.anchor === undefined ? {} : { anchor: block.anchor }),
    ...(block.heading === undefined ? {} : { heading: block.heading }),
    ...(block.level === undefined ? {} : { level: block.level }),
    ...(block.language === undefined ? {} : { language: block.language }),
  };
}

/** The document as canonical JSON with one trailing line feed. */
export function serializeMarkdownDocument(document: MarkdownDocument): string {
  return `${canonicalJson({
    version: document.version,
    file: document.file,
    markdown: document.markdown,
    blocks: document.blocks.map(blockJson),
  })}\n`;
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const DOCUMENT_KEYS = ["version", "file", "markdown", "blocks"] as const;
const BLOCK_KEYS = ["id", "ordinal", "kind", "pos", "markdown", "fingerprint", "declared", "anchor", "heading", "level", "language"] as const;
const POS_KEYS = ["file", "line", "column", "endLine", "endColumn"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): MarkdownDocumentProblem {
  return { path, code, message };
}

/** True for a source position the document may carry: five whole numbers, with the end not before the start. */
function isPos(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (Object.keys(value).some((key) => !(POS_KEYS as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "") return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** True for a path relative to the site root: never absolute and never Windows-separated. */
function isRelativeFile(value: string): boolean {
  return value !== "" && !value.startsWith("/") && !value.includes("\\") && !/^[A-Za-z]:/.test(value);
}

/** Every problem in one block, positioned at `/blocks/<i>`. */
function blockProblems(value: unknown, path: string): MarkdownDocumentProblem[] {
  if (!isRecord(value)) {
    return [problem(path, "markdown-document.block", "Write every block as { id, ordinal, kind, pos, markdown, fingerprint }.")];
  }
  const problems: MarkdownDocumentProblem[] = [];
  if (Object.keys(value).some((key) => !(BLOCK_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "markdown-document.unknown-key", `A block names only ${BLOCK_KEYS.join(", ")}.`));
  }
  if (typeof value["id"] !== "string" || !BLOCK_ID.test(value["id"])) {
    problems.push(problem(`${path}/id`, "markdown-document.id", "Write id as lowercase letters, digits, and hyphens, starting with a letter or digit; at most 64 characters."));
  }
  if (typeof value["kind"] !== "string" || !KINDS.has(value["kind"] as MarkdownBlockKind)) {
    problems.push(problem(`${path}/kind`, "markdown-document.kind", `Write kind as one of ${[...KINDS].join(", ")}.`));
  }
  if (!isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "markdown-document.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1 and the end not before the start."));
  } else if (typeof value["pos"] === "object" && value["pos"] !== null && !isRelativeFile((value["pos"] as Record<string, unknown>)["file"] as string)) {
    problems.push(problem(`${path}/pos/file`, "markdown-document.pos", "Write pos.file relative to the site root, using `/`, never absolute."));
  }
  if (typeof value["markdown"] !== "string" || value["markdown"] === "") {
    problems.push(problem(`${path}/markdown`, "markdown-document.markdown", "Write the block's own Markdown; a block is at least one character."));
  }
  if (typeof value["fingerprint"] !== "string" || !/^[0-9a-f]{64}$/.test(value["fingerprint"])) {
    problems.push(problem(`${path}/fingerprint`, "markdown-document.fingerprint", "Write fingerprint as 64 lowercase hex characters."));
  }
  if (value["declared"] !== undefined && typeof value["declared"] !== "boolean") {
    problems.push(problem(`${path}/declared`, "markdown-document.block", "Write declared as true or false, or leave it out."));
  }
  for (const key of ["anchor", "heading", "language"] as const) {
    if (value[key] !== undefined && (typeof value[key] !== "string" || value[key] === "")) {
      problems.push(problem(`${path}/${key}`, "markdown-document.block", `Write ${key} as a non-empty string, or leave it out.`));
    }
  }
  if (value["level"] !== undefined && (typeof value["level"] !== "number" || !Number.isInteger(value["level"]) || value["level"] < 1 || value["level"] > 6)) {
    problems.push(problem(`${path}/level`, "markdown-document.block", "Write level as a whole number from 1 to 6, or leave it out."));
  }
  return problems;
}

/** Whether a document's blocks are numbered 1, 2, 3, and so on without a gap. */
function ordinalsContiguous(blocks: readonly unknown[]): boolean {
  return blocks.every((block, index) => isRecord(block) && block["ordinal"] === index + 1);
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly MarkdownDocumentProblem[]): MarkdownDocumentProblem[] {
  return [...problems].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0));
}

/**
 * Reads a serialized document and rejects anything this version does not name: an unknown top-level or block key, a
 * wrong version, a file that is absolute, an unknown kind, a malformed id, position, Markdown, or fingerprint, an
 * ordinal that is not the block's place in the list, a duplicate id, or a field of the wrong type. Every problem is
 * reported before deciding, and any problem stops the document, because a document over a guessed shape is not the one
 * a consumer reads.
 */
export function readMarkdownDocument(value: unknown): MarkdownDocumentParseResult {
  if (!isRecord(value)) return { problems: [problem("", "markdown-document.type", "Supply the document as a JSON object.")] };

  const problems: MarkdownDocumentProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(DOCUMENT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "markdown-document.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== MARKDOWN_DOCUMENT_VERSION) {
    problems.push(problem("/version", "markdown-document.version", `Set version to ${MARKDOWN_DOCUMENT_VERSION}; this release reads no other version.`));
  }
  if (typeof value["file"] !== "string" || !isRelativeFile(value["file"])) {
    problems.push(problem("/file", "markdown-document.file", "Write file relative to the site root, using `/`, never absolute."));
  }
  if (typeof value["markdown"] !== "string") {
    problems.push(problem("/markdown", "markdown-document.type", "Write the body as a string; an empty body is `\"\"`."));
  }

  const blocks = value["blocks"];
  if (!Array.isArray(blocks)) {
    problems.push(problem("/blocks", "markdown-document.type", "Write blocks as a list, empty when the body has none."));
  } else {
    blocks.forEach((block, index) => problems.push(...blockProblems(block, `/blocks/${index}`)));
    if (problems.length === 0) {
      const ids = blocks.map((block) => (block as { id: string }).id);
      if (new Set(ids).size !== ids.length) {
        problems.push(problem("/blocks", "markdown-document.duplicate-id", "Name each block id once; an id appears twice."));
      }
      if (!ordinalsContiguous(blocks)) {
        problems.push(problem("/blocks", "markdown-document.ordinal", "Number blocks 1, 2, 3, and so on in document order, without a gap."));
      }
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { document: value as unknown as MarkdownDocument, problems: [] };
}
