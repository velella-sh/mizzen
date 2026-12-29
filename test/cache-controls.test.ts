/**
 * Cache controls (#2687, #2699): `--no-cache`/`MIZZEN_CACHE=0` turn every cache off without changing output, selective
 * cache kinds keep only the named stores, and the size cap prunes old entries while never deleting the live entry or a
 * blob it still names. The CLI precedence is flag over environment over the default.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Diagnostic } from "../src/contracts/index.ts";
import { build } from "../src/pipeline/build.ts";
import { CACHE_KINDS, parseCacheKinds, resolveCacheControls } from "../src/pipeline/cache-controls.ts";
import { pruneCacheToBytes } from "../src/pipeline/cache-size.ts";
import { cacheEntryState, writeCache } from "../src/pipeline/cache.ts";
import { outputBuildOf, outputCacheDirFor, outputCacheKindsOf, outputViewOf } from "../src/pipeline/output-cache.ts";

const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));

/** A temporary directory with `files` written under it. */
function tree(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "cache-controls-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A minimal theme whose doc layout renders the page body. */
function theme(): string {
  return tree({
    "src/index.ts": 'export const theme = { name: "controls", folders: ["layouts"] };\n',
    "layouts/doc.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
  });
}

/** A small site with two docs and config, suitable for cache tests. */
function site(): string {
  return tree({
    "mizzen.yml": "title: Controls\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n\nSee [Alpha](alpha.md).\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
  });
}

/** Every regular file under `dir` as relative path → bytes. */
function snapshot(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    const abs = join(dir, rel);
    try {
      if (statSync(abs).isFile()) files.set(rel.split("\\").join("/"), readFileSync(abs).toString("latin1"));
    } catch {
      // A directory entry is not a file.
    }
  }
  return files;
}

/** Total bytes of every file under `dir`. */
function bytesUnder(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
    const abs = join(dir, rel);
    try {
      const info = statSync(abs);
      if (info.isFile()) total += info.size;
    } catch {
      // Skip vanished entries.
    }
  }
  return total;
}

/** An environment with the cache variables removed, then `overrides` applied. */
function cleanEnv(overrides: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ["MIZZEN_CACHE", "MIZZEN_CACHE_KINDS", "MIZZEN_CACHE_MAX_BYTES"]) delete env[key];
  return { ...env, ...overrides };
}

/** Runs the CLI build with `args` and `env`. */
function cli(root: string, out: string, themeRoot: string, args: readonly string[] = [], env: NodeJS.ProcessEnv = cleanEnv()) {
  return spawnSync(process.execPath, [BIN, "build", root, "--out", out, "--theme", themeRoot, ...args], {
    encoding: "utf8",
    env,
  });
}

test("cache controls resolve flag over environment over default", () => {
  assert.deepEqual(resolveCacheControls({}, {}), { cache: true, cacheKinds: [...CACHE_KINDS] });
  assert.equal((resolveCacheControls({ noCache: true }, { MIZZEN_CACHE: "1" }) as { cache: boolean }).cache, false);
  assert.equal((resolveCacheControls({}, { MIZZEN_CACHE: "0" }) as { cache: boolean }).cache, false);
  assert.equal(
    (resolveCacheControls({ noCache: true }, { MIZZEN_CACHE_KINDS: "bogus", MIZZEN_CACHE_MAX_BYTES: "bad" }) as { cache: boolean }).cache,
    false,
    "cache-off skips the unused environment controls",
  );
  assert.equal((resolveCacheControls({}, { MIZZEN_CACHE: "0", MIZZEN_CACHE_KINDS: "bogus" }) as { cache: boolean }).cache, false);
  assert.deepEqual((resolveCacheControls({ kinds: ["render"] }, { MIZZEN_CACHE_KINDS: "social" }) as { cacheKinds: readonly string[] }).cacheKinds, ["render"]);
  assert.deepEqual((resolveCacheControls({}, { MIZZEN_CACHE_KINDS: "render,social" }) as { cacheKinds: readonly string[] }).cacheKinds, ["render", "social"]);
  assert.equal((resolveCacheControls({ maxBytes: 12 }, { MIZZEN_CACHE_MAX_BYTES: "99" }) as { cacheMaxBytes: number }).cacheMaxBytes, 12);
  assert.equal((resolveCacheControls({}, { MIZZEN_CACHE_MAX_BYTES: "1234" }) as { cacheMaxBytes: number }).cacheMaxBytes, 1234);
  assert.match(resolveCacheControls({}, { MIZZEN_CACHE: "maybe" }) as string, /MIZZEN_CACHE/);
  assert.match(resolveCacheControls({}, { MIZZEN_CACHE_KINDS: "nope" }) as string, /MIZZEN_CACHE_KINDS/);
  assert.match(resolveCacheControls({}, { MIZZEN_CACHE_MAX_BYTES: "-1" }) as string, /MIZZEN_CACHE_MAX_BYTES/);
  assert.deepEqual(parseCacheKinds("all").kinds, [...CACHE_KINDS]);
  assert.match(parseCacheKinds("render,all").error ?? "", /all alone/);
  assert.match(parseCacheKinds("").error ?? "", /at least one/);
});

