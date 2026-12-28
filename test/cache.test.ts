import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config/load.ts";
import type { Diagnostic } from "../src/contracts/index.ts";
import { version } from "../src/index.ts";
import { build } from "../src/pipeline/build.ts";
import { renderCache } from "../src/pipeline/render-cache.ts";
import {
  CACHE_FORMAT,
  cacheEntryState,
  cacheKey,
  restoreCache,
  writeCache,
  type CacheKeyOptions,
  type CacheMissReason,
} from "../src/pipeline/cache.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/docs-site", import.meta.url));

/** The render counter the test theme keeps on `globalThis`. */
type CacheGlobals = { cacheRenders?: number };

function renders(): number {
  return (globalThis as CacheGlobals).cacheRenders ?? 0;
}

function resetRenders(): void {
  (globalThis as CacheGlobals).cacheRenders = 0;
}

/** A temporary folder holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "cache-site-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A temporary folder for the output and the cache. */
function scratch(): { parent: string; out: string; cacheDir: string } {
  const parent = mkdtempSync(join(tmpdir(), "cache-out-"));
  return { parent, out: join(parent, "site"), cacheDir: join(parent, "cache") };
}

/** Every file under `dir` as path → bytes, so two builds can be compared byte for byte. */
function snapshot(dir: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    const abs = join(dir, rel);
    if (statSync(abs).isFile()) map.set(rel.split("\\").join("/"), readFileSync(abs, "latin1"));
  }
  return map;
}

/** The source of a minimal theme layout: it renders the site title, the navigation, and a marker, and counts renders. */
function layoutSource(marker: string): string {
  return `import { h } from "preact";
import type { Layout } from "@velella/mizzen/contracts";

const doc: Layout = (props) => {
  const globals = globalThis as { cacheRenders?: number };
  globals.cacheRenders = (globals.cacheRenders ?? 0) + 1;
  return h(
    "html",
    null,
    h(
      "body",
      null,
      h("pre", { id: "title" }, props.site.config.title),
      h("pre", { id: "nav" }, JSON.stringify(props.site.nav)),
      h("pre", { id: "marker" }, ${JSON.stringify(marker)}),
      h("div", { dangerouslySetInnerHTML: { __html: props.page.html } }),
    ),
  );
};

export default doc;
`;
}

/** A temporary theme whose one layout renders `marker`, so a theme change is visible in the output. */
function makeTheme(marker: string): string {
  const root = mkdtempSync(join(tmpdir(), "cache-theme-"));
  symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "layouts"), { recursive: true });
  writeFileSync(join(root, "src/index.ts"), 'export const theme = { name: "cache-test", folders: ["layouts"] };\n');
  writeFileSync(join(root, "layouts/doc.ts"), layoutSource(marker));
  return root;
}

/** The cache entry folders: the ones named after a key. */
function entries(cacheDir: string): string[] {
  if (!existsSync(cacheDir)) return [];
  return readdirSync(cacheDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[0-9a-f]{64}$/.test(entry.name))
    .map((entry) => join(cacheDir, entry.name));
}

