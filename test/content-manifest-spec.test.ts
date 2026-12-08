/**
 * The Content-Addressed Artifact Storage contract (#2139, #2140), checked against the fixtures the implementation and
 * the installed case read. A cold build stores every blob and links nothing; a warm build of the same input reuses every
 * blob and links every file, so the two agree on `files` and differ on `store`. The invalid fixture pins one positioned
 * problem for every shape this version refuses. The valid fixtures are also validated against the published JSON schema,
 * so a schema the package ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { CONTENT_MANIFEST_VERSION } from "../src/contracts/version.ts";
import type { ContentManifest } from "../src/contracts/content-manifest.ts";
import {
  contentManifestOf,
  isContentPath,
  parseContentManifest,
  serializeContentManifest,
  sha256Of,
} from "../src/pipeline/contents.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/artifact-store/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly manifest: boolean;
  readonly files?: readonly string[];
  readonly store?: Readonly<Record<string, number>>;
  readonly codes?: readonly string[];
  readonly paths?: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in manifest as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the contract version and the cases the reader checks", () => {
  assert.equal(EXPECTED.version, CONTENT_MANIFEST_VERSION);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["cold", "warm", "invalid"]);
});

test("the published schema accepts both valid manifests and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/content-manifest.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.manifest)) {
    const manifest = fixture(entry.input);
    assert.equal(validate(manifest), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("contents-invalid.json")), false, "the schema refuses the invalid manifest");
});

test("a cold and a warm manifest agree on files and differ only on the store", () => {
  const cold = parseContentManifest(fixture("contents-cold.json")).manifest as ContentManifest;
  const warm = parseContentManifest(fixture("contents-warm.json")).manifest as ContentManifest;
  assert.deepEqual(cold.files, warm.files, "files are content, so the two runs agree");
  assert.deepEqual(cold.files.map((file) => file.path), [...cold.files.map((file) => file.path)].sort(), "files are sorted by path");
  assert.deepEqual(cold.store, { blobs: 4, stored: 4, reused: 0, linked: 0, copied: 0 }, "a cold run stores every blob");
  assert.deepEqual(warm.store, { blobs: 4, stored: 0, reused: 4, linked: 4, copied: 0 }, "a warm run reuses and links every blob");
});

test("each valid fixture parses to exactly the manifest it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.manifest)) {
    const parsed = parseContentManifest(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const manifest = parsed.manifest as ContentManifest;
    assert.equal(manifest.version, CONTENT_MANIFEST_VERSION);
    assert.deepEqual(manifest.files.map((file) => file.path), entry.files, `${entry.input}: files`);
    assert.deepEqual(manifest.store, entry.store, `${entry.input}: store`);
    for (const file of manifest.files) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.path} names a SHA-256`);
      assert.ok(file.bytes >= 0, `${file.path} names a size`);
      assert.ok(isContentPath(file.path), `${file.path} is a relative path`);
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseContentManifest(fixture("contents-invalid.json"));
  assert.equal(parsed.manifest, undefined, "a shape problem stops the manifest");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the reader refuses a document that is not an object, a wrong version, and a missing list", () => {
  assert.deepEqual(parseContentManifest(null).problems.map((problem) => problem.code), ["content.type"]);
  assert.equal(parseContentManifest([]).problems[0]!.path, "");
  const wrongVersion = parseContentManifest({ version: 2, files: [], store: { blobs: 0, stored: 0, reused: 0, linked: 0, copied: 0 } });
  assert.deepEqual(wrongVersion.problems.map((problem) => problem.code), ["content.version"]);
  const noList = parseContentManifest({ version: 1, files: "nope", store: { blobs: 0, stored: 0, reused: 0, linked: 0, copied: 0 } });
  assert.deepEqual(noList.problems.map((problem) => problem.code), ["content.type"]);
  assert.equal(noList.problems[0]!.path, "/files");
});

test("a duplicate path is refused, and so is a store that is not a block", () => {
  const file = { path: "index.html", sha256: "a".repeat(64), bytes: 1 };
  const duplicated = parseContentManifest({
    version: 1,
    files: [file, file],
    store: { blobs: 1, stored: 1, reused: 0, linked: 0, copied: 0 },
  });
  assert.deepEqual(duplicated.problems.map((problem) => problem.code), ["content.duplicate-path"]);
  assert.equal(duplicated.problems[0]!.path, "/files");

  const noStore = parseContentManifest({ version: 1, files: [file], store: [] });
  assert.deepEqual(noStore.problems.map((problem) => problem.code), ["content.store"]);
  assert.equal(noStore.problems[0]!.path, "/store");
});

test("a finding points at its own value when the caller supplies positions", () => {
  const source = readFileSync(join(DIR, "contents-invalid.json"), "utf8");
  // The fixture has /version on its first line and /surprise on its last; the reader asks the caller for a position.
  const positions = {
    positionOf(pointer: string) {
      if (pointer === "/version") return { file: "contents.json", line: 2, column: 3, endLine: 2, endColumn: 12 };
      if (pointer === "/surprise") return { file: "contents.json", line: 14, column: 3, endLine: 14, endColumn: 14 };
      return undefined;
    },
  };
  const parsed = parseContentManifest(JSON.parse(source), positions);
  const version = parsed.problems.find((problem) => problem.code === "content.version");
  const surprise = parsed.problems.find((problem) => problem.code === "content.unknown-key" && problem.path === "/surprise");
  assert.deepEqual(version?.pos, { file: "contents.json", line: 2, column: 3, endLine: 2, endColumn: 12 });
  assert.deepEqual(surprise?.pos, { file: "contents.json", line: 14, column: 3, endLine: 14, endColumn: 14 });
  assert.equal(parsed.problems.find((problem) => problem.code === "content.bytes")?.pos, undefined, "a value without a position reports none");
});

test("serializing a manifest is stable: files are sorted, and the bytes end in one LF", () => {
  const warm = parseContentManifest(fixture("contents-warm.json")).manifest as ContentManifest;
  const reversed: ContentManifest = { ...warm, files: [...warm.files].reverse() };
  assert.equal(serializeContentManifest(reversed), serializeContentManifest(warm), "an order-independent manifest serializes alike");
  const text = serializeContentManifest(warm);
  assert.ok(text.endsWith("\n") && !text.endsWith("\n\n"), "one trailing LF");
  assert.deepEqual(parseContentManifest(JSON.parse(text)).problems, [], "the serialized bytes read back cleanly");
});

test("a manifest is the build's own files, hashed once: content is its key", async () => {
  const root = mkdtempSync(join(tmpdir(), "mizzen-contents-"));
  try {
    mkdirSync(join(root, "guide"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<h1>Home</h1>\n");
    writeFileSync(join(root, "guide/index.html"), "<h1>Guide</h1>\n");
    const manifest = await contentManifestOf({ root, files: ["index.html", "guide/index.html", "../escape", "missing.html"] });
    assert.deepEqual(manifest.files.map((file) => file.path), ["guide/index.html", "index.html"], "unsafe and missing paths are left out");
    for (const file of manifest.files) {
      assert.equal(file.sha256, sha256Of(readFileSync(join(root, file.path))), `${file.path} is keyed by its bytes`);
      assert.equal(file.bytes, readFileSync(join(root, file.path)).length, `${file.path} records its size`);
    }
    assert.deepEqual(manifest.store, { blobs: 2, stored: 0, reused: 0, linked: 0, copied: 0 }, "the blob count is computed, the run's counts are zero");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("two files with the same bytes are one blob, so the store holds one copy", async () => {
  const root = mkdtempSync(join(tmpdir(), "mizzen-contents-"));
  try {
    writeFileSync(join(root, "a.txt"), "same\n");
    writeFileSync(join(root, "b.txt"), "same\n");
    const manifest = await contentManifestOf({ root, files: ["a.txt", "b.txt"] });
    assert.equal(manifest.files.length, 2, "both files are named");
    assert.equal(manifest.files[0]!.sha256, manifest.files[1]!.sha256, "the two files share one hash");
    assert.equal(manifest.store.blobs, 1, "the store counts the content once");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the bytes of a manifest are the same for the same files, whatever order they are handed in", async () => {
  const root = mkdtempSync(join(tmpdir(), "mizzen-contents-"));
  try {
    writeFileSync(join(root, "a.txt"), "a\n");
    writeFileSync(join(root, "b.txt"), "b\n");
    const one = await contentManifestOf({ root, files: ["a.txt", "b.txt"] });
    const two = await contentManifestOf({ root, files: ["b.txt", "a.txt", "a.txt"] });
    assert.equal(serializeContentManifest(one), serializeContentManifest(two));
    assert.equal(sha256Of("x"), sha256Of("x"), "the hash helper is deterministic");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