test("an output view keeps cacheDir only for selected kinds, including across worker copies", () => {
  const build = outputBuildOf({ root: "/site", workers: 3, themeRoot: "/theme", cacheRoot: "/cache", kinds: ["render"] });
  const cloned = { ...build, workers: 1 };
  const kinds = outputCacheKindsOf(build);
  assert.equal(outputCacheDirFor(build, "search"), undefined);
  assert.equal(outputCacheDirFor(build, "render"), "/cache");
  assert.equal(outputViewOf(cloned, "search", 1, kinds).cacheDir, undefined);
  assert.equal(outputViewOf(cloned, "social-images", 1, kinds).cacheDir, undefined);
  assert.equal(outputViewOf(cloned, "custom-output", 2, kinds).cacheDir, "/cache");
  assert.equal(outputViewOf(cloned, "custom-output", 2, kinds).workers, 2);
  const searchOnly = outputBuildOf({ root: "/site", workers: 3, themeRoot: "/theme", cacheRoot: "/cache", kinds: ["search"] });
  assert.equal(outputViewOf({ ...searchOnly, workers: 1 }, "search", 1, outputCacheKindsOf(searchOnly)).cacheDir, "/cache");
  assert.equal(outputViewOf({ ...searchOnly, workers: 1 }, "social-images", 1, outputCacheKindsOf(searchOnly)).cacheDir, undefined);
});