test("a second build with no changes is a cache hit and writes identical bytes", async () => {
  const root = tree({
    "mizzen.yml": "title: Cache\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
  });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  try {
    resetRenders();
    const first = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    const cold = snapshot(out);
    assert.ok(renders() > 0, "the cold build rendered");

    // A timestamp change alone is not a content change.
    const later = new Date(Date.now() + 10_000);
    utimesSync(join(root, "index.md"), later, later);

    resetRenders();
    const second = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.equal(renders(), 0, "the cache hit skipped rendering every page");
    assert.deepEqual(second.files, first.files);
    assert.deepEqual(second.diagnostics, first.diagnostics);
    assert.deepEqual(snapshot(out), cold, "the cached build wrote the same bytes as the cold build");
    assert.equal(entries(cacheDir).length, 1, "the cache holds one entry");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a second build of fixtures/docs-site is a byte-identical cache hit", { timeout: 180_000 }, async () => {
  const parent = mkdtempSync(join(tmpdir(), "cache-docs-"));
  const cacheDir = join(parent, "cache");
  const out = (name: string): string => join(parent, name);
  const cached = (name: string) =>
    build({ root: FIXTURE, out: out(name), themeRoot: THEME, defaultLayout: "doc", cache: true, cacheDir });
  try {
    const first = await cached("first");
    const hit = await cached("hit");
    assert.equal(hit.renderedPages, 0, "the cache hit rendered no pages");
    assert.deepEqual(hit.files, first.files);
    assert.deepEqual(hit.diagnostics, first.diagnostics);
    assert.deepEqual(snapshot(out("hit")), snapshot(out("first")), "the cached build matches the cold build byte for byte");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("changing a page invalidates the cache, and the new output is written", async () => {
  const root = tree({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  try {
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.doesNotMatch(readFileSync(join(out, "index.html"), "utf8"), /Changed/);

    writeFileSync(join(root, "index.md"), "---\ntitle: Home\n---\n# Changed\n");
    resetRenders();
    const second = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.ok(renders() > 0, "the changed page was built again");
    assert.match(readFileSync(join(out, "index.html"), "utf8"), /Changed/);
    assert.ok(second.files.includes("index.html"));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("changing the config invalidates every page", async () => {
  const root = tree({
    "mizzen.yml": "title: Before\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
  });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  try {
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });

    writeFileSync(join(root, "mizzen.yml"), "title: After\n");
    resetRenders();
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.equal(renders(), 2, "the config change rebuilt every page");
    for (const page of ["index.html", "guide/a/index.html"]) {
      assert.match(readFileSync(join(out, page), "utf8"), /After/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("changing the navigation invalidates every page", async () => {
  const root = tree({
    "mizzen.yml": "title: Nav\n",
    "_data/navigation.yml": "main:\n  - title: Before\n    url: /\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
  });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  try {
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });

    writeFileSync(join(root, "_data/navigation.yml"), "main:\n  - title: After\n    url: /\n");
    resetRenders();
    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.equal(renders(), 2, "the navigation change rebuilt every page");
    for (const page of ["index.html", "guide/a/index.html"]) {
      assert.match(readFileSync(join(out, page), "utf8"), /After/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("changing the theme invalidates the build", async () => {
  const root = tree({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const first = makeTheme("before");
  const second = makeTheme("after");
  const { parent, out, cacheDir } = scratch();
  try {
    await build({ root, out, themeRoot: first, defaultLayout: "doc", cache: true, cacheDir });
    assert.match(readFileSync(join(out, "index.html"), "utf8"), /before/);

    resetRenders();
    await build({ root, out, themeRoot: second, defaultLayout: "doc", cache: true, cacheDir });
    assert.ok(renders() > 0, "the theme change rebuilt the page");
    assert.match(readFileSync(join(out, "index.html"), "utf8"), /after/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a corrupt or missing cache falls back to a cold build", async () => {
  const root = tree({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  try {
    const first = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    const cold = snapshot(out);

    // Corrupt one blob the entry names: its hash no longer matches the manifest, so the entry is not trusted.
    const [entry] = entries(cacheDir);
    assert.ok(entry !== undefined, "the cold build wrote an entry");
    const manifest = JSON.parse(readFileSync(join(entry, "manifest.json"), "utf8")) as { files: { path: string; sha256: string }[] };
    const html = manifest.files.find((file) => file.path === "index.html")!;
    writeFileSync(join(cacheDir, "artifacts", html.sha256), "not the built page\n");
    resetRenders();
    const afterCorrupt = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    // The whole-build entry is gone, but the per-page render cache is a separate, valid entry: the page may be reused
    // byte for byte. What matters is that the corrupt bytes never reach the output.
    assert.deepEqual(afterCorrupt.files, first.files);
    assert.deepEqual(snapshot(out), cold);

    // An entry written by an older format is never read, and the build replaces it.
    const manifestFile = join(entry, "manifest.json");
    const older = JSON.parse(readFileSync(manifestFile, "utf8")) as Record<string, unknown>;
    writeFileSync(manifestFile, JSON.stringify({ ...older, version: CACHE_FORMAT - 1 }));
    resetRenders();
    const afterOld = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    // Same split as above: the retired whole-build entry is not read, while a page render keyed by the current settings
    // may still be reused. The output must be identical either way.
    assert.deepEqual(afterOld.files, first.files);
    assert.deepEqual(snapshot(out), cold);

    // A missing cache is just a miss.
    rmSync(cacheDir, { recursive: true, force: true });
    resetRenders();
    const afterMissing = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir });
    assert.ok(renders() > 0, "a missing cache rebuilt the site");
    assert.deepEqual(afterMissing.files, first.files);
    assert.deepEqual(snapshot(out), cold);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the cache is off by default and lives under the site root when on", async () => {
  const root = tree({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme("one");
  const { parent, out } = scratch();
  try {
    await build({ root, out, themeRoot: theme, defaultLayout: "doc" });
    assert.equal(existsSync(join(root, ".mizzen")), false, "a build without `cache` writes no cache into the site");

    await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true });
    assert.equal(entries(join(root, ".mizzen/cache")).length, 1, "`cache: true` uses `<root>/.mizzen/cache`");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

/** A site, theme, and outputs tree with at least one of every input `cacheKey` hashes. */
function keyFixture(): { root: string; theme: string; outputs: string; options: CacheKeyOptions } {
  const root = tree({
    "mizzen.yml": "title: Cache\n",
    "index.md": "# Home\n",
    "_data/navigation.yml": "main:\n  - title: Home\n    url: /\n",
  });
  const theme = tree({ "src/index.ts": 'export const theme = { name: "cache" };\n' });
  const outputs = tree({ "html.ts": 'export const html = { name: "html", run: () => [] };\n' });
  return {
    root,
    theme,
    outputs,
    options: {
      root,
      sourceDir: root,
      config: loadConfig(root).config,
      themeRoot: theme,
      outputsDir: outputs,
      defaultLayout: "doc",
      themeFiles: ["styles.css"],
    },
  };
}

/** Removes a fixture folder. */
function clean(...dirs: string[]): void {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}

test("changing any declared input makes a new key", async () => {
  const { root, theme, outputs, options } = keyFixture();
  try {
    const base = await cacheKey(options);
    const differs = async (what: string, next: Partial<CacheKeyOptions> = {}): Promise<void> => {
      assert.notEqual(await cacheKey({ ...options, ...next }), base, `changing ${what} must miss`);
    };

    writeFileSync(join(root, "index.md"), "# Changed\n");
    await differs("page content");

    writeFileSync(join(root, "_data/navigation.yml"), "main:\n  - title: Changed\n    url: /\n");
    await differs("navigation");

    writeFileSync(join(root, "mizzen.yml"), "title: Changed\n");
    await differs("the config file", { config: loadConfig(root).config });

    writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "changed" };\n');
    await differs("a theme file");

    writeFileSync(join(outputs, "html.ts"), 'export const html = { name: "html", run: () => [1] };\n');
    await differs("an output file");

    await differs("defaultLayout", { defaultLayout: "other" });
    await differs("themeFiles", { themeFiles: ["other.css"] });
    await differs("the engine version", { engineVersion: "0.0.1" });
    await differs("the runtime version", { runtimeVersion: "some-other-runtime" });
  } finally {
    clean(root, theme, outputs);
  }
});

test("the resolved config is part of the key, not only its file", async () => {
  const first = tree({ "index.md": "# Home\n" });
  const second = tree({ "index.md": "# Home\n" });
  try {
    // Neither site has a config: both take their title from the site folder's name, so their output differs.
    const shared = { themeRoot: first, outputsDir: first, defaultLayout: "doc" };
    const a = await cacheKey({ ...shared, root: first, sourceDir: first, config: loadConfig(first).config });
    const b = await cacheKey({ ...shared, root: second, sourceDir: second, config: loadConfig(second).config });
    assert.notEqual(a, b);
  } finally {
    clean(first, second);
  }
});

test("equal inputs produce one deterministic key", async () => {
  const { root, theme, outputs, options } = keyFixture();
  try {
    const base = await cacheKey(options);
    assert.equal(await cacheKey(options), base, "the same inputs always give the same key");
    assert.equal(
      await cacheKey({ ...options, themeFiles: ["styles.css", "styles.css"] }),
      base,
      "a repeated theme file is one input",
    );
    assert.equal(await cacheKey({ ...options, engineVersion: version }), base, "the engine version defaults to the engine's");
    assert.equal(
      await cacheKey({ ...options, runtimeVersion: `${process.versions.node}/${process.versions.icu ?? ""}` }),
      base,
      "the runtime defaults to the running Node and ICU versions",
    );

    // A timestamp change alone is not a content change.
    const later = new Date(Date.now() + 10_000);
    utimesSync(join(root, "index.md"), later, later);
    assert.equal(await cacheKey(options), base);
  } finally {
    clean(root, theme, outputs);
  }
});

/** A finished build's output folder, and the entry `writeCache` records for it under a fixed key. */
async function entryFixture(cacheDir: string): Promise<{
  source: string;
  key: string;
  dir: string;
  files: string[];
  diagnostics: Diagnostic[];
}> {
  const source = tree({ "index.html": "<h1>Home</h1>\n", "assets/app.js": "console.log(1);\n" });
  const key = "a".repeat(64);
  const files = ["index.html", "assets/app.js"];
  const diagnostics: Diagnostic[] = [{ id: "test.one", severity: "warning", message: "One." }];
  await writeCache(cacheDir, key, source, files, diagnostics);
  return { source, key, dir: join(cacheDir, key), files, diagnostics };
}

test("restoreCache reports missing, corrupt, and incompatible entries and never copies bad output", async () => {
  const { parent, out, cacheDir } = scratch();
  let source: string | undefined;
  try {
    const key = "a".repeat(64);
    const reasons: CacheMissReason[] = [];
    const onMiss = (reason: CacheMissReason): void => {
      reasons.push(reason);
    };

    assert.equal(await restoreCache(cacheDir, key, out, { onMiss }), undefined);
    assert.deepEqual(reasons, ["missing"]);
    assert.equal(existsSync(out), false, "a miss writes nothing");

    const fixture = await entryFixture(cacheDir);
    source = fixture.source;
    const { dir, files, diagnostics } = fixture;
    const manifest = readFileSync(join(dir, "manifest.json"), "utf8");

    const hit = await restoreCache(cacheDir, key, out, { onMiss });
    assert.ok(hit !== undefined, "a valid entry is restored");
    assert.deepEqual(hit.files, [...files].sort());
    assert.deepEqual(hit.diagnostics, diagnostics);
    for (const file of files) {
      assert.deepEqual(readFileSync(join(hit.staging, file)), readFileSync(join(source, file)), `${file} is restored byte for byte`);
    }
    clean(hit.staging);
    assert.equal(existsSync(out), false, "a restore stages the output and leaves `out` alone");

    const expectMiss = async (reason: CacheMissReason): Promise<void> => {
      reasons.length = 0;
      assert.equal(await restoreCache(cacheDir, key, out, { onMiss }), undefined);
      assert.deepEqual(reasons, [reason]);
      assert.equal(existsSync(out), false);
    };

    writeFileSync(join(dir, "manifest.json"), "{ not json");
    await expectMiss("corrupt");

    // A manifest from an older format, and one written by another engine, are not read at all.
    const blob = JSON.parse(manifest) as { files: { path: string; sha256: string; bytes: number }[] };
    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify({ version: CACHE_FORMAT - 1, key, engine: version, files: blob.files, diagnostics }),
    );
    await expectMiss("incompatible");

    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify({ version: CACHE_FORMAT, key, engine: "0.0.0", files: blob.files, diagnostics }),
    );
    await expectMiss("incompatible");

    // Well-shaped but not what was written: the manifest checksum covers the diagnostics too.
    writeFileSync(join(dir, "manifest.json"), manifest.replace("One.", "Changed."));
    await expectMiss("corrupt");

    // A blob that is gone, and a blob that no longer matches its hash, are both a miss: the store is verified.
    writeFileSync(join(dir, "manifest.json"), manifest);
    const html = blob.files.find((file) => file.path === "index.html")!;
    rmSync(join(cacheDir, "artifacts", html.sha256));
    await expectMiss("corrupt");
    writeFileSync(join(cacheDir, "artifacts", html.sha256), "tampered\n");
    await expectMiss("corrupt");

    // A manifest that names a path with a control character is corrupt even when its checksum matches.
    const badFiles = blob.files.map((file) => (file.path === "index.html" ? { ...file, path: "docs/a\tb.html" } : file));
    const badPayload = { version: CACHE_FORMAT, key, engine: version, files: badFiles, diagnostics };
    const badChecksum = createHash("sha256").update(JSON.stringify(badPayload)).digest("hex");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ ...badPayload, checksum: badChecksum }));
    await expectMiss("corrupt");
    writeFileSync(join(dir, "manifest.json"), manifest);

    // A key that is not a key can name nothing.
    reasons.length = 0;
    assert.equal(await restoreCache(cacheDir, "../escape", out, { onMiss }), undefined);
    assert.deepEqual(reasons, ["missing"]);

    // A rewritten entry is reusable again.
    await writeCache(cacheDir, key, source, files, diagnostics);
    const again = await restoreCache(cacheDir, key, out);
    assert.deepEqual(again?.files, [...files].sort());
    if (again !== undefined) clean(again.staging);
    assert.deepEqual(readdirSync(cacheDir).sort(), [key, "artifacts"], "writing leaves one whole entry, the store, and no temporary folder");
  } finally {
    if (source !== undefined) clean(source);
    clean(parent);
  }
});

test("a file list that does not match the output writes no entry", async () => {
  const { parent, cacheDir } = scratch();
  const source = tree({ "index.html": "<h1>Home</h1>\n" });
  try {
    await writeCache(cacheDir, "b".repeat(64), source, ["index.html", "missing.html"], []);
    assert.equal(existsSync(cacheDir), false, "a partial build is never cached");
  } finally {
    clean(source, parent);
  }
});

test("a written entry names exactly the manifest's files, each blob holding the output's bytes", async () => {
  const { parent, cacheDir } = scratch();
  const source = tree({ "index.html": "<h1>Home</h1>\n", "assets/app.js": "console.log(1);\n", "assets/css/site.css": "body {}\n" });
  const key = "c".repeat(64);
  const files = ["index.html", "assets/app.js", "assets/css/site.css"];
  try {
    // Written out of order: the entry and its manifest must describe the sorted list.
    await writeCache(cacheDir, key, source, [...files].reverse(), []);
    const entry = join(cacheDir, key);
    const manifest = JSON.parse(readFileSync(join(entry, "manifest.json"), "utf8")) as {
      files: { path: string; sha256: string; bytes: number }[];
    };
    assert.deepEqual(manifest.files.map((file) => file.path), [...files].sort(), "the manifest lists exactly the output files, sorted");

    // Every file has a blob in the store, and no other blob does.
    const store = join(cacheDir, "artifacts");
    assert.deepEqual(readdirSync(store).sort(), [...new Set(manifest.files.map((file) => file.sha256))].sort(), "the store holds exactly the blobs the entry needs");

    for (const file of manifest.files) {
      const output = readFileSync(join(source, file.path));
      assert.deepEqual(readFileSync(join(store, file.sha256)), output, `${file.path} is stored byte for byte`);
      assert.equal(file.bytes, output.length, `${file.path} records its size`);
      assert.equal(file.sha256, createHash("sha256").update(output).digest("hex"), `${file.path}'s key is the hash of its bytes`);
    }
  } finally {
    clean(source, parent);
  }
});

test("a write prunes the blobs no retained entry names, so the store keeps only live content", async () => {
  const { parent, cacheDir } = scratch();
  const source = tree({ "index.html": "<h1>Home</h1>\n" });
  try {
    await writeCache(cacheDir, "1".repeat(64), source, ["index.html"], []);
    const live = new Set(readdirSync(join(cacheDir, "artifacts")));
    assert.equal(live.size, 1, "one blob is stored for one file");

    // An orphaned blob, as a writer that died after storing it but before publishing leaves behind.
    writeFileSync(join(cacheDir, "artifacts", "f".repeat(64)), "orphan\n");
    assert.equal(readdirSync(join(cacheDir, "artifacts")).length, 2, "the orphan is present before a prune");

    // The next write prunes: the entry's blob stays, the orphan goes.
    await writeCache(cacheDir, "2".repeat(64), source, ["index.html"], []);
    assert.deepEqual(readdirSync(join(cacheDir, "artifacts")).sort(), [...live].sort(), "only the blobs a retained entry names remain");
  } finally {
    clean(source, parent);
  }
});

test("a build that throws writes no whole-build entry", async () => {
  const root = tree({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const theme = makeTheme("one");
  writeFileSync(join(theme, "layouts/broken.ts"), 'const broken = () => {\n  throw new Error("boom");\n};\nexport default broken;\n');
  const { parent, out, cacheDir } = scratch();
  try {
    await assert.rejects(build({ root, out, themeRoot: theme, defaultLayout: "broken", cache: true, cacheDir }));
    assert.equal(entries(cacheDir).length, 0, "a build that threw wrote no whole-build entry");
  } finally {
    clean(root, theme, parent);
  }
});

test("changing a collection schema misses the cache, and the warm build matches a cold one", async () => {
  const root = tree({
    "mizzen.yml":
      "title: Data\nsource: docs\n" +
      "collections:\n  items:\n    source: data/items.yml\n    schema: schemas/items.json\n",
    "docs/index.md": "---\ntitle: Home\n---\n# Home\n",
    "data/items.yml": "- id: one\n  count: 2\n",
    "schemas/items.json": JSON.stringify({
      type: "object",
      properties: { id: { type: "string" }, count: { type: "integer" } },
    }),
  });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  const buildAt = (folder: string, cache = true) =>
    build({ root, out: join(parent, folder), themeRoot: theme, defaultLayout: "doc", ...(cache ? { cache: true, cacheDir } : {}) });
  try {
    const first = await buildAt("first");
    assert.equal(first.diagnostics.some((diagnostic) => diagnostic.id === "data.record-invalid"), false);
    const hit = await buildAt("hit");
    assert.deepEqual(hit.diagnostics, first.diagnostics, "the same schema is a cache hit");

    writeFileSync(
      join(root, "schemas/items.json"),
      JSON.stringify({
        type: "object",
        required: ["title"],
        properties: { id: { type: "string" }, title: { type: "string" }, count: { type: "integer" } },
      }),
    );
    const warm = await buildAt("warm");
    assert.ok(
      warm.diagnostics.some((diagnostic) => diagnostic.id === "data.record-invalid"),
      "a tightened schema is not answered by the entry the old schema wrote",
    );

    const cold = await buildAt("cold", false);
    assert.deepEqual(warm.diagnostics, cold.diagnostics, "the warm build reports what a cold build reports");
    assert.deepEqual(snapshot(join(parent, "warm")), snapshot(join(parent, "cold")), "and writes the same bytes");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(theme, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a collection history file is part of the key", async () => {
  const root = tree({
    "mizzen.yml": "title: Data\ncollections:\n  items:\n    source: data/items.yml\n",
    "data/items.yml": "- id: one\n",
    "data-changes/items.jsonl": '{"id":"a","type":"add","record":"one","date":"2026-01-01"}\n',
  });
  const theme = tree({ "src/index.ts": 'export const theme = { name: "cache" };\n' });
  try {
    const options: CacheKeyOptions = {
      root,
      sourceDir: root,
      config: loadConfig(root).config,
      themeRoot: theme,
      outputsDir: theme,
      defaultLayout: "doc",
    };
    const base = await cacheKey(options);
    writeFileSync(join(root, "data-changes/items.jsonl"), '{"id":"a","type":"add","record":"one","date":"2026-01-02"}\n');
    assert.notEqual(await cacheKey(options), base, "a history event is part of the key");
  } finally {
    clean(root, theme);
  }
});

test("a record URL lock is a cache input, so creating, changing, and corrupting it all miss", async () => {  const root = tree({
    "mizzen.yml": "title: Data\ncollections:\n  pages:\n    source: _data/pages.yml\n",
    "_data/pages.yml": "- id: a\n  name: Alpha\n",
    "_data/navigation.yml": "main:\n  - title: Home\n    url: /\n",
  });
  const theme = tree({ "src/index.ts": 'export const theme = { name: "cache" };\n' });
  const outputs = tree({ "html.ts": 'export const html = { name: "html", run: () => [] };\n' });
  const options = {
    root,
    sourceDir: root,
    config: loadConfig(root).config,
    themeRoot: theme,
    outputsDir: outputs,
    defaultLayout: "doc",
  };
  const lockPath = join(root, "urls.lock.json");
  const lock = (url: string): string =>
    `${JSON.stringify({ version: 1, collections: { pages: { a: { url, previous: [] } } } })}\n`;
  try {
    const missing = await cacheKey(options);
    writeFileSync(lockPath, lock("/pages/alpha/"));
    const created = await cacheKey(options);
    assert.notEqual(created, missing, "creating the lock misses");

    writeFileSync(lockPath, lock("/pages/other/"));
    const changed = await cacheKey(options);
    assert.notEqual(changed, created, "changing the lock misses");

    writeFileSync(lockPath, "{ not json\n");
    assert.notEqual(await cacheKey(options), changed, "corrupting the lock misses");

    rmSync(lockPath);
    assert.equal(await cacheKey(options), missing, "deleting it returns to the key of no lock");
  } finally {
    clean(root, theme, outputs);
  }
});

test("a URL lock change is never answered by an entry built before it", async () => {
  const lock = (url: string, previous: readonly string[] = []): string =>
    `${JSON.stringify({ version: 1, collections: { pages: { a: { url, previous } } } })}\n`;
  const root = tree({
    "mizzen.yml":
      "title: Data\n" +
      "collections:\n" +
      "  pages:\n" +
      "    source: _data/pages.yml\n" +
      "    template: _templates/page.md\n" +
      "    permalink: /pages/{name|slug}/\n",
    "_data/pages.yml": "- id: a\n  name: Beta\n",
    "_templates/page.md": "---\ntitle: \"{name}\"\nlayout: doc\n---\n# :field[name]\n",
    "urls.lock.json": lock("/pages/alpha/"),
  });
  const theme = makeTheme("one");
  const { parent, cacheDir } = scratch();
  const buildAt = (folder: string, extra: { updateUrls?: boolean; cache?: boolean } = {}) =>
    build({
      root,
      out: join(parent, folder),
      themeRoot: theme,
      defaultLayout: "doc",
      cache: extra.cache ?? true,
      cacheDir,
      ...(extra.updateUrls === true ? { updateUrls: true } : {}),
    });
  const redirectAt = (folder: string): string => join(parent, folder, "pages/alpha/index.html");
  try {
    // 1. A changed URL is an error, and no redirect is written.
    const first = await buildAt("first");
    assert.ok(first.diagnostics.some((diagnostic) => diagnostic.id === "urls.url-changed"));
    assert.equal(existsSync(redirectAt("first")), false);

    // 2. `--update-urls` accepts it, writes the lock, and writes the redirect.
    const updated = await buildAt("updated", { updateUrls: true });
    assert.equal(updated.diagnostics.some((diagnostic) => diagnostic.severity === "error"), false);
    const written = JSON.parse(readFileSync(join(root, "urls.lock.json"), "utf8")) as {
      collections: { pages: { a: { url: string; previous: string[] } } };
    };
    assert.deepEqual(written.collections.pages.a, { url: "/pages/beta/", previous: ["/pages/alpha/"] });
    assert.equal(existsSync(redirectAt("updated")), true);

    // 3. The ordinary build after it must not replay the entry from step 1: no old error, and the redirect stays.
    const after = await buildAt("after");
    assert.equal(after.diagnostics.some((diagnostic) => diagnostic.id === "urls.url-changed"), false);
    assert.match(readFileSync(redirectAt("after"), "utf8"), /\/pages\/beta\//);
    const cold = await buildAt("cold", { cache: false });
    assert.deepEqual(after.diagnostics, cold.diagnostics, "the warm build reports what a cold build reports");
    assert.deepEqual(snapshot(join(parent, "after")), snapshot(join(parent, "cold")), "and writes the same bytes");

    // 4. Changing the lock alone (the source is untouched) misses the entry that matched the old lock.
    writeFileSync(join(root, "urls.lock.json"), lock("/pages/beta/", ["/pages/alpha/", "/pages/older/"]));
    const changed = await buildAt("changed");
    assert.equal(existsSync(join(parent, "changed", "pages/older/index.html")), true, "the new earlier URL redirects");

    // 5. A corrupt lock is reported, never hidden behind a clean cached entry.
    writeFileSync(join(root, "urls.lock.json"), "{ not json\n");
    const corrupt = await buildAt("corrupt");
    assert.ok(corrupt.diagnostics.some((diagnostic) => diagnostic.id === "data.urls-lock-invalid"));
  } finally {
    clean(root, theme, parent);
  }
});

test("a block lock is a cache input, so creating and changing it both miss", async () => {
  const { root, theme, outputs, options } = keyFixture();
  const lock = (pages: Record<string, Record<string, number>>): string =>
    `${JSON.stringify({ version: 1, pages })}\n`;
  try {
    const missing = await cacheKey(options);
    writeFileSync(join(root, "blocks.lock.json"), lock({}));
    const created = await cacheKey(options);
    assert.notEqual(created, missing, "creating the lock misses");

    writeFileSync(join(root, "blocks.lock.json"), lock({ "index.md": { intro: 3 } }));
    assert.notEqual(await cacheKey(options), created, "changing the lock misses");
  } finally {
    clean(root, theme, outputs);
  }
});

test("updateBlocks disables the whole-build cache", async () => {
  const root = tree({ "mizzen.yml": "title: Cache\n", "index.md": "# Home\n" });
  const theme = makeTheme("one");
  const { parent, out, cacheDir } = scratch();
  try {
    const result = await build({
      root,
      out,
      themeRoot: theme,
      defaultLayout: "doc",
      cache: true,
      cacheDir,
      updateBlocks: true,
    });
    assert.deepEqual(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error"), []);
    assert.equal(entries(cacheDir).length, 0, "a build that writes the lock keeps no cache entry");
    assert.equal(existsSync(join(root, ".mizzen")), false);
  } finally {
    clean(root, theme, parent);
  }
});

test("cacheEntryState applies the same manifest checks as restoreCache", async () => {
  const { parent, cacheDir } = scratch();
  try {
    const { key, dir, diagnostics } = await entryFixture(cacheDir);
    assert.equal(await cacheEntryState(cacheDir, key), "valid");
    const blob = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {
      files: { path: string; sha256: string; bytes: number }[];
    };
    const manifest = (overrides: { engine?: string; files?: unknown; diagnostics?: unknown }): string => {
      const payload = {
        version: CACHE_FORMAT,
        key,
        engine: overrides.engine ?? version,
        files: overrides.files ?? blob.files,
        diagnostics: overrides.diagnostics ?? diagnostics,
      };
      return JSON.stringify({ ...payload, checksum: createHash("sha256").update(JSON.stringify(payload)).digest("hex") });
    };
    writeFileSync(join(dir, "manifest.json"), manifest({ engine: "0.2.13" }));
    assert.equal(await cacheEntryState(cacheDir, key), "incompatible", "another engine is incompatible");
    writeFileSync(join(dir, "manifest.json"), manifest({ files: [...blob.files, blob.files[0]!] }));
    assert.equal(await cacheEntryState(cacheDir, key), "corrupt", "duplicate paths are corrupt");
    writeFileSync(join(dir, "manifest.json"), manifest({ diagnostics: [{ id: "broken" }] }));
    assert.equal(await cacheEntryState(cacheDir, key), "corrupt", "malformed diagnostics are corrupt");
  } finally {
    clean(parent);
  }
});

test("the render cache keeps the families a page skipped and refuses a malformed list", async () => {
  const dir = mkdtempSync(join(tmpdir(), "render-cache-"));
  try {
    const key = "a".repeat(64);
    const cache = renderCache(dir);
    await cache.set(key, { html: "<p>x</p>", css: [], skipFontPreloads: ["geist"], diagnostics: [] });
    assert.deepEqual((await cache.get(key))?.skipFontPreloads, ["geist"]);
    writeFileSync(join(dir, `${key}.json`), JSON.stringify({ version: 2, html: "", css: [], skipFontPreloads: "Geist", diagnostics: [] }));
    assert.equal(await cache.get(key), undefined, "a string is not a list of families");
    writeFileSync(join(dir, `${key}.json`), JSON.stringify({ version: 1, html: "", css: [], diagnostics: [] }));
    assert.equal(await cache.get(key), undefined, "an entry from the previous format is not trusted");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
