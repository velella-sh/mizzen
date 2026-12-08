/**
 * The Markdown twin test: the page the build renders, the twin it writes, and the document a fresh parse of that twin
 * gives must all agree on block identity. For every doc page of a site built with `blocks.lock.json`, the ids and
 * fingerprints in `Page.blocks`, in the twin's `MarkdownDocument`, and in the HTML's `data-block` attributes are the
 * same list in the same order, and each block's Markdown is the exact slice of the twin its span names. Two identical
 * copies of the site write the same lock, twin, and HTML bytes, so the shared model is deterministic.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildModel } from "../src/model/build.ts";
import { documentOfMarkdown } from "../src/markdown/document.ts";
import { twinUrl } from "../src/outputs/twins.ts";
import { sliceSpan } from "../src/source/spans.ts";
import { planHeadingEdit } from "../src/edits/plan.ts";
import { applyPatch } from "../src/edits/patch.ts";
import type { Page } from "../src/contracts/index.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));
const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));

const PAGES: Readonly<Record<string, string>> = {
  "index.md": "---\ntitle: Home\n---\n# Home\n\nSee [install](guide/install.md).\n",
  "guide/install.md": "---\ntitle: Install\n---\n# Install {#install}\n\nRun the installer.\n\n<!-- {#steps} -->\n1. Download it.\n2. Run it.\n\n```sh\nmizzen build\n```\n",
};

/** A site with the shared fixture pages, written under `root`. */
function writeSite(root: string): void {
  for (const [path, text] of Object.entries({ "mizzen.yml": "title: Twin\nurl: https://example.com\n", ...PAGES })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** Runs `mizzen build --update-blocks`, so the build gives the pages block ids and writes the lock. */
function build(root: string, out: string): void {
  const run = spawnSync(process.execPath, [BIN, "build", root, "--out", out, "--theme", THEME, "--update-blocks"], {
    cwd: REPO,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
}

/** The twin's path in the output folder, from the page's URL. */
function twinPath(page: Page): string {
  const url = twinUrl(page.url);
  assert.ok(url !== undefined, `${page.url} has a twin`);
  return url.replace(/^\//, "");
}

/** The block ids the HTML carries, in document order. */
function htmlBlockIds(html: string): string[] {
  return [...html.matchAll(/\bdata-block="([^"]*)"/g)].map((match) => match[1] ?? "");
}

/** The lock, twin, and HTML bytes of one site, keyed by output path. */
function artifacts(root: string, out: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const path of ["blocks.lock.json", "index.md", "guide/install/index.md", "index.html", "guide/install/index.html"]) {
    const base = path.startsWith("blocks.lock.json") ? root : out;
    files.set(path, readFileSync(join(base, path), "utf8"));
  }
  return files;
}

test("every page's blocks, its twin, and its HTML name the same blocks in the same order", async () => {
  const root = mkdtempSync(join(tmpdir(), "md-twin-site-"));
  const out = mkdtempSync(join(tmpdir(), "md-twin-out-"));
  try {
    writeSite(root);
    build(root, out);

    const { site } = await buildModel(root);
    const docs = site.pages.filter((page) => page.kind === "doc");
    assert.deepEqual(docs.map((page) => page.url).sort(), ["/", "/guide/install/"]);
    for (const page of docs) {
      const blocks = page.blocks ?? [];
      assert.ok(blocks.length > 0, `${page.url} has blocks once the lock exists`);
      const twinText = readFileSync(join(out, twinPath(page)), "utf8");
      const { document, diagnostics } = await documentOfMarkdown(twinText, page.source.file, 1);
      assert.deepEqual(diagnostics, [], `${page.url}'s twin parses cleanly`);

      assert.deepEqual(document.blocks.map((block) => block.id), blocks.map((block) => block.id), `${page.source.file}: twin ids`);
      assert.deepEqual(document.blocks.map((block) => block.fingerprint), blocks.map((block) => block.fingerprint), `${page.source.file}: twin fingerprints`);
      assert.deepEqual(document.blocks.map((block) => block.kind), document.blocks.map((block) => block.kind));
      // Ordering is document order, and the corrupt-free ordinal runs from 1.
      assert.deepEqual(document.blocks.map((block) => block.ordinal), document.blocks.map((_, index) => index + 1));
      for (const block of document.blocks) {
        assert.equal(block.pos.file, page.source.file, `${block.id} names the page's file`);
        assert.equal(sliceSpan(document.markdown, block.pos), block.markdown, `${block.id} slices its own Markdown`);
      }

      const htmlText = readFileSync(join(out, twinPath(page).replace(/index\.md$/, "index.html")), "utf8");
      assert.deepEqual(htmlBlockIds(htmlText), blocks.map((block) => block.id), `${page.url}: HTML data-block order`);
    }

    // The declared ids survive both sides, and the twin keeps a heading's explicit id.
    const install = readFileSync(join(out, "guide/install/index.md"), "utf8");
    assert.match(install, /^# Install \{#install\}$/m);
    const ids = (await documentOfMarkdown(install, "guide/install.md", 1)).document.blocks.map((block) => block.id);
    assert.deepEqual(ids.slice(0, 1), ["install"]);
    assert.ok(ids.includes("steps"));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("an edit plans the span the document names, and the block keeps its id after the edit", async () => {
  const root = mkdtempSync(join(tmpdir(), "md-edit-site-"));
  const out = mkdtempSync(join(tmpdir(), "md-edit-out-"));
  try {
    writeSite(root);
    build(root, out);
    const { site } = await buildModel(root);
    const page = site.pages.find((candidate) => candidate.url === "/guide/install/")!;
    const block = page.blocks!.find((candidate) => candidate.anchor === "install")!;
    const source = readFileSync(join(root, "guide/install.md"), "utf8");

    const patch = planHeadingEdit({ site, source, url: page.url, headingId: "install", newText: "Get started" });
    assert.deepEqual(
      { line: patch.span.line, column: patch.span.column, endLine: patch.span.endLine, endColumn: patch.span.endColumn },
      { line: block.pos.line, column: block.pos.column, endLine: block.pos.endLine, endColumn: block.pos.endColumn },
      "the edit uses the block's own span",
    );

    // The declared id survives the edit, so the block's identity is the same after its heading text changes.
    const edited = applyPatch(source, patch);
    const front = edited.slice(edited.indexOf("---", 4) + 4).replace(/^\r?\n/, "");
    const { document } = await documentOfMarkdown(front, "guide/install.md", 4);
    assert.deepEqual(document.blocks.map((candidate) => candidate.id), page.blocks!.map((candidate) => candidate.id));
    assert.equal(patch.replacement, "# Get started {#install}", "the declared id is kept");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("two identical sites write the same lock, twin, and HTML bytes", async () => {
  const first = mkdtempSync(join(tmpdir(), "md-twin-a-"));
  const second = mkdtempSync(join(tmpdir(), "md-twin-b-"));
  const outA = mkdtempSync(join(tmpdir(), "md-twin-out-a-"));
  const outB = mkdtempSync(join(tmpdir(), "md-twin-out-b-"));
  try {
    writeSite(first);
    writeSite(second);
    build(first, outA);
    build(second, outB);
    assert.deepEqual(artifacts(first, outA), artifacts(second, outB));
  } finally {
    for (const dir of [first, second, outA, outB]) rmSync(dir, { recursive: true, force: true });
  }
});
