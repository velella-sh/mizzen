import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BlocksLock } from "../../src/blocks/lock.ts";
import { documentOfMarkdown } from "../../src/markdown/document.ts";
import type { CaseContext } from "./cases.ts";

/** The site's pages: a declared heading, a marker-named list, and a fenced code block. */
const PAGES: Readonly<Record<string, string>> = {
  "index.md": "---\ntitle: Home\n---\n# Home\n\nSee [install](guide/install.md).\n",
  "guide/install.md": "---\ntitle: Install\n---\n# Install {#install}\n\nRun the installer.\n\n<!-- {#steps} -->\n1. Download it.\n2. Run it.\n\n```sh\nmizzen build\n```\n",
};

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes the fixture site into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  for (const [path, text] of Object.entries({ "mizzen.yml": "title: Markdown Document\nurl: https://example.com\n", ...PAGES })) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** SHA-256 of a text's exact bytes. */
function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The block ids the HTML carries, in document order. */
function htmlBlockIds(html: string): string[] {
  return [...html.matchAll(/\bdata-block="([^"]*)"/g)].map((match) => match[1] ?? "");
}

/** The paths of the twin and the HTML of one source page. */
const OUTPUTS: Readonly<Record<string, { readonly twin: string; readonly html: string }>> = {
  "index.md": { twin: "index.md", html: "index.html" },
  "guide/install.md": { twin: "guide/install/index.md", html: "guide/install/index.html" },
};

/** Builds one copy of the site and returns the lock and the bytes a reader compares. */
function buildScenario(ctx: CaseContext, root: string, name: string): { lock: BlocksLock; bytes: Map<string, string> } {
  const themeDir = writeMinimalTheme(join(root, name));
  const site = writeSite(join(root, name));
  const out = join(root, `${name}-out`);
  const build = ctx.mizzen(["build", site, "--out", out, "--theme", themeDir, "--update-blocks"], root);
  assert.equal(build.status, 0, build.stderr || build.stdout);

  const lock = JSON.parse(readFileSync(join(site, "blocks.lock.json"), "utf8")) as BlocksLock;
  assert.equal(lock.version, 1, "the lock is version 1");

  const bytes = new Map<string, string>();
  for (const [source, output] of Object.entries(OUTPUTS)) {
    bytes.set(`twin:${source}`, readFileSync(join(out, output.twin), "utf8"));
    bytes.set(`html:${source}`, readFileSync(join(out, output.html), "utf8"));
  }
  bytes.set("lock", readFileSync(join(site, "blocks.lock.json"), "utf8"));
  return { lock, bytes };
}

export async function acceptMarkdownDocument({ dir, mizzen }: CaseContext): Promise<string> {
  const first = buildScenario({ dir, mizzen }, dir, "first");
  const second = buildScenario({ dir, mizzen }, dir, "second");

  // The twin and the HTML name the same blocks in the same order, and every block has a lock entry on its page.
  for (const source of Object.keys(OUTPUTS)) {
    const twin = first.bytes.get(`twin:${source}`)!;
    const html = first.bytes.get(`html:${source}`)!;
    const { document, diagnostics } = await documentOfMarkdown(twin, source, 1);
    assert.deepEqual(diagnostics, [], `${source}: the twin parses`);
    assert.deepEqual(htmlBlockIds(html), document.blocks.map((block) => block.id), `${source}: HTML and twin agree`);
    for (const block of document.blocks) assert.ok(block.id in (first.lock.pages[source] ?? {}), `${source}: the lock names ${block.id}`);
  }
  const install = await documentOfMarkdown(first.bytes.get("twin:guide/install.md")!, "guide/install.md", 1);
  assert.deepEqual(install.document.blocks.slice(0, 1).map((block) => block.id), ["install"], "a declared id survives the twin");
  assert.ok(install.document.blocks.some((block) => block.id === "steps"), "the marker names the list");

  // Two runs of the same scenario write the same lock, twins, and HTML.
  assert.deepEqual([...first.bytes.keys()].sort(), [...second.bytes.keys()].sort());
  for (const [key, text] of first.bytes) {
    assert.equal(digest(text), digest(second.bytes.get(key)!), `${key}: two runs write the same bytes`);
  }

  const blocks = Object.keys(OUTPUTS).reduce((count, source) => count + htmlBlockIds(first.bytes.get(`html:${source}`)!).length, 0);
  return `2 pages, ${blocks} blocks: twin ids match the HTML and the lock, and two runs write the same bytes (${digest(first.bytes.get("lock")!).slice(0, 12)})`;
}

/** The scenario's identity, for the installed-package case that records its evidence. */
export const markdownDocumentScenario = { pages: Object.keys(PAGES), case: "acc-0211-markdown-document" } as const;