test("--no-cache and MIZZEN_CACHE=0 create no cache and give byte-identical output", () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "cache-controls-cli-"));
  const out = (name: string): string => join(parent, name);
  try {
    const plain = cli(root, out("plain"), themeRoot, [], cleanEnv({ MIZZEN_CACHE: "1" }));
    assert.equal(plain.status, 0, plain.stderr || plain.stdout);
    assert.ok(existsSync(join(root, ".mizzen", "cache")), "the default build cached");
    const expected = snapshot(out("plain"));
    rmSync(join(root, ".mizzen"), { recursive: true, force: true });

    const flag = cli(root, out("flag"), themeRoot, ["--no-cache"], cleanEnv({ MIZZEN_CACHE: "1" }));
    assert.equal(flag.status, 0, flag.stderr || flag.stdout);
    assert.equal(existsSync(join(root, ".mizzen", "cache")), false, "--no-cache wins over MIZZEN_CACHE=1");
    assert.equal(existsSync(join(root, ".mizzen", "search-index.json")), true, "--no-cache still writes the documented search index");
    assert.deepEqual(snapshot(out("flag")), expected, "the flag build writes the same bytes");

    rmSync(join(root, ".mizzen"), { recursive: true, force: true });
    const env = cli(root, out("env"), themeRoot, [], cleanEnv({ MIZZEN_CACHE: "0" }));
    assert.equal(env.status, 0, env.stderr || env.stdout);
    assert.equal(existsSync(join(root, ".mizzen", "cache")), false, "MIZZEN_CACHE=0 creates no cache");
    assert.equal(existsSync(join(root, ".mizzen", "search-index.json")), true, "MIZZEN_CACHE=0 still writes the search index");
    assert.deepEqual(snapshot(out("env")), expected, "the env build writes the same bytes");
    assert.equal(env.stdout, plain.stdout, "diagnostics are unchanged");

    rmSync(join(root, ".mizzen"), { recursive: true, force: true });
    const kindsEnv = cli(root, out("kinds-env"), themeRoot, [], cleanEnv({ MIZZEN_CACHE_KINDS: "render" }));
    assert.equal(kindsEnv.status, 0, kindsEnv.stderr || kindsEnv.stdout);
    assert.deepEqual(readdirSync(join(root, ".mizzen", "cache")), ["render"], "MIZZEN_CACHE_KINDS keeps only the chosen kind");
    assert.deepEqual(snapshot(out("kinds-env")), expected);

    rmSync(join(root, ".mizzen"), { recursive: true, force: true });
    const combined = cli(root, out("combined"), themeRoot, ["--no-cache", "--cache-kinds", "render", "--cache-max-bytes", "1"], cleanEnv({ MIZZEN_CACHE: "0", MIZZEN_CACHE_KINDS: "social" }));
    assert.equal(combined.status, 0, combined.stderr || combined.stdout);
    assert.equal(existsSync(join(root, ".mizzen", "cache")), false, "--no-cache wins over cache kinds and the cap");
    assert.deepEqual(snapshot(out("combined")), expected);

    const invalid = cli(root, out("invalid"), themeRoot, [], cleanEnv({ MIZZEN_CACHE: "maybe" }));
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /MIZZEN_CACHE/);
    const badKind = cli(root, out("bad-kind"), themeRoot, ["--cache-kinds", "nope"]);
    assert.equal(badKind.status, 2);
    assert.match(badKind.stderr, /--cache-kinds/);
    const badMax = cli(root, out("bad-max"), themeRoot, ["--cache-max-bytes", "1.5"]);
    assert.equal(badMax.status, 2);
    assert.match(badMax.stderr, /--cache-max-bytes/);
  } finally {
    for (const path of [root, themeRoot, parent]) rmSync(path, { recursive: true, force: true });
  }
});

test("selective cache kinds keep only the named stores and leave output byte-identical", async () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "cache-controls-kinds-"));
  const clean = join(parent, "clean");
  try {
    const cold = await build({ root, out: clean, themeRoot, defaultLayout: "doc" });
    const cleanFiles = snapshot(clean);

    const renderCache = join(parent, "render-cache");
    const rendered = await build({ root, out: join(parent, "render-1"), themeRoot, defaultLayout: "doc", cache: true, cacheDir: renderCache, cacheKinds: ["render"] });
    assert.deepEqual(readdirSync(renderCache), ["render"], "only the render cache directory was created");
    assert.deepEqual(rendered.diagnostics, cold.diagnostics);
    assert.deepEqual(snapshot(join(parent, "render-1")), cleanFiles);
    const warm = await build({
      root,
      out: join(parent, "render-2"),
      themeRoot,
      defaultLayout: "doc",
      cache: true,
      cacheDir: renderCache,
      cacheKinds: ["render"],
    });
    assert.ok(warm.cachedPages >= 1, "the selected render cache answered the second build");
    assert.deepEqual(snapshot(join(parent, "render-2")), cleanFiles);

    const buildCache = join(parent, "build-cache");
    await build({ root, out: join(parent, "build-1"), themeRoot, defaultLayout: "doc", cache: true, cacheDir: buildCache, cacheKinds: ["build"] });
    assert.equal(existsSync(join(root, ".mizzen", "search-index.json")), true, "the search index stays a build product outside the cache");
    const dirs = readdirSync(buildCache);
    assert.ok(dirs.includes("artifacts"), "the selected whole-build cache stored blobs");
    assert.ok(dirs.some((name) => /^[0-9a-f]{64}$/.test(name)), "the selected whole-build cache stored an entry");
    for (const forbidden of ["render", "pages", "search", "social-images", "deps"]) {
      assert.equal(dirs.includes(forbidden), false, `${forbidden} cache was not created`);
    }
    const indexText = readFileSync(join(root, ".mizzen", "search-index.json"), "utf8");
    rmSync(join(root, ".mizzen", "search-index.json"));
    const hit = await build({
      root,
      out: join(parent, "build-2"),
      themeRoot,
      defaultLayout: "doc",
      cache: true,
      cacheDir: buildCache,
      cacheKinds: ["build"],
    });
    assert.equal(hit.renderedPages, 0, "the second whole-build cache hit rendered nothing");
    assert.equal(readFileSync(join(root, ".mizzen", "search-index.json"), "utf8"), indexText, "a cache hit restores the search index");
    assert.deepEqual(snapshot(join(parent, "build-2")), cleanFiles);

    await assert.rejects(build({ root, out: join(parent, "bad"), themeRoot, defaultLayout: "doc", cache: true, cacheKinds: ["nope" as never] }), /unknown cache kind/);
  } finally {
    for (const path of [root, themeRoot, parent]) rmSync(path, { recursive: true, force: true });
  }
});

