/**
 * The Node and OS Compatibility contract (#2148): version 1 of the matrix one `mizzen verify --runtime` run records,
 * its closed shape, and the checked-in valid and invalid fixtures.
 *
 * The fixtures are the contract in examples: a complete recording parses to exactly the facts it holds; a recording
 * whose name the filesystem returned decomposed keeps its NFC identity and says so; and the invalid one produces one
 * positioned problem for every shape this version refuses. The valid fixtures also validate against the published
 * schema, so the schema the package ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { RuntimeMatrix } from "../src/contracts/runtime-matrix.ts";
import { RUNTIME_MATRIX_VERSION } from "../src/contracts/version.ts";
import {
  codePointLength,
  matrixPath,
  normalizationOf,
  parseRuntimeMatrix,
  runtimeMatrixDifference,
  runtimePlatformOf,
  serializeRuntimeMatrix,
} from "../src/cli/runtime-matrix.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = join(ROOT, "test/fixtures/verified-change/runtime-matrix");

interface Expected {
  readonly version: number;
  readonly file: string;
  readonly invalid: string;
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as Expected;
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(DIR, name), "utf8"));

test("the fixture set pins the contract version this build ships", () => {
  assert.equal(EXPECTED.version, RUNTIME_MATRIX_VERSION);
});

test("the published schema accepts every valid fixture and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(join(ROOT, "schema/runtime-matrix.schema.json"), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  for (const name of [EXPECTED.file, "matrix-decomposed.json"]) {
    assert.equal(validate(fixture(name)), true, `${name}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture(EXPECTED.invalid)), false, "the schema refuses the invalid matrix");
});

test("each valid fixture parses to exactly the facts it records", () => {
  for (const name of [EXPECTED.file, "matrix-decomposed.json"]) {
    const parsed = parseRuntimeMatrix(fixture(name));
    assert.deepEqual(parsed.problems, [], `${name} parsed with problems`);
    const matrix = parsed.matrix as RuntimeMatrix;
    assert.match(matrix.build, /^[0-9a-f]{64}$/, `${name}: the build hash`);
    // Paths are sorted, always relative, and always NFC; length counts code points.
    const paths = matrix.paths.map((entry) => entry.path);
    assert.deepEqual(paths, [...paths].sort(), `${name}: paths are sorted`);
    for (const entry of matrix.paths) {
      assert.equal(entry.path.startsWith("/"), false, `${name}: ${entry.path} is relative`);
      assert.equal(entry.path.normalize("NFC"), entry.path, `${name}: ${entry.path} is NFC`);
      assert.equal(entry.length, codePointLength(entry.path), `${name}: ${entry.path} length`);
    }
    // A recording made on a filesystem that returned another form still says so, and keeps its NFC identity.
    if (name === "matrix-decomposed.json") {
      const changed = matrix.paths.filter((entry) => entry.normalization === "changed");
      assert.equal(changed.length, 1, "one path was rewritten to NFC");
      assert.equal(changed[0]!.path, "caf\u00e9/index.html");
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseRuntimeMatrix(fixture(EXPECTED.invalid));
  assert.equal(parsed.matrix, undefined, "a shape problem stops the matrix");
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);

  // Problems are sorted by path then code, so a reversed document gives the same list.
  const reversed = { ...(fixture(EXPECTED.invalid) as Record<string, unknown>) };
  assert.deepEqual(parseRuntimeMatrix(reversed).problems, parsed.problems);
});

test("a value that is not an object, a wrong order, and a duplicate path are refused", () => {
  assert.deepEqual(parseRuntimeMatrix(null).problems.map((problem) => problem.code), ["runtime-matrix.type"]);
  assert.deepEqual(parseRuntimeMatrix([]).problems.map((problem) => problem.code), ["runtime-matrix.type"]);

  const complete = fixture(EXPECTED.file) as Record<string, unknown>;
  const unordered = { ...complete, paths: [...(complete["paths"] as unknown[])].reverse() };
  const multiplicative = (unordered["paths"] as { path: string }[]).length > 1;
  if (multiplicative) assert.ok(parseRuntimeMatrix(unordered).problems.some((problem) => problem.code === "runtime-matrix.order"));

  const duplicate = { ...complete, paths: [((complete["paths"] as unknown[])[0]), ((complete["paths"] as unknown[])[0])] };
  assert.ok(parseRuntimeMatrix(duplicate).problems.some((problem) => problem.code === "runtime-matrix.duplicate-path"));
});

test("a serialized matrix is byte-identical whatever order its paths arrived in", () => {
  const matrix = (parseRuntimeMatrix(fixture(EXPECTED.file)).matrix as RuntimeMatrix);
  const reversed: RuntimeMatrix = { ...matrix, paths: [...matrix.paths].reverse() };
  assert.equal(serializeRuntimeMatrix(reversed), serializeRuntimeMatrix(matrix));
  assert.equal(serializeRuntimeMatrix(matrix).endsWith("\n"), true, "one trailing line feed");
});

test("a path records its normalization form and its code-point length", () => {
  assert.equal(codePointLength("caf\u00e9"), 4, "NFC counts one code point for é");
  assert.equal(codePointLength("cafe\u0301"), 5, "NFD counts the combining mark as its own code point");
  assert.equal(normalizationOf("caf\u00e9"), "nfc");
  assert.equal(normalizationOf("cafe\u0301"), "changed");
  // A decomposed name is recorded under its NFC identity, with the same length, and says it had to be rewritten.
  assert.deepEqual(matrixPath("cafe\u0301/index.html"), { path: "caf\u00e9/index.html", length: 15, normalization: "changed" });
});

test("the platform is named only for the three this contract knows", () => {
  assert.equal(runtimePlatformOf("linux"), "linux");
  assert.equal(runtimePlatformOf("darwin"), "darwin");
  assert.equal(runtimePlatformOf("win32"), "win32");
  assert.equal(runtimePlatformOf("freebsd"), "unknown");
  assert.equal(runtimePlatformOf("aix"), "unknown");
});

test("two matrices differ only in their evidence, never in the runtime that produced them", () => {
  const matrix = parseRuntimeMatrix(fixture(EXPECTED.file)).matrix as RuntimeMatrix;
  const otherRuntime: RuntimeMatrix = { ...matrix, runtime: { node: "26.13.1", platform: "win32", arch: "x64" } };
  assert.deepEqual(runtimeMatrixDifference(matrix, otherRuntime), [], "the runtime is not evidence");

  const moved = { ...matrix, build: "1".repeat(64) };
  assert.deepEqual(runtimeMatrixDifference(matrix, moved).map((entry) => entry.code), ["runtime-matrix.build"]);

  const [first, ...rest] = matrix.paths;
  const dropped: RuntimeMatrix = { ...matrix, paths: rest };
  assert.deepEqual(runtimeMatrixDifference(matrix, dropped).map((entry) => entry.code), ["runtime-matrix.missing"]);
  assert.equal(runtimeMatrixDifference(matrix, dropped)[0]!.pos?.file, first!.path, "a path difference is located at that file");

  const added: RuntimeMatrix = { ...matrix, paths: [...matrix.paths, { path: "zz/extra.html", length: 13, normalization: "nfc" }] };
  assert.deepEqual(runtimeMatrixDifference(matrix, added).map((entry) => entry.code), ["runtime-matrix.extra"]);

  const reformatted: RuntimeMatrix = {
    ...matrix,
    paths: matrix.paths.map((entry) => (entry.path === first!.path ? { ...entry, normalization: "changed" } : entry)),
  };
  assert.deepEqual(runtimeMatrixDifference(matrix, reformatted).map((entry) => entry.code), ["runtime-matrix.normalization"]);
});
