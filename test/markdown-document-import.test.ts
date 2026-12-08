/**
 * Imports read the generated Markdown through the shared document model: a block declaration the model refuses is
 * reported at the imported file and line with the model's stable code, so a migration surfaces it before a build ever
 * runs. A valid page adds no such diagnostic, and the page's blocks are the ones a later build will assign.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { analyzeImport } from "../src/import/analyze.ts";
import { plainImporter } from "../src/import/plain.ts";
import { documentOfMarkdown } from "../src/markdown/document.ts";
import { parseFrontMatter } from "../src/content/frontmatter.ts";

/** A folder of plain Markdown files. */
function source(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "md-import-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("an import reports a refused block declaration at its source line and passes a valid one", async () => {
  const root = source({
    "good.md": "# Good {#good}\n\nText.\n",
    "bad.md": "# Page {#page}\n\n<!-- {#Bad_Id} -->\nText.\n",
    "lonely.md": "# Lonely\n\n<!-- {#lonely} -->\n",
  });
  try {
    const analysis = await analyzeImport(plainImporter, root);
    const refused = analysis.diagnostics.filter((diagnostic) => diagnostic.id === "blocks.invalid-id");
    assert.equal(refused.length, 1, "one refused declaration");
    assert.equal(refused[0]!.pos?.file, "bad.md");
    assert.equal(refused[0]!.pos?.line, 3, "the marker's line");

    const unused = analysis.diagnostics.filter((diagnostic) => diagnostic.id === "blocks.marker-unused");
    assert.equal(unused.length, 1, "one marker names no block");
    assert.equal(unused[0]!.pos?.file, "lonely.md");

    assert.deepEqual(
      analysis.diagnostics.filter((diagnostic) => diagnostic.pos?.file === "good.md"),
      [],
      "a valid page reports nothing",
    );

    // The page's blocks are the ones the shared model names, so a later build sees the same identity.
    const page = analysis.outcome.pages.find((candidate) => candidate.source === "bad.md")!;
    const front = parseFrontMatter(page.contents, page.source);
    const { document } = await documentOfMarkdown(front.body, page.source, front.bodyLine);
    assert.deepEqual(document.blocks.map((block) => block.id).slice(0, 1), ["page"]);
    assert.equal(document.blocks.length, 2, "the refused marker still leaves the paragraph a block");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
