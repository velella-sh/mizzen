/**
 * The Documentation Acceptance contract (`DOCS_ACCEPTANCE_VERSION`, version 1): the manifest of guide fences a
 * repository test proves and the report a run writes. The reader refuses an unknown key, a wrong version, an unknown
 * state, a malformed page or test path, and a check declared twice, and it positions each problem by JSON Pointer. The
 * checked-in valid and invalid fixtures pin the outcome of each case, and the published schema agrees with the reader.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { DOCS_ACCEPTANCE_VERSION } from "../src/contracts/version.ts";
import {
  parseDocsAcceptanceManifest,
  parseDocsAcceptanceReport,
  serializeDocsAcceptanceReport,
} from "../src/docs-acceptance/manifest.ts";

const DIR = new URL("./fixtures/docs-acceptance/", import.meta.url);
const manifestFixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`manifests/${name}`, DIR), "utf8")) as unknown;

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
const schema = JSON.parse(readFileSync(new URL("../schema/docs-acceptance.schema.json", import.meta.url), "utf8")) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema) as ValidateFunction;

test("the contract version is 1 and the schema is draft 2020-12", () => {
  assert.equal(DOCS_ACCEPTANCE_VERSION, 1);
  assert.equal((schema as { $schema?: string }).$schema, "https://json-schema.org/draft/2020-12/schema");
});

test("the valid fixture parses, validates against the schema, and names both checks in order", () => {
  const value = manifestFixture("valid.json");
  assert.equal(validate(value), true, JSON.stringify(validate.errors));
  const parsed = parseDocsAcceptanceManifest(value);
  assert.deepEqual(parsed.problems, []);
  assert.ok(parsed.manifest);
  assert.deepEqual(parsed.manifest.checks.map((check) => check.id), ["example-1", "example-2"]);
  assert.ok(parsed.manifest.checks.every((check) => check.page === "install.md"));
});

test("the invalid fixture is refused by the schema and reports one positioned problem per bad field", () => {
  const value = manifestFixture("invalid.json");
  assert.equal(validate(value), false, "the schema refuses the invalid manifest");
  const parsed = parseDocsAcceptanceManifest(value);
  assert.equal(parsed.manifest, undefined, "a shape problem stops the manifest");
  const codes = new Set(parsed.problems.map((problem) => problem.code));
  assert.ok(codes.has("docs-acceptance.duplicate"), "the repeated id is refused");
  assert.ok(codes.has("docs-acceptance.page"), "the malformed page is refused");
  assert.ok(codes.has("docs-acceptance.id"), "the malformed id is refused");
  assert.ok(codes.has("docs-acceptance.test"), "the non-test path is refused");
  // Problems are sorted by path, so a reader's order is deterministic.
  const paths = parsed.problems.map((problem) => problem.path);
  assert.deepEqual(paths, [...paths].sort());
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "");
});

test("an unknown key, a wrong version, and a non-object are each one problem", () => {
  assert.deepEqual(
    parseDocsAcceptanceManifest({ version: 1, checks: [], extra: true }).problems.map((problem) => problem.code),
    ["docs-acceptance.unknown-key"],
  );
  assert.deepEqual(
    parseDocsAcceptanceManifest({ version: 2, checks: [] }).problems.map((problem) => problem.code),
    ["docs-acceptance.version"],
  );
  assert.deepEqual(parseDocsAcceptanceManifest([]).problems.map((problem) => problem.code), ["docs-acceptance.type"]);
});

test("a report round-trips through its canonical bytes and refuses an unknown state", () => {
  const report = {
    version: 1 as const,
    checks: [
      { page: "install.md", id: "example-2", test: "test/a.test.ts", state: "failed" as const, detail: "exit code 1" },
      { page: "install.md", id: "example-1", test: "test/a.test.ts", state: "passed" as const },
    ],
  };
  const text = serializeDocsAcceptanceReport(report);
  assert.equal(text.endsWith("\n"), true, "the report ends with one line feed");
  const parsed = parseDocsAcceptanceReport(JSON.parse(text));
  assert.deepEqual(parsed.problems, []);
  // The bytes are sorted by page then id, so the same run writes the same bytes whatever order the caller built it in.
  assert.deepEqual(
    parsed.report?.checks.map((check) => check.id),
    ["example-1", "example-2"],
  );
  assert.equal(validate(JSON.parse(text)), true, "the canonical report validates against the schema");

  const badState = parseDocsAcceptanceReport({ version: 1, checks: [{ page: "p.md", id: "a", test: "t.test.ts", state: "maybe" }] });
  assert.deepEqual(badState.problems.map((problem) => problem.code), ["docs-acceptance.state"]);
});

test("a check declared twice is one problem at the second entry", () => {
  const parsed = parseDocsAcceptanceManifest({
    version: 1,
    checks: [
      { page: "a.md", id: "example-1", test: "test/a.test.ts" },
      { page: "a.md", id: "example-1", test: "test/b.test.ts" },
    ],
  });
  assert.deepEqual(parsed.problems.map((problem) => problem.code), ["docs-acceptance.duplicate"]);
  assert.equal(parsed.problems[0]?.path, "/checks/1");
  assert.match(parsed.problems[0]?.message ?? "", /example-1/);
});
