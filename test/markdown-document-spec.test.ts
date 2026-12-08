/**
 * The Unified Markdown Document contract, checked against the fixtures the implementation, the twin test, and the
 * installed case read. A valid document names every block's id, ordinal, kind, span, Markdown, and fingerprint, and
 * serializes back to the same bytes; the invalid fixture pins one positioned problem for every shape this version
 * refuses. The published JSON schema accepts the valid document and refuses the invalid one, so the schema the package
 * ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { MARKDOWN_DOCUMENT_VERSION } from "../src/contracts/version.ts";
import type { MarkdownDocument } from "../src/contracts/markdown.ts";
import { readMarkdownDocument, serializeMarkdownDocument } from "../src/markdown/document.ts";
import { sliceSpan } from "../src/source/spans.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/markdown-document/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly document: boolean;
  readonly ids?: readonly string[];
  readonly blockKinds?: readonly string[];
  readonly ordinals?: readonly number[];
  readonly declared?: readonly string[];
  readonly codes?: readonly string[];
  readonly paths?: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly kinds: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in document as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

/** The valid fixture's text, as the reader sees it. */
function validText(): string {
  return readFileSync(join(DIR, "document-valid.json"), "utf8");
}

test("the fixture set pins the version and every block kind this release writes", () => {
  assert.equal(EXPECTED.version, MARKDOWN_DOCUMENT_VERSION);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["valid", "invalid"]);
  const schema = JSON.parse(readFileSync(new URL("../schema/markdown-document.schema.json", import.meta.url), "utf8")) as {
    $defs: { block: { properties: { kind: { enum: readonly string[] } } } };
  };
  assert.deepEqual([...schema.$defs.block.properties.kind.enum].sort(), [...EXPECTED.kinds].sort(), "the schema names the same kinds");
});

test("the published schema accepts the valid document and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/markdown-document.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  assert.equal(validate(fixture("document-valid.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(fixture("document-invalid.json")), false, "the schema refuses the invalid document");
});