test("a cache entry without a matching search index is a miss and the rebuild restores it", async () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "cache-controls-index-"));
  const cacheDir = join(parent, "cache");
  const options = { root, themeRoot, defaultLayout: "doc", cache: true, cacheDir, cacheKinds: ["build" as const] };
  try {
    await build({ ...options, out: join(parent, "cold") });
    const indexText = readFileSync(join(root, ".mizzen", "search-index.json"), "utf8");
    const key = readdirSync(cacheDir).find((name) => /^[0-9a-f]{64}$/.test(name))!;
    const manifest = JSON.parse(readFileSync(join(cacheDir, key, "manifest.json"), "utf8")) as {
      files: { path: string }[];
      diagnostics: Diagnostic[];
    };

    // An entry written without the index (an older engine or a direct writeCache call) must not answer a hit.
    rmSync(join(cacheDir, key), { recursive: true, force: true });
    rmSync(join(root, ".mizzen", "search-index.json"));
    const seeded = await writeCache(cacheDir, key, join(parent, "cold"), manifest.files.map((file) => file.path), manifest.diagnostics);
    assert.ok(seeded !== undefined, "the index-less entry was seeded");
    const rebuilt = await build({ ...options, out: join(parent, "rebuilt") });
    assert.ok(rebuilt.renderedPages > 0, "an entry without the search index is a miss");
    assert.equal(readFileSync(join(root, ".mizzen", "search-index.json"), "utf8"), indexText, "the rebuild writes the index");

    // A stored index whose bytes no longer match its manifest is corruption, not a hit.
    writeFileSync(join(cacheDir, key, "search-index.json"), "tampered");
    assert.equal(await cacheEntryState(cacheDir, key), "corrupt");
    rmSync(join(root, ".mizzen", "search-index.json"));
    const repaired = await build({ ...options, out: join(parent, "repaired") });
    assert.ok(repaired.renderedPages > 0, "an entry with a tampered index is a miss");
    assert.equal(readFileSync(join(root, ".mizzen", "search-index.json"), "utf8"), indexText, "the repair writes the index");
  } finally {
    for (const path of [root, themeRoot, parent]) rmSync(path, { recursive: true, force: true });
  }
});

