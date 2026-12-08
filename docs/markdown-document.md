# Unified Markdown document

Status: version 1, specified for 0.2.11 (`0211-markdown-unification`, #2119, #2133, #2134, #2135). This note fixes the
public contract. The runtime lives in `src/markdown/document.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `MARKDOWN_DOCUMENT_VERSION`, and the JSON schema ships as
`schema/markdown-document.schema.json`.

A page body is parsed once into a `MarkdownDocument`: the body, and every top-level block with the id the site gives
it, the exact source span it occupies, its own Markdown, and a fingerprint of its normalized source. Rendering, the
Markdown twin, diffs, imports, and edits read those blocks instead of each deriving its own. A block keeps one id and
one span across those workflows, so an edit, a move, or a twin never silently renames it.

## Version boundary

- `MARKDOWN_DOCUMENT_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level or block field version 1 does not name is refused with
  `markdown-document.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a block means, to the order of the blocks, or to an existing field
  bumps the version.
- The reader is `readMarkdownDocument(value)`. It returns either the document or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `file` | yes | The page's source path, relative to the repository root, using `/`; never absolute. |
| `markdown` | yes | The body exactly as parsed, with front matter removed (an empty body is `""`). |
| `blocks` | yes | The top-level blocks in document order, numbered 1, 2, 3, and so on without a gap. |

A **block** is `{ id, ordinal, kind, pos, markdown, fingerprint }`, plus `declared`, `anchor`, `heading`, `level`, and
`language` when it has them.

- `id` matches `[a-z0-9][a-z0-9-]{0,63}`: a heading declares it as `{#id}`, any other block as `<!-- {#id} -->` on the
  line before, and a block without a declaration gets an automatic `b-<10 hex>` id.
- `ordinal` is the block's 1-based place in the document.
- `kind` is `heading`, `paragraph`, `list`, `table`, `code`, `blockquote`, `html`, `thematic-break`, `directive`, or
  `other`.
- `pos` is `{ file, line, column, endLine, endColumn }`, 1-based, with the end not before the start.
- `markdown` is the exact slice of the body `pos` names, at least one character.
- `fingerprint` is 64 lowercase hex characters: SHA-256 of the block's normalized source.
- `declared` is `true` when the source names the id, so matching never replaces it.
- `anchor` is a heading's rendered anchor; `heading` is the plain text of the heading that opens the block's section
  (a heading is its own section's heading); `level` is a heading's depth; `language` is a fenced code block's info
  string.

## What a document promises

- **One parse, one identity.** The build parses the body once, and `Page.blocks`, the Markdown twin, and the HTML's
  `data-block` attributes come from that document. A twin parsed again names the same ids and fingerprints in the same
  order.
- **A block's source is its span.** `sliceSpan(markdown, block.pos)` is exactly `block.markdown`, so a consumer never
  re-derives a block's text from its own line splitting.
- **A declared id is kept.** An edit that changes a heading's text keeps a trailing `{#id}` or `{.no-toc}` block, so
  the block keeps its id after the edit.
- **Imports report before a build.** `mizzen import` parses every generated page through the same model and reports a
  refused declaration at the imported file and line (`blocks.invalid-id`, `blocks.marker-unused`).
- **Byte-identical for equal documents.** `serializeMarkdownDocument` writes canonical JSON with one trailing LF, so two
  equal documents serialize the same bytes.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and any problem stops the
document.

| Code | When |
| --- | --- |
| `markdown-document.type` | The document, a block, or a field has the wrong JSON type. |
| `markdown-document.version` | `version` is not 1. |
| `markdown-document.unknown-key` | A top-level or block field version 1 does not name. |
| `markdown-document.file` | The file is empty, absolute, or Windows-separated. |
| `markdown-document.block` | A block field has the wrong type: `declared`, `anchor`, `heading`, or `language`. |
| `markdown-document.id` | An id does not match `[a-z0-9][a-z0-9-]{0,63}`. |
| `markdown-document.kind` | A kind is not one of the ten. |
| `markdown-document.pos` | A position is not five whole numbers of at least 1 with the end not before the start, or its file is absolute. |
| `markdown-document.markdown` | A block's Markdown is empty or not a string. |
| `markdown-document.fingerprint` | A fingerprint is not 64 lowercase hex characters. |
| `markdown-document.duplicate-id` | Two blocks carry the same id. |
| `markdown-document.ordinal` | The ordinals are not 1, 2, 3, and so on in document order. |

A declaration the block parser refuses during a parse is reported, not silently dropped: `blocks.invalid-id` names the
declaration, and `blocks.marker-unused` names a marker with no block after it. Both carry the file and line.

## Fixtures and tests

`test/fixtures/verified-change/markdown-document/` holds the representative cases:

- `document-valid.json` — a heading with a declared id, a paragraph, a marker-named list, and a fenced code block.
- `document-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.
- `expected.json` — the pinned version, block kinds, ids, ordinals, declared ids, and the exact code and path of each
  problem.

`test/markdown-document-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/markdown-document-twin.test.ts` is the Markdown twin test: it builds a site with `blocks.lock.json` and checks
that `Page.blocks`, a fresh parse of `index.md`, and the HTML's `data-block` attributes name the same blocks in the
same order; it also checks that an edit uses the block's span and that a declared id survives. `test/markdown-document-import.test.ts`
checks that an import reports a refused declaration before a build. `test/verified-change/markdown-document.test.ts` is
case `acc-0211-markdown-document`: it compiles the package into a temporary folder and runs the installed binary
twice, confirming the identity from the artifact a user installs.
