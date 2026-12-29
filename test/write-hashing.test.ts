/**
 * Staging hashes and parallel writes (#2688, #2700): the selective writer records every file's SHA-256 and size while
 * its bytes are in memory, the content manifest can be omitted for a CLI build that does not need it, and a cache write
 * accepts those already-computed hashes without reading every file twice.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { build } from "../src/pipeline/build.ts";
import { writeCache } from "../src/pipeline/cache.ts";
import { contentManifestOf } from "../src/pipeline/contents.ts";
import { previousOutput, runLimited, selectiveWriter } from "../src/pipeline/writes.ts";

/** A temporary directory with `files` written under it. */
function tree(files: Readonly<Record<string, string | Uint8Array>>): string {
  const root = mkdtempSync(join(tmpdir(), "write-hashing-"));
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  return root;
}

function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

test("runLimited stops scheduling after a failure and waits for in-flight work", async () => {
  const started: number[] = [];
  let settle!: () => void;
  const gate = new Promise<void>((resolve) => {
    settle = resolve;
  });
  let secondFinished = false;
  const pending = runLimited([0, 1, 2, 3, 4], 2, async (item) => {
    started.push(item);
    if (item === 0) throw new Error("boom");
    await gate;
    secondFinished = true;
  });
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  await tick();
  assert.deepEqual(started, [0, 1], "no item is started after the failure");
  let rejected = false;
  void pending.catch(() => {
    rejected = true;
  });
  await tick();
  assert.equal(rejected, false, "runLimited waits for in-flight work before rejecting");
  settle();
  await assert.rejects(pending, /boom/);
  assert.equal(secondFinished, true, "in-flight work settled before the rejection");
  assert.deepEqual(started, [0, 1]);
});

test("a failed parallel write removes its hidden staging folder", async () => {
  const root = tree({ "mizzen.yml": "title: Failed\nurl: https://example.test\n", "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const themeRoot = tree({
    "src/index.ts": 'export const theme = { name: "failed", folders: ["layouts"] };\n',
    "layouts/doc.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
  });
  const outputs = tree({
    "package.json": JSON.stringify({ type: "module", name: "temp-outputs" }),
    "conflict.ts":
      'export const conflict = { name: "conflict", run() { const files = [{ path: "conflict", contents: "a" }, { path: "conflict/child.txt", contents: "b" }]; for (let i = 0; i < 40; i += 1) files.push({ path: `dir/file-${i}.txt`, contents: "x" }); return Promise.resolve(files); } };\n',
  });
  const parent = mkdtempSync(join(tmpdir(), "write-hashing-failed-"));
  const out = join(parent, "site");
  try {
    await assert.rejects(build({ root, out, themeRoot, defaultLayout: "doc", outputsDir: outputs }));
    assert.deepEqual(
      readdirSync(parent).filter((name) => name.startsWith(".")),
      [],
      "no hidden staging folder remains after a failed build",
    );
  } finally {
    for (const path of [root, themeRoot, outputs, parent]) rmSync(path, { recursive: true, force: true });
  }
});