test("the size cap prunes old entries while preserving the live entry and its blobs", async () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "cache-controls-cap-"));
  const cacheDir = join(parent, "cache");
  try {
    await build({ root, out: join(parent, "one"), themeRoot, defaultLayout: "doc", cache: true, cacheDir, cacheKinds: ["build"] });
    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nChanged body.\n");
    const second = await build({ root, out: join(parent, "two"), themeRoot, defaultLayout: "doc", cache: true, cacheDir, cacheKinds: ["build"] });
    const entries = readdirSync(cacheDir).filter((name) => /^[0-9a-f]{64}$/.test(name));
    assert.equal(entries.length, 2, "two distinct builds left two entries before pruning");
    const currentHash = second.contents.files.find((file) => file.path === "alpha/index.html")!.sha256;
    const current = entries.sort().find((name) => {
      const manifest = JSON.parse(readFileSync(join(cacheDir, name, "manifest.json"), "utf8")) as { files: { sha256: string }[] };
      return manifest.files.some((file) => file.sha256 === currentHash);
    });
    assert.ok(current);
    const other = entries.find((name) => name !== current)!;
    const manifest = JSON.parse(readFileSync(join(cacheDir, current, "manifest.json"), "utf8")) as { files: { sha256: string }[] };
    const liveBlobs = [...new Set(manifest.files.map((file) => file.sha256))];
    const liveSize =
      bytesUnder(join(cacheDir, current)) + liveBlobs.reduce((sum, blob) => sum + statSync(join(cacheDir, "artifacts", blob)).size, 0);
    const maxBytes = liveSize + 1;
    assert.ok(bytesUnder(cacheDir) > maxBytes, "the cache starts over its cap");

    const pruned = await build({
      root,
      out: join(parent, "three"),
      themeRoot,
      defaultLayout: "doc",
      cache: true,
      cacheDir,
      cacheKinds: ["build"],
      cacheMaxBytes: maxBytes,
    });
    assert.equal(pruned.renderedPages, 0, "the capped build was still a cache hit");
    assert.equal(existsSync(join(cacheDir, other)), false, "the old entry was evicted");
    assert.equal(existsSync(join(cacheDir, current)), true, "the live entry survived");
    for (const blob of liveBlobs) assert.equal(existsSync(join(cacheDir, "artifacts", blob)), true, `live blob ${blob} survived`);
    assert.ok(bytesUnder(cacheDir) <= maxBytes, "the cache is at or below its cap");

    // A cap smaller than the live set keeps the live entry and blobs instead of corrupting them.
    const tinyCache = join(parent, "tiny-cache");
    await build({ root, out: join(parent, "tiny-1"), themeRoot, defaultLayout: "doc", cache: true, cacheDir: tinyCache, cacheKinds: ["build"] });
    await build({ root, out: join(parent, "tiny-2"), themeRoot, defaultLayout: "doc", cache: true, cacheDir: tinyCache, cacheKinds: ["build"], cacheMaxBytes: 0 });
    const tinyEntries = readdirSync(tinyCache).filter((name) => /^[0-9a-f]{64}$/.test(name));
    assert.equal(tinyEntries.length, 1, "a tiny cap keeps the single live entry");
    const tinyManifest = JSON.parse(readFileSync(join(tinyCache, tinyEntries[0]!, "manifest.json"), "utf8")) as { files: { sha256: string }[] };
    for (const blob of new Set(tinyManifest.files.map((file) => file.sha256))) {
      assert.equal(existsSync(join(tinyCache, "artifacts", blob)), true, "a live blob is never removed");
    }
  } finally {
    for (const path of [root, themeRoot, parent]) rmSync(path, { recursive: true, force: true });
  }
});