test("the valid fixture parses to exactly the document it records", () => {
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "valid")!;
  const parsed = readMarkdownDocument(fixture(entry.input));
  assert.deepEqual(parsed.problems, [], "the valid document has no problems");
  const document = parsed.document as MarkdownDocument;
  assert.equal(document.version, MARKDOWN_DOCUMENT_VERSION);
  assert.equal(document.file, "guide/install.md");
  assert.deepEqual(document.blocks.map((block) => block.id), entry.ids);
  assert.deepEqual(document.blocks.map((block) => block.kind), entry.blockKinds);
  assert.deepEqual(document.blocks.map((block) => block.ordinal), entry.ordinals);
  assert.deepEqual(document.blocks.filter((block) => block.declared === true).map((block) => block.id), entry.declared);

  // Every block's Markdown is the exact slice of the body its span names, so no consumer re-derives it.
  for (const block of document.blocks) {
    assert.equal(sliceSpan(document.markdown, block.pos), block.markdown, `${block.id} slices its own source`);
    assert.equal(block.pos.file, document.file, `${block.id} is in the page's file`);
  }

  // A valid document serializes back to the checked-in bytes, with one trailing line feed.
  assert.equal(serializeMarkdownDocument(document), validText(), "the document round-trips canonically");
  assert.equal(serializeMarkdownDocument(document).endsWith("\n"), true);
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  const parsed = readMarkdownDocument(fixture(entry.input));
  assert.equal(parsed.document, undefined, "a shape problem stops the document");
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid document to bend one value at a time. */
function validDocument(): Record<string, unknown> {
  return JSON.parse(validText()) as Record<string, unknown>;
}

test("the reader refuses a non-object, a blocks field that is not a list, and an unknown block key", () => {
  assert.deepEqual(readMarkdownDocument(null).problems.map((problem) => problem.code), ["markdown-document.type"]);
  assert.deepEqual(readMarkdownDocument([]).problems.map((problem) => problem.code), ["markdown-document.type"]);

  const notAList = validDocument();
  notAList["blocks"] = "nope";
  const problems = readMarkdownDocument(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["markdown-document.type"]);
  assert.equal(problems[0]!.path, "/blocks");

  const unknown = validDocument();
  (unknown["blocks"] as Record<string, unknown>[])[0]!["colour"] = "red";
  assert.ok(readMarkdownDocument(unknown).problems.some((problem) => problem.code === "markdown-document.unknown-key" && problem.path === "/blocks/0"));
});

test("the reader refuses a duplicate id and a gap in the ordinals", () => {
  const duplicate = validDocument();
  const blocks = duplicate["blocks"] as Record<string, unknown>[];
  blocks[1]!["id"] = blocks[0]!["id"];
  assert.ok(readMarkdownDocument(duplicate).problems.some((problem) => problem.code === "markdown-document.duplicate-id" && problem.path === "/blocks"));

  const gap = validDocument();
  (gap["blocks"] as Record<string, unknown>[])[2]!["ordinal"] = 9;
  assert.ok(readMarkdownDocument(gap).problems.some((problem) => problem.code === "markdown-document.ordinal" && problem.path === "/blocks"));

  // A block that is not an object is one problem at its place; the list is not read further.
  const notABlock = validDocument();
  (notABlock["blocks"] as unknown[])[0] = 7;
  assert.deepEqual(readMarkdownDocument(notABlock).problems.map((problem) => problem.code), ["markdown-document.block"]);
  assert.equal(readMarkdownDocument(notABlock).problems[0]!.path, "/blocks/0");
});

test("the reader refuses a wrong version, an absolute file, and a malformed position", () => {
  const version = validDocument();
  version["version"] = 2;
  assert.ok(readMarkdownDocument(version).problems.some((problem) => problem.code === "markdown-document.version" && problem.path === "/version"));

  const absolute = validDocument();
  absolute["file"] = "/guide/install.md";
  assert.ok(readMarkdownDocument(absolute).problems.some((problem) => problem.code === "markdown-document.file" && problem.path === "/file"));

  const reversed = validDocument();
  (reversed["blocks"] as Record<string, Record<string, number>>[])[0]!["pos"]!["endLine"] = 0;
  assert.ok(readMarkdownDocument(reversed).problems.some((problem) => problem.code === "markdown-document.pos" && problem.path === "/blocks/0/pos"));
});

test("the reader refuses an absolute block file, a body that is not a string, and a malformed optional field", () => {
  const blockFile = validDocument();
  (blockFile["blocks"] as Record<string, Record<string, unknown>>[])[0]!["pos"]!["file"] = "/guide/install.md";
  assert.ok(readMarkdownDocument(blockFile).problems.some((problem) => problem.code === "markdown-document.pos" && problem.path === "/blocks/0/pos/file"));

  const body = validDocument();
  body["markdown"] = 7;
  assert.ok(readMarkdownDocument(body).problems.some((problem) => problem.code === "markdown-document.type" && problem.path === "/markdown"));

  const level = validDocument();
  (level["blocks"] as Record<string, unknown>[])[0]!["level"] = 0;
  assert.ok(readMarkdownDocument(level).problems.some((problem) => problem.code === "markdown-document.block" && problem.path === "/blocks/0/level"));

  const anchor = validDocument();
  (anchor["blocks"] as Record<string, unknown>[])[0]!["anchor"] = "";
  assert.ok(readMarkdownDocument(anchor).problems.some((problem) => problem.code === "markdown-document.block" && problem.path === "/blocks/0/anchor"));
});

test("the block parser keeps the node and source of every block, so the document can read them", async () => {
  const { blockEntriesOf } = await import("../src/blocks/parse.ts");
  const { parseMarkdown } = await import("../src/markdown/parse.ts");
  const markdown = "# Title\n\nText.\n";
  const entries = blockEntriesOf({ file: "a.md", tree: await parseMarkdown(markdown, 1), markdown, bodyLine: 1 }).entries;
  assert.deepEqual(entries.map((entry) => entry.source), ["# Title", "Text."]);
  assert.deepEqual(entries.map((entry) => entry.node.type), ["heading", "paragraph"]);
});

test("the block parser reports an invalid marker id and a marker with no block", async () => {
  const { documentOfMarkdown } = await import("../src/markdown/document.ts");
  const invalid = await documentOfMarkdown("<!-- {#} -->\nText.\n", "a.md", 1);
  assert.ok(invalid.diagnostics.some((diagnostic) => diagnostic.id === "blocks.invalid-id"), "an empty marker id is refused");

  const unused = await documentOfMarkdown("<!-- {#one} -->\n<!-- {#two} -->\nText.\n", "a.md", 1);
  assert.equal(unused.diagnostics.filter((diagnostic) => diagnostic.id === "blocks.marker-unused").length, 1, "the first marker names no block");
});

test("the document keeps the heading, level, and code language a reader and a diff need", () => {
  const document = readMarkdownDocument(fixture("document-valid.json")).document as MarkdownDocument;
  const heading = document.blocks[0]!;
  assert.equal(heading.heading, "Install", "a heading's attribute block is not its plain text");
  assert.equal(heading.anchor, "install");
  assert.equal(heading.level, 1);
  assert.equal(heading.declared, true);

  const paragraph = document.blocks[1]!;
  assert.equal(paragraph.heading, "Install", "a block names the heading of its section");

  const code = document.blocks[3]!;
  assert.equal(code.kind, "code");
  assert.equal(code.language, "sh");

  // Two reads of the same value agree, and the serialized bytes do too.
  assert.deepEqual(readMarkdownDocument(fixture("document-valid.json")).document, document);
  assert.equal(serializeMarkdownDocument(document), serializeMarkdownDocument(readMarkdownDocument(fixture("document-valid.json")).document!));
});
