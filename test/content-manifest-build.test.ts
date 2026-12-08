/**
 * The Content-Addressed Artifact Storage behaviour (#2140): two builds of the same site share one blob per file, so the
 * second build writes no bytes and only links what the store already holds, and `mizzen build --diagnose` records the
 * result in `.mizzen/contents.json`. The observable is public: `BuildResult.contents` and the written manifest. A store
 * that copied every file would report `stored: 4` twice and hold two copies; a store that reused them reports the same
 * files both runs and `reused`/`linked` on the second, and the two manifests agree on `files` byte for byte.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, type BuildResult } from "../src/pipeline/build.ts";
import { parseContentManifest, serializeContentManifest } from "../src/pipeline/contents.ts";
import type { ContentManifest } from "../src/contracts/content-manifest.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));

/** A temporary folder holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "artifact-store-site-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path.slice(0, path.lastIndexOf("/")) || "."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A temporary theme whose one layout renders the page body. */
function makeTheme(): string {
  const root = mkdtempSync(join(tmpdir(), "artifact-store-theme-"));
  symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "layouts"), { recursive: true });
  writeFileSync(join(root, "src/index.ts"), 'export const theme = { name: "artifact-store", folders: ["layouts"] };\n');
  writeFileSync(join(root, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return root;
}

/** The blobs in the store, sorted by name. */
function blobs(cacheDir: string): string[] {
  const store = join(cacheDir, "artifacts");
  if (!existsSync(store)) return [];
  return readdirSync(store).sort();
}

/** Every regular file under `dir`, relative and sorted, with its size and modification time. */
function inventory(dir: string): { path: string; size: number; mtime: number }[] {
  const found: { path: string; size: number; mtime: number }[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      const info = statSync(path);
      if (info.isDirectory()) walk(path);
      else found.push({ path: path.slice(dir.length + 1).split("\\").join("/"), size: info.size, mtime: info.mtimeMs });
    }
  };
  walk(dir);
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

test("two builds of one site share the store: the second writes no blob and links the files it reuses", async () => {
  const root = tree({
    "mizzen.yml": "title: Store\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
  });
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "artifact-store-out-"));
  const out = join(parent, "site");
  const cacheDir = join(parent, "cache");
  try {
    const first = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    const coldFiles = first.contents.files.map((file) => file.path);
    const coldBlobs = blobs(cacheDir);
    assert.ok(coldBlobs.length >= 2, "the cold build stored every distinct blob");
    assert.equal(first.contents.store.stored, coldBlobs.length, "the cold build stored every blob it needed");
    assert.equal(first.contents.store.reused, 0, "nothing was reused on a cold build");
    assert.deepEqual(
      [...new Set(first.contents.files.map((file) => file.sha256))].sort(),
      coldBlobs,
      "the store holds exactly the manifest's blobs",
    );

    const second = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.deepEqual(second.files, first.files, "the second build writes the same files");
    assert.deepEqual(
      second.contents.files.map((file) => file.path),
      coldFiles,
      "the second build names the same files",
    );
    assert.deepEqual(second.contents.files, first.contents.files, "content is the same: files agree byte for byte");
    assert.equal(second.contents.store.stored, 0, "the second build stored no new blob");
    assert.equal(second.contents.store.reused, coldBlobs.length, "every blob was already in the store");
    assert.equal(second.contents.store.linked, second.contents.files.length, "every restored file links a stored blob");
    assert.deepEqual(blobs(cacheDir), coldBlobs, "the store did not grow: unchanged content costs no space");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("editing one page stores one new blob and reuses the rest", async () => {
  const root = tree({
    "mizzen.yml": "title: Store\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
    "guide/b.md": "---\ntitle: B\n---\n# B\n",
  });
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "artifact-store-out-"));
  const out = join(parent, "site");
  const cacheDir = join(parent, "cache");
  try {
    const first = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    const before = new Set(blobs(cacheDir));

    writeFileSync(join(root, "guide/a.md"), "---\ntitle: A\n---\n# A changed\n");
    const second = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });

    const after = blobs(cacheDir);
    const added = after.filter((name) => !before.has(name));
    assert.ok(added.length >= 1, "the edited page's bytes are a new blob");
    assert.equal(second.contents.store.stored, added.length, "the run stored exactly the new blobs");
    assert.ok(second.contents.store.reused > 0, "the unchanged files reused their blobs");
    assert.notDeepEqual(second.contents.files, first.contents.files, "the edited page's content changed");
    assert.deepEqual(after, [...new Set(after)].sort(), "the store holds one copy of each blob");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the content manifest is deterministic and reads back through the contract reader", async () => {
  const root = tree({ "mizzen.yml": "title: Store\n", "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "artifact-store-out-"));
  const out = join(parent, "site");
  try {
    const result = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir: join(parent, "one") });
    const again = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir: join(parent, "two") });
    // Two cold builds against two empty stores: if the store were part of the content, these would differ on `store`.
    assert.deepEqual(again.contents.files, result.contents.files, "two cold builds of one input agree on files");
    assert.equal(serializeContentManifest(result.contents), serializeContentManifest(again.contents), "and serialize the same bytes");

    const text = serializeContentManifest(result.contents);
    assert.deepEqual(parseContentManifest(JSON.parse(text)).problems, [], "the written manifest reads back cleanly");
    const parsed = parseContentManifest(JSON.parse(text)).manifest as ContentManifest;
    assert.deepEqual(parsed.files.map((file) => file.path), result.files, "the manifest names every file the build wrote, sorted");
    assert.ok(result.files.every((file) => existsSync(join(out, file))), "every named file is on disk");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a cache hit reports the entry's recorded content, so it needs no second read", async () => {
  const root = tree({ "mizzen.yml": "title: Store\n", "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "artifact-store-out-"));
  const out = join(parent, "site");
  const cacheDir = join(parent, "cache");
  try {
    const cold = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    // The store keeps the output's blobs, so a hit restores the files without a build.
    const warm = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.equal(warm.renderedPages, 0, "the hit rendered nothing");
    assert.deepEqual(warm.files, cold.files, "the hit writes the same files");
    assert.deepEqual(warm.contents.files, cold.contents.files, "the hit's content is the recorded content");
    assert.ok(warm.contents.store.linked > 0, "the hit linked stored blobs");
    assert.equal(warm.contents.store.stored, 0, "the hit stored nothing");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a build with the cache off names its files, and reports an empty store run", async () => {
  const root = tree({ "mizzen.yml": "title: Store\n", "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "artifact-store-out-"));
  const out = join(parent, "site");
  try {
    const result: BuildResult = await build({ root, out, themeRoot: theme, defaultLayout: "doc" });
    assert.deepEqual(result.contents.files.map((file) => file.path), result.files, "the manifest names every written file");
    assert.deepEqual(result.contents.store, { blobs: result.contents.files.length, stored: 0, reused: 0, linked: 0, copied: 0 }, "a build with no store stored nothing");
    assert.ok(inventory(out).length > 0, "the build wrote files");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});