test("size pruning keeps the protected render folder and live entry, and drops every other old kind as a unit", async () => {
  const root = mkdtempSync(join(tmpdir(), "cache-controls-size-"));
  const keepKey = "1".repeat(64);
  const oldKey = "2".repeat(64);
  const keepBlob = "a".repeat(64);
  const oldBlob = "b".repeat(64);
  const orphanBlob = "c".repeat(64);
  const put = (rel: string, text: string, old = true): void => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
    if (old) utimesSync(abs, new Date(1000), new Date(1000));
  };
  try {
    put(`artifacts/${keepBlob}`, "live-blob");
    put(`artifacts/${oldBlob}`, "old-blob");
    put(`artifacts/${orphanBlob}`, "orphan");
    put(`${keepKey}/manifest.json`, "");
    utimesSync(join(root, keepKey, "manifest.json"), new Date(2000), new Date(2000));
    put(`${oldKey}/manifest.json`, "");
    // Manifest blobs are read separately after the files exist.
    writeFileSync(
      join(root, keepKey, "manifest.json"),
      JSON.stringify({ files: [{ path: "a", sha256: keepBlob, bytes: 9 }] }),
    );
    writeFileSync(
      join(root, oldKey, "manifest.json"),
      JSON.stringify({ files: [{ path: "b", sha256: oldBlob, bytes: 8 }] }),
    );
    put("render/settings-live/page.json", "live-render");
    put("render/.tmp-live/page.json", "staging-render");
    put("render/settings-old/page.json", "old-render");
    put("search/.tmp-live/part", "staging-search");
    put("search/digest/part", "old-search");
    put("social-images/ab/key.png", "png");
    put("social-images/ab/key.json", "[]");
    put("pages/entry.json", "old-page");
    put("deps/entry.json", "old-deps");
    put("examples/entry.json", "old-examples");
    const liveSize =
      bytesUnder(join(root, keepKey)) +
      Buffer.byteLength("live-blob") +
      bytesUnder(join(root, "render", "settings-live")) +
      bytesUnder(join(root, "render", ".tmp-live")) +
      bytesUnder(join(root, "search", ".tmp-live"));
    await pruneCacheToBytes(root, liveSize, { keepKey, keepPaths: ["render/settings-live"] });
    assert.equal(existsSync(join(root, keepKey)), true, "the live entry stays");
    assert.equal(existsSync(join(root, "artifacts", keepBlob)), true, "the live blob stays");
    assert.equal(existsSync(join(root, "render", "settings-live")), true, "the protected render folder stays");
    assert.equal(existsSync(join(root, "render", ".tmp-live")), true, "a concurrent render staging folder is never pruned");
    assert.equal(existsSync(join(root, "search", ".tmp-live")), true, "a concurrent Pagefind staging folder is never pruned");
    for (const dead of [
      oldKey,
      `artifacts/${oldBlob}`,
      `artifacts/${orphanBlob}`,
      "render/settings-old",
      "search/digest",
      "social-images/ab",
      "pages/entry.json",
      "deps/entry.json",
      "examples/entry.json",
    ]) {
      assert.equal(existsSync(join(root, dead)), false, `${dead} was pruned`);
    }
    assert.ok(bytesUnder(root) <= liveSize);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("corrupt or partial selected cache entries are misses and never change the output", async () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "cache-controls-corrupt-"));
  const cacheDir = join(parent, "cache");
  try {
    const clean = await build({ root, out: join(parent, "clean"), themeRoot, defaultLayout: "doc" });
    const cleanFiles = snapshot(join(parent, "clean"));
    await build({ root, out: join(parent, "first"), themeRoot, defaultLayout: "doc", cache: true, cacheDir, cacheKinds: ["render", "search"] });
    const renderRoot = join(cacheDir, "render");
    for (const settings of readdirSync(renderRoot)) {
      for (const name of readdirSync(join(renderRoot, settings))) {
        if (name.endsWith(".json")) writeFileSync(join(renderRoot, settings, name), "{ not cache json");
      }
    }
    const searchRoot = join(cacheDir, "search");
    if (existsSync(searchRoot)) {
      for (const name of readdirSync(searchRoot)) {
        const path = join(searchRoot, name);
        if (statSync(path).isDirectory()) rmSync(path, { recursive: true, force: true });
      }
      mkdirSync(join(searchRoot, ".tmp-partial"), { recursive: true });
      writeFileSync(join(searchRoot, ".tmp-partial", "half"), "partial");
    }
    const rebuilt = await build({
      root,
      out: join(parent, "rebuilt"),
      themeRoot,
      defaultLayout: "doc",
      cache: true,
      cacheDir,
      cacheKinds: ["render", "search"],
    });
    assert.deepEqual(rebuilt.diagnostics, clean.diagnostics);
    assert.deepEqual(snapshot(join(parent, "rebuilt")), cleanFiles, "a corrupt or partial cache entry still writes the same bytes");
  } finally {
    for (const path of [root, themeRoot, parent]) rmSync(path, { recursive: true, force: true });
  }
});
