/**
 * A `:::private` block is absent from every public output, not only the HTML. The HTML is rendered from the tree with
 * the block stripped, but the Markdown a page publishes — its twin and `llms-full.txt` — is cut from the source text, so
 * this test proves that text is blanked too. Offsets are preserved: a block's span still points at the same place in the
 * published Markdown, so nothing downstream reads a shifted position.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { buildModel } from "../src/model/build.ts";
import { build } from "../src/pipeline/build.ts";

const PRIVATE = "private-block-canary-0212";
const INTERNAL = "internal-block-canary-0212";

/** Writes `files` under `root`, creating their folders. */
function tree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A one-page site with a private block, an internal audience block, and a template-generated record page. */
function fixture(parent: string): { site: string; theme: string } {
  const theme = join(parent, "theme");
  tree(theme, {
    "src/index.ts": 'export const theme = { name: "t", folders: ["layouts"] };\n',
    "layouts/doc.ts": "export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n",
  });
  const site = join(parent, "site");
  tree(site, {
    "mizzen.yml": [
      "title: Private blocks",
      "url: https://example.test",
      "collections:",
      "  reports:",
      "    source: _data/reports.yml",
      "    template: _templates/report.md",
      "    permalink: /reports/{id}/",
      "",
    ].join("\n"),
    "_data/reports.yml": ["- id: q1", "  title: Quarter one", ""].join("\n"),
    "_templates/report.md": ["---", "title: Report", "layout: doc", "---", "", "Report body.", "", ":::private", `templated ${PRIVATE}`, ":::", ""].join("\n"),
    "index.md": [
      "---",
      "title: Home",
      "layout: doc",
      "---",
      "",
      "# Home",
      "",
      "Public text.",
      "",
      ":::private",
      PRIVATE,
      ":::",
      "",
      ':::audience{name="internal"}',
      INTERNAL,
      ":::",
      "",
      "After.",
      "",
    ].join("\n"),
  });
  return { site, theme };
}

test("a private block is blanked from the Markdown twin and llms-full, and its span keeps its place", async () => {
  const parent = mkdtempSync(join(tmpdir(), "private-blocks-0212-"));
  try {
    const { site, theme } = fixture(parent);

    // The model's published Markdown carries no private text, for a page and for a template-generated record alike.
    const model = await buildModel(site, { audience: [] });
    const page = model.site.pages.find((candidate) => candidate.url === "/");
    assert.ok(page, "the home page is in the model");
    assert.equal(page.markdown.includes(PRIVATE), false, "the page's Markdown twin holds no private text");
    assert.equal(page.markdown.includes(INTERNAL), false, "a public reader sees no internal block either");
    assert.match(page.markdown, /Public text\./, "the visible text stays");
    assert.match(page.markdown, /After\./, "text after a hidden block stays");
    const record = model.site.pages.find((candidate) => candidate.url === "/reports/q1/");
    assert.ok(record, "the record page is in the model");
    assert.equal(record.markdown.includes(PRIVATE), false, "the record's Markdown twin holds no private text");

    // The blanked block keeps every line and offset in place, so a span resolved against the source still fits the
    // published text: the distance from a visible line before it to one after it is the same in both.
    const source = readFileSync(join(site, "index.md"), "utf8");
    const body = source.slice(source.indexOf("\n---", 4) + 4);
    const lineOf = (text: string, needle: string): number => text.split("\n").findIndex((candidate) => candidate.includes(needle));
    assert.equal(
      lineOf(page.markdown, "After.") - lineOf(page.markdown, "Public text."),
      lineOf(body, "After.") - lineOf(body, "Public text."),
      "the private block keeps its line positions",
    );

    // The built output — the twin file and llms-full.txt — carries none of it.
    const out = join(parent, "out");
    const built = await build({ root: site, out, themeRoot: theme, defaultLayout: "doc", audience: [] });
    assert.equal(built.diagnostics.some((finding) => finding.severity === "error"), false, JSON.stringify(built.diagnostics));
    assert.equal(readFileSync(join(out, "index.md"), "utf8").includes(PRIVATE), false, "the twin file leaks no private text");
    assert.equal(readFileSync(join(out, "llms-full.txt"), "utf8").includes(PRIVATE), false, "llms-full leaks no private text");
    assert.equal(readFileSync(join(out, "llms-full.txt"), "utf8").includes(INTERNAL), false, "llms-full leaks no internal block");
    assert.equal(readFileSync(join(out, "reports/q1/index.md"), "utf8").includes(PRIVATE), false, "the record twin leaks no private text");
    // Nor does the search index or the site-wide agent instructions.
    assert.equal(readFileSync(join(out, "AGENTS.md"), "utf8").includes(PRIVATE), false);

    // A reader who holds the audience sees that block unwrapped, and still not the private one.
    const internal = await buildModel(site, { audience: ["internal"] });
    const internalPage = internal.site.pages.find((candidate) => candidate.url === "/");
    assert.ok(internalPage);
    assert.equal(internalPage.markdown.includes(INTERNAL), true, "the held audience block is published to its reader");
    assert.equal(internalPage.markdown.includes(PRIVATE), false, "the private block stays private from every reader");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
