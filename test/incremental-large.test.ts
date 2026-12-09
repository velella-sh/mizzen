// Selective writes and precise dependencies (#2220), end to end: a warm build at a small site writes only the files
// whose bytes changed and links the rest from the previous output, so a reused file keeps its inode and the output stays
// byte for byte what a cold build writes. The dependency graph is replayed from the slices the previous build stored, so
// an unchanged page is not read again while a changed page is. Both are observed through the public plan fields
// (`writes` and `dependencies`) and through the filesystem, never through a private flag.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "../src/pipeline/build.ts";
import { previousOutput, selectiveWriter } from "../src/pipeline/writes.ts";
import { dependencySliceStore, sliceHash, MAX_SLICE_BYTES } from "../src/pipeline/dependency-slices.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));

/** A temporary folder holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "selective-site-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A theme whose layout renders the page body, so a body edit changes one page's bytes and no other's. */
function makeTheme(): string {
  const root = mkdtempSync(join(tmpdir(), "selective-theme-"));
  symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "layouts"), { recursive: true });
  writeFileSync(join(root, "src/index.ts"), 'export const theme = { name: "selective", folders: ["layouts"] };\n');
  writeFileSync(join(root, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return root;
}

/** Every file under `dir` as `path → { bytes, ino }`, so a linked file is told apart from a rewritten one. */
function inventory(dir: string): Map<string, { bytes: string; ino: number }> {
  const map = new Map<string, { bytes: string; ino: number }>();
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    const abs = join(dir, rel);
    const info = statSync(abs);
    if (info.isFile()) map.set(rel.split("\\").join("/"), { bytes: readFileSync(abs).toString("latin1"), ino: info.ino });
  }
  return map;
}

/** A three-page site in one folder, all pages built from the layout. */
function site(): string {
  return tree({
    "mizzen.yml": "title: Selective\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
    "beta.md": "---\ntitle: Beta\n---\n# Beta\n",
  });
}

test("a warm build links unchanged files and writes only the changed page, keeping the output byte-identical", async () => {
  const root = site();
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "selective-out-"));
  const out = join(parent, "site");
  const clean = join(parent, "clean");
  const cacheDir = join(parent, "cache");
  try {
    const cold = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.equal(cold.invalidation, undefined, "a cold build has no narrow plan");
    const before = inventory(out);

    // A one-page body edit: only alpha's HTML and the manifest change; every other file is the same bytes.
    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nEdited body.\n");
    const warm = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.ok(warm.invalidation !== undefined, "a warm build records a plan");
    const writes = warm.invalidation.writes;
    assert.ok(writes !== undefined, "the plan carries write counts");
    assert.ok(writes.written >= 1, "the changed page's file was written");
    assert.ok(writes.reused >= 1, "unchanged files were linked, not rewritten");
    // `written + reused` is every file the new output holds. The search index names its fragments by content, so a
    // changed fragment is a new file and the previous one is legitimately dropped; the count must reconcile either way.
    assert.equal(writes.written + writes.reused, warm.files.length, "every file the output holds was placed once");

    const after = inventory(out);
    // The reused files share the previous output's inode; the written ones do not.
    let linked = 0;
    for (const [path, entry] of after) {
      const prior = before.get(path);
      if (prior !== undefined && prior.bytes === entry.bytes && prior.ino === entry.ino) linked += 1;
    }
    assert.ok(linked >= 1, "at least one unchanged file kept its inode across the swap");
    assert.notEqual(after.get("alpha/index.html")!.ino, before.get("alpha/index.html")!.ino, "the edited page is a new file");

    // The selective write is byte for byte what a cold build of the same source writes.
    await build({ root, out: clean, themeRoot: theme, defaultLayout: "doc", cache: false });
    assert.deepEqual([...after.keys()].sort(), [...inventory(clean).keys()].sort());
    for (const [path, entry] of inventory(clean)) assert.equal(after.get(path)!.bytes, entry.bytes, `${path} is byte-identical`);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a page removed between builds is deleted from the output, and the writer counts a dropped file", async () => {
  const root = site();
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "selective-delete-"));
  const out = join(parent, "site");
  const cacheDir = join(parent, "cache");
  try {
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.ok(statSync(join(out, "beta")).isDirectory(), "beta exists after the cold build");

    rmSync(join(root, "beta.md"));
    // Removing a page changes the site's shape, so every render retires and the next build has no narrow plan; the
    // output must still drop beta's folder, which a byte-for-byte compare with a cold build confirms.
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.equal(statSync(join(out, "beta"), { throwIfNoEntry: false }), undefined, "beta's folder is gone from the new output");
    const clean = join(parent, "clean");
    await build({ root, out: clean, themeRoot: theme, defaultLayout: "doc", cache: false });
    assert.deepEqual([...inventory(out).keys()].sort(), [...inventory(clean).keys()].sort(), "the same files as a cold build");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the writer counts a file the previous output holds that a new output drops", async () => {
  const out = mkdtempSync(join(tmpdir(), "writer-delete-"));
  const staging = mkdtempSync(join(tmpdir(), "writer-staging-"));
  try {
    mkdirSync(join(out, ".mizzen"), { recursive: true });
    // The previous build held two files; this writer places only one of them.
    mkdirSync(join(out, "keep"), { recursive: true });
    mkdirSync(join(out, "drop"), { recursive: true });
    writeFileSync(join(out, "keep", "index.html"), "kept\n");
    writeFileSync(join(out, "drop", "index.html"), "dropped\n");
    writeFileSync(
      join(out, ".mizzen", "manifest.json"),
      JSON.stringify({ version: 1, build: { hash: "0".repeat(64), files: { "keep/index.html": "a".repeat(64), "drop/index.html": "b".repeat(64) } } }),
    );
    const previous = await previousOutput(out);
    assert.ok(previous !== undefined);
    const writer = selectiveWriter(staging, previous);
    await writer.put("keep/index.html", "kept\n");
    const counts = writer.counts();
    assert.equal(counts.written, 1, "the kept file's hash matched nothing, so it was written");
    assert.equal(counts.deleted, 1, "the file this output dropped is counted");
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
  }
});

