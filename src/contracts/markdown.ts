/**
 * The Unified Markdown Document contract: one versioned model of a page body, its blocks, and their exact source
 * spans, so rendering, Markdown twins, diffs, imports, and edits all read the same block identity.
 *
 * A document carries the body exactly as it was parsed and every top-level block in document order. Each block names
 * the id the site gives it (`{#id}`, a marker comment, or an automatic `b-<10 hex>`), the source span it occupies, and
 * its own Markdown, so a consumer never has to re-parse a twin or guess where a block begins. Block identity is the
 * pair `id` and `fingerprint`: the id is the site-wide name and the fingerprint is a hash of the block's normalized
 * source, so a recorded id can be matched after the page moves.
 *
 * The runtime lives in `../markdown/document.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `MARKDOWN_DOCUMENT_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The kind of a Markdown block, from the top-level node it came from. */
export type MarkdownBlockKind =
  | "heading"
  | "paragraph"
  | "list"
  | "table"
  | "code"
  | "blockquote"
  | "html"
  | "thematic-break"
  | "directive"
  | "other";

/** One block of a Markdown document, in document order. */
export interface MarkdownBlock {
  /** The site-wide block id: `[a-z0-9][a-z0-9-]{0,63}`, declared or automatic. */
  readonly id: string;
  /** The block's 1-based ordinal in the document; blocks are numbered 1, 2, 3, and so on without a gap. */
  readonly ordinal: number;
  /** What the block is. */
  readonly kind: MarkdownBlockKind;
  /** The block's exact source span in the page's file. */
  readonly pos: SourcePos;
  /** The block's own Markdown, exactly as written in the source. */
  readonly markdown: string;
  /** SHA-256 of the block's normalized source, so a recorded id can be matched after a move. */
  readonly fingerprint: string;
  /** True when the source declares the id, so matching never replaces it. */
  readonly declared?: boolean;
  /** The heading's rendered anchor, for a heading block. */
  readonly anchor?: string;
  /** The plain text of the heading that opens the block's section; a heading is its own section's heading. */
  readonly heading?: string;
  /** The heading level, 1 to 6, for a heading block. */
  readonly level?: 1 | 2 | 3 | 4 | 5 | 6;
  /** The fence language, for a fenced code block. */
  readonly language?: string;
}

/** One page body and its blocks, from one parse. */
export interface MarkdownDocument {
  /** The format version; only 1 exists. */
  readonly version: 1;
  /** The page's source path, relative to the repository root, using `/` on every platform. */
  readonly file: string;
  /** The body exactly as it was parsed, with front matter removed. */
  readonly markdown: string;
  /** The top-level blocks in document order. */
  readonly blocks: readonly MarkdownBlock[];
}

/** One reason a serialized document is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface MarkdownDocumentProblem {
  /** JSON Pointer to the offending value, such as `/blocks/2/kind`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `markdown-document.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized document: the document only when every value passed. */
export interface MarkdownDocumentParseResult {
  readonly document?: MarkdownDocument;
  readonly problems: readonly MarkdownDocumentProblem[];
}
