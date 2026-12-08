import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BlocksLock } from "../../src/blocks/lock.ts";
import type { CaseContext } from "./cases.ts";

/** The site's pages: a declared heading, a marker-named list, and a fenced code block. */
const PAGES: Readonly<Record<string, string>> = {
  "index.md": "---\ntitle: Home\n---\n# Home\n\nSee [install](guide/install.md).\n",
  "guide/install.md": "---\ntitle: Install\n---\n# Install {#install}\n\nRun the installer.\n\n<!-- {#steps} -->\n1. Download it.\n2. Run it.\n\n```sh\nmizzen build\n```\n",
};

/** The paths of the twin and the HTML of one source page. */
const OUTPUTS: Readonly<Record<string, { readonly twin: string; readonly html: string }>> = {
  "index.md": { twin: "index.md", html: "index.html" },
  "guide/install.md": { twin: "guide/install/index.md", html: "guide/install/index.html" },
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

/** Writes a site from `pages` into `root/site` and returns its path. */
function writeSite(root: string, pages: Readonly<Record<string, string>>): string {
  const site = join(root, "site");
  const files = { "mizzen.yml": "title: Markdown Document\nurl: https://example.com\n", ...pages };
  for (const [path, text] of Object.entries(files)) {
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

/** Builds one copy of the site and returns its lock, the output folder, and the twin and HTML bytes a reader compares. */
function buildOnce(ctx: CaseContext, root: string, name: string, pages: Readonly<Record<string, string>>): { lock: BlocksLock; out: string; bytes: Map<string, string> } {
  const themeDir = writeMinimalTheme(join(root, name));
  const site = writeSite(join(root, name), pages);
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
  return { lock, out, bytes };
}

export async function acceptMarkdownDocument({ dir, mizzen }: CaseContext): Promise<string> {
  const first = buildOnce({ dir, mizzen }, dir, "first", PAGES);

  // The HTML and the lock name the same blocks for every page. The lock's keys are canonical (sorted), so compare sets.
  for (const source of Object.keys(OUTPUTS)) {
    const html = first.bytes.get(`html:${source}`)!;
    const locked = Object.keys(first.lock.pages[source] ?? {}).sort();
    assert.deepEqual([...new Set(htmlBlockIds(html))].sort(), locked, `${source}: the HTML and the lock name the same blocks`);
    for (const id of htmlBlockIds(html)) assert.ok(id in (first.lock.pages[source] ?? {}), `${source}: the lock names ${id}`);
  }

  // Feed the twins back as sources: the same declared and automatic ids come out, so twin, HTML, and lock agree.
  // Their lines shift because a twin has no front matter, so compare the ids only.
  const twins: Record<string, string> = {};
  for (const [source, output] of Object.entries(OUTPUTS)) twins[source] = first.bytes.get(`twin:${source}`)!;
  const fromTwins = buildOnce({ dir, mizzen }, dir, "twins", twins);
  for (const source of Object.keys(OUTPUTS)) {
    assert.deepEqual(
      Object.keys(fromTwins.lock.pages[source] ?? {}).sort(),
      Object.keys(first.lock.pages[source] ?? {}).sort(),
      `${source}: rebuilding from the twin gives the same block ids`,
    );
  }

  // A declared heading id and a marker-named list survive the twin into the lock.
  const install = Object.keys(first.lock.pages["guide/install.md"] ?? {});
  assert.ok(install.includes("install"), "a declared heading id survives the twin");
  assert.ok(install.includes("steps"), "the marker names the list");

  // Two runs of the same scenario write the same lock, twins, and HTML.
  const second = buildOnce({ dir, mizzen }, dir, "second", PAGES);
  assert.deepEqual([...first.bytes.keys()].sort(), [...second.bytes.keys()].sort());
  for (const [key, text] of first.bytes) {
    assert.equal(digest(text), digest(second.bytes.get(key)!), `${key}: two runs write the same bytes`);
  }

  const blocks = Object.keys(OUTPUTS).reduce((count, source) => count + htmlBlockIds(first.bytes.get(`html:${source}`)!).length, 0);
  return `2 pages, ${blocks} blocks: the HTML and the lock name the same blocks, the twins rebuild to the same ids, and two runs write the same bytes (${digest(first.bytes.get("lock")!).slice(0, 12)})`;
}

/** The scenario's identity, for the installed-package case that records its evidence. */
export const markdownDocumentScenario = { pages: Object.keys(PAGES), case: "acc-0211-markdown-document" } as const;