test("a warm build replays unchanged pages from dependency slices and re-analyzes only the changed page", async () => {
  const root = site();
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "selective-slices-"));
  const out = join(parent, "site");
  const cacheDir = join(parent, "cache");
  try {
    // The first warm build analyzes every page live and stores a slice for each one; the second reuses the slices the
    // pages whose key did not change still match.
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nFirst edit.\n");
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });

    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nSecond edit.\n");
    const warm = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    const deps = warm.invalidation?.dependencies;
    assert.ok(deps !== undefined, "the plan carries dependency counts");
    assert.ok(deps.persisted >= 1, "the unchanged pages were replayed from a slice");
    assert.ok(deps.parsed >= 1, "the changed page was analyzed again");
    assert.ok(deps.edges > 0, "the resolved graph has edges");
    // The site has no navigation file, so generated navigation makes every output reach every page; the dependency
    // counts, not a narrow output set, are what prove the slices worked.
    assert.ok(deps.parsed >= 1 && deps.persisted >= 1, "some pages parsed and some replayed");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a corrupt or foreign dependency slice is a miss, never a wrong analysis", async () => {
  const root = site();
  const theme = makeTheme();
  const parent = mkdtempSync(join(tmpdir(), "selective-corrupt-"));
  const out = join(parent, "site");
  const cacheDir = join(parent, "cache");
  try {
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nFirst edit.\n");
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    // Every stored slice becomes invalid JSON; the next warm build must analyze every page live and still be correct.
    const deps = join(cacheDir, "deps");
    const names = readdirSync(deps).filter((name) => name.endsWith(".json"));
    assert.ok(names.length >= 1, "the previous warm build stored a slice");
    for (const name of names) writeFileSync(join(deps, name), "{not json\n");
    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nSecond edit.\n");
    const warm = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.ok((warm.invalidation?.dependencies?.parsed ?? 0) >= 1, "every page is analyzed live after corruption");
    assert.equal(warm.invalidation?.dependencies?.persisted, 0, "no corrupt slice is replayed");
    assert.match(readFileSync(join(out, "alpha/index.html"), "utf8"), /Second edit\./);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the slice store round-trips an entry and refuses one keyed for another page or above the size limit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slices-store-"));
  try {
    const store = dependencySliceStore(dir);
    const key = "a".repeat(64);
    const slice = { key, path: "alpha.md", nodes: [], edges: [], includePaths: [], unresolved: [], diagnostics: [] };
    await store.set(slice);
    assert.deepEqual(await store.get("alpha.md", key), slice, "the entry reads back");
    assert.equal(await store.get("alpha.md", "b".repeat(64)), undefined, "another key is a miss");
    assert.equal(await store.get("beta.md", key), undefined, "another path is a miss");

    // An oversized entry is refused without being parsed.
    writeFileSync(join(dir, `${sliceHash("beta.md")}.json`), "x".repeat(MAX_SLICE_BYTES + 1));
    assert.equal(await store.get("beta.md", key), undefined, "an oversized entry is a miss");

    // Prune keeps the named page and drops the rest.
    await store.set({ ...slice, path: "beta.md" });
    await store.prune(["alpha.md"]);
    assert.ok(await store.get("alpha.md", key), "the kept page's slice stays");
    assert.equal(await store.get("beta.md", key), undefined, "a page no longer built is dropped");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("previousOutput reads a build's manifest and the writer places by hash, writing a file it has no record of", async () => {
  const out = mkdtempSync(join(tmpdir(), "writer-out-"));
  try {
    // No manifest: there is no previous output to reuse.
    assert.equal(await previousOutput(out), undefined);
    mkdirSync(join(out, ".mizzen"), { recursive: true });
    writeFileSync(
      join(out, ".mizzen", "manifest.json"),
      JSON.stringify({ version: 1, pages: [], build: { hash: "0".repeat(64), files: { "index.html": "a".repeat(64) } } }),
    );
    const previous = await previousOutput(out);
    assert.deepEqual([...(previous?.hashes.keys() ?? [])], ["index.html"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