test("the selective writer records sorted hashes and byte sizes, and overwrites keep one record", async () => {
  const staging = mkdtempSync(join(tmpdir(), "write-hashing-staging-"));
  try {
    const writer = selectiveWriter(staging, undefined);
    await writer.put("b.txt", "héllo\n");
    await writer.put("a.bin", new Uint8Array([0, 1, 2, 255]));
    await writer.put("b.txt", "changed\n");
    assert.deepEqual(
      writer.entries().map((entry) => entry.path),
      ["a.bin", "b.txt"],
      "entries are sorted by path",
    );
    assert.deepEqual(writer.entries(), [
      { path: "a.bin", sha256: sha256(new Uint8Array([0, 1, 2, 255])), bytes: 4 },
      { path: "b.txt", sha256: sha256("changed\n"), bytes: Buffer.byteLength("changed\n") },
    ]);
    assert.deepEqual(writer.counts(), { written: 2, reused: 0, deleted: 0 });
    assert.equal(readFileSync(join(staging, "b.txt"), "utf8"), "changed\n");
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
});

test("a reused file is still recorded by the writer, and the dropped count is unchanged", async () => {
  const parent = mkdtempSync(join(tmpdir(), "write-hashing-reuse-"));
  const previousRoot = join(parent, "previous");
  const staging = join(parent, "staging");
  try {
    mkdirSync(join(previousRoot, ".mizzen"), { recursive: true });
    writeFileSync(join(previousRoot, "same.txt"), "same\n");
    writeFileSync(
      join(previousRoot, ".mizzen", "manifest.json"),
      JSON.stringify({ version: 1, build: { hash: "0".repeat(64), files: { "same.txt": sha256("same\n") } } }),
    );
    const previous = await previousOutput(previousRoot);
    const writer = selectiveWriter(staging, previous);
    await writer.put("same.txt", "same\n");
    await writer.put("new.txt", "new\n");
    assert.deepEqual(writer.counts(), { written: 1, reused: 1, deleted: 0 });
    assert.deepEqual(writer.entries().map((entry) => entry.path), ["new.txt", "same.txt"]);
    assert.match(writer.entries().find((entry) => entry.path === "same.txt")!.sha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("contentManifestOf hashes many files in parallel and keeps the manifest sorted and byte-identical", async () => {
  const root = mkdtempSync(join(tmpdir(), "write-hashing-manifest-"));
  try {
    const paths: string[] = [];
    for (let index = 0; index < 64; index += 1) {
      const name = `dir-${String(index % 7)}/file-${String(63 - index).padStart(2, "0")}.txt`;
      const bytes = Buffer.from(`file ${index}\n`);
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), bytes);
      paths.push(name);
    }
    const manifest = await contentManifestOf({ root, files: [...paths].reverse() });
    const expected = [...paths]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((path) => ({ path, sha256: sha256(readFileSync(join(root, path))), bytes: statSync(join(root, path)).size }));
    assert.deepEqual(manifest.files, expected);
    assert.equal(manifest.store.blobs, new Set(expected.map((file) => file.sha256)).size);
    assert.deepEqual((await contentManifestOf({ root, files: [] })).files, [], "an empty build has an empty manifest");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("build with contents:false omits the manifest while the default API keeps it, byte-identical", async () => {
  const root = tree({
    "mizzen.yml": "title: Hashing\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide.md": "---\ntitle: Guide\n---\n# Guide\n",
  });
  const theme = tree({
    "src/index.ts": 'export const theme = { name: "hashing", folders: ["layouts"] };\n',
    "layouts/doc.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
  });
  const parent = mkdtempSync(join(tmpdir(), "write-hashing-build-"));
  try {
    const normal = await build({ root, out: join(parent, "normal"), themeRoot: theme, defaultLayout: "doc" });
    const without = await build({ root, out: join(parent, "without"), themeRoot: theme, defaultLayout: "doc", contents: false });
    assert.equal("contents" in without, false, "contents:false returns no manifest property");
    assert.deepEqual(without.files, normal.files);
    assert.deepEqual(without.diagnostics, normal.diagnostics);
    for (const file of normal.files) {
      assert.deepEqual(readFileSync(join(parent, "without", file)), readFileSync(join(parent, "normal", file)), file);
    }
    for (const file of normal.contents.files) {
      assert.equal(file.sha256, sha256(readFileSync(join(parent, "normal", file.path))), file.path);
      assert.equal(file.bytes, statSync(join(parent, "normal", file.path)).size, file.path);
    }
  } finally {
    for (const path of [root, theme, parent]) rmSync(path, { recursive: true, force: true });
  }
});

test("writeCache accepts staging hashes and produces the same entry and store counts as a read-based write", async () => {
  const parent = mkdtempSync(join(tmpdir(), "write-hashing-cache-"));
  const source = tree({ "a.txt": "a\n", "b.txt": "b\n", "copy.txt": "a\n" });
  try {
    const files = ["a.txt", "b.txt", "copy.txt"];
    const entries = files.map((path) => {
      const bytes = readFileSync(join(source, path));
      return { path, sha256: sha256(bytes), bytes: bytes.length };
    });
    const key = "1".repeat(64);
    const direct = await writeCache(join(parent, "direct"), key, source, files, []);
    const precomputed = await writeCache(join(parent, "precomputed"), key, source, files, [], entries);
    assert.ok(direct !== undefined && precomputed !== undefined);
    assert.deepEqual(precomputed.contents, direct.contents);
    assert.deepEqual(precomputed.store, direct.store);
    assert.equal(precomputed.store.blobs, 2, "two distinct blobs for three files");
    assert.equal(precomputed.store.stored, 2);
    for (const file of precomputed.contents) {
      assert.equal(existsSync(join(parent, "precomputed", "artifacts", file.sha256)), true);
    }
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});
