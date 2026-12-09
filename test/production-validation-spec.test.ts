// acc-0212-production-proof-1: the production validation report is version 1 and reads cleanly, the checked-in report is
// the document the reader accepts, and each invalid report is refused whole with exactly the recorded code and JSON
// Pointer. The published schema accepts the valid report and rejects every invalid one, so the document format a consumer
// reads and the reader an engine runs cannot drift.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { PRODUCTION_VALIDATION_VERSION } from "../src/contracts/index.ts";
import { PRODUCTION_VALIDATION_FORMAT, readProductionValidation } from "../src/verification/production-proof.ts";

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;

const DIR = fileURLToPath(new URL("./fixtures/verified-change/production-validation/", import.meta.url));
const SCHEMA = JSON.parse(readFileSync(new URL("../schema/production-validation.schema.json", import.meta.url), "utf8")) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(SCHEMA) as ValidateFunction;

interface Expected {
  readonly version: number;
  readonly report: string;
  readonly cases: readonly {
    readonly id: string;
    readonly fixture: string;
    readonly codes: readonly string[];
    readonly paths: readonly string[];
    /** Whether the published schema accepts the file; JSON Schema cannot express sort order, so `unsorted` passes it. */
    readonly schema: boolean;
  }[];
}

/** Reads one checked-in fixture as decoded JSON. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

test("the report contract is version 1 and the checked-in report is the document the reader accepts", () => {
  const expected = fixture<Expected>("expected.json");
  assert.equal(expected.version, PRODUCTION_VALIDATION_VERSION);
  assert.equal(PRODUCTION_VALIDATION_VERSION, 1);

  const text = readFileSync(join(DIR, expected.report), "utf8");
  const parsed = JSON.parse(text) as { format?: string };
  assert.equal(parsed.format, PRODUCTION_VALIDATION_FORMAT);
  const built = readProductionValidation(parsed);
  assert.deepEqual(built.problems, []);
  assert.ok(built.report !== undefined);
  assert.equal(validate(parsed), true, JSON.stringify(validate.errors));
});

test("the checked-in report pins real sites and every workflow the epic names", () => {
  const report = readProductionValidation(fixture<unknown>("report.json")).report;
  assert.ok(report !== undefined);
  assert.deepEqual(
    report.cases.map((entry) => entry.workflow).filter((workflow, index, all) => all.indexOf(workflow) === index).sort(),
    ["build", "diff", "pack", "verify"],
    "the report exercises build, verify, diff, and pack",
  );
  // Every case names a site folder that exists beside the report.
  for (const entry of report.cases) {
    assert.doesNotThrow(() => readFileSync(join(DIR, entry.site, "mizzen.yml")), `${entry.id} reads ${entry.site}`);
  }
  // A build case records a content hash and a file count; a pack case records a digest.
  for (const entry of report.cases) {
    if (entry.workflow === "pack") {
      assert.ok(entry.pack !== undefined, `${entry.id} records a pack`);
      assert.match(entry.pack.digest, /^[0-9a-f]{64}$/);
    } else {
      assert.match(entry.build ?? "", /^[0-9a-f]{64}$/, `${entry.id} records a build hash`);
      assert.ok((entry.files ?? 0) > 0, `${entry.id} records a file count`);
    }
  }
});

test("each invalid report is refused whole with exactly the recorded code and pointer", () => {
  const expected = fixture<Expected>("expected.json");
  for (const entry of expected.cases) {
    const value = fixture<unknown>(entry.fixture);
    const built = readProductionValidation(value);
    assert.equal(built.report, undefined, `${entry.id} is refused whole`);
    assert.deepEqual(built.problems.map((problem) => problem.code), entry.codes, entry.id);
    assert.deepEqual(built.problems.map((problem) => problem.path), entry.paths, entry.id);
    for (const problem of built.problems) assert.notEqual(problem.message.trim(), "", `${entry.id} names what is wrong`);
    assert.equal(validate(value), entry.schema, `${entry.id} matches the published schema's verdict`);
  }
});

test("an invalid report differs from the accepted one by exactly what its id says", () => {
  const expected = fixture<Expected>("expected.json");
  const report = fixture<Record<string, unknown>>(expected.report);

  const unknown = fixture<{ cases: Record<string, unknown>[] }>("report.unknown-key.json");
  const { surprise: _extra, ...first } = unknown.cases[0]!;
  assert.deepEqual({ ...unknown, cases: [first, ...unknown.cases.slice(1)] }, report, "unknown-key adds only `surprise`");

  const version = fixture<Record<string, unknown>>("report.version.json");
  assert.deepEqual({ ...version, version: report.version }, report, "version changes only `version`");

  const unsorted = fixture<{ cases: unknown[] }>("report.unsorted.json");
  assert.deepEqual({ ...unsorted, cases: [unsorted.cases[1], unsorted.cases[0], ...unsorted.cases.slice(2)] }, report, "unsorted swaps only the first two cases");
});

test("a document that is not a report object is refused with its own code", () => {
  for (const value of [null, [], "report", 7]) {
    const built = readProductionValidation(value);
    assert.equal(built.report, undefined);
    assert.deepEqual(built.problems.map((problem) => problem.code), ["production-validation.invalid"]);
  }
});

test("every malformed field is refused at its JSON Pointer before the report is trusted", () => {
  const base = fixture<Record<string, unknown>>("report.json");
  const cases = base.cases as Record<string, unknown>[];
  const first = cases[0]!;
  const codesFor = (value: unknown) => readProductionValidation(value).problems.map((entry) => entry.code);
  const pathFor = (value: unknown, code: string) => readProductionValidation(value).problems.find((entry) => entry.code === code)?.path;
  const withFirst = (overrides: Record<string, unknown>): Record<string, unknown> => ({ ...base, cases: [{ ...first, ...overrides }, ...cases.slice(1)] });

  // Top-level shape, format, and cases array.
  assert.ok(codesFor({ ...base, format: "nope" }).includes("production-validation.format"));
  assert.equal(pathFor({ ...base, cases: "x" }, "production-validation.shape"), "/cases");
  assert.equal(pathFor({ ...base, cases: [7, ...cases.slice(1)] }, "production-validation.shape"), "/cases/0");

  // A case's required strings and its workflow.
  assert.equal(pathFor(withFirst({ id: "" }), "production-validation.shape"), "/cases/0/id");
  assert.equal(pathFor(withFirst({ site: 7 }), "production-validation.shape"), "/cases/0/site");
  assert.equal(pathFor(withFirst({ workflow: "deploy" }), "production-validation.shape"), "/cases/0/workflow");

  // A build case must record its build hash and file count; a wrong value is a shape problem, an absent one is missing.
  assert.equal(pathFor(withFirst({ build: "not-a-hash" }), "production-validation.shape"), "/cases/0/build");
  assert.equal(pathFor(withFirst({ files: -1 }), "production-validation.shape"), "/cases/0/files");
  assert.equal(pathFor(withFirst({ build: undefined }), "production-validation.missing"), "/cases/0/build");
  assert.equal(pathFor(withFirst({ files: undefined }), "production-validation.missing"), "/cases/0/files");

  // A pack case must record its pack, with a topic, a format, and a digest.
  const pack = cases.find((entry) => entry.workflow === "pack")!;
  const packIndex = cases.indexOf(pack);
  const withPack = (overrides: Record<string, unknown>): Record<string, unknown> => {
    const next = [...cases];
    next[packIndex] = { ...pack, ...overrides };
    return { ...base, cases: next };
  };
  assert.equal(pathFor(withPack({ pack: undefined }), "production-validation.missing"), `/cases/${packIndex}/pack`);
  assert.equal(pathFor(withPack({ pack: 7 }), "production-validation.missing"), `/cases/${packIndex}/pack`);
  assert.equal(pathFor(withPack({ pack: { ...(pack.pack as object), topic: "" } }), "production-validation.shape"), `/cases/${packIndex}/pack/topic`);
  assert.equal(pathFor(withPack({ pack: { ...(pack.pack as object), format: "html" } }), "production-validation.shape"), `/cases/${packIndex}/pack/format`);
  assert.equal(pathFor(withPack({ pack: { ...(pack.pack as object), digest: "0" } }), "production-validation.shape"), `/cases/${packIndex}/pack/digest`);

  // Diagnostics must be an array of objects with a known severity and a positive line, in order.
  assert.equal(pathFor(withFirst({ diagnostics: "x" }), "production-validation.shape"), "/cases/0/diagnostics");
  assert.equal(pathFor(withFirst({ diagnostics: [7] }), "production-validation.shape"), "/cases/0/diagnostics/0");
  assert.equal(pathFor(withFirst({ diagnostics: [{ id: "x", file: "a.md", line: 0, severity: "warning" }] }), "production-validation.shape"), "/cases/0/diagnostics/0/line");
  assert.equal(pathFor(withFirst({ diagnostics: [{ id: "x", file: "a.md", line: 1, severity: "loud" }] }), "production-validation.shape"), "/cases/0/diagnostics/0/severity");
  assert.equal(pathFor(withFirst({ diagnostics: [{ id: "x", file: "a.md", line: 1, severity: "warning", extra: 1 }] }), "production-validation.unknown-key"), "/cases/0/diagnostics/0/extra");
  const outOfOrder = withFirst({
    diagnostics: [
      { id: "a", file: "z.md", line: 1, severity: "warning" },
      { id: "b", file: "a.md", line: 2, severity: "warning" },
    ],
  });
  assert.equal(pathFor(outOfOrder, "production-validation.unsorted"), "/cases/0/diagnostics/1");

  // A duplicate id is refused.
  assert.ok(codesFor({ ...base, cases: [first, first] }).includes("production-validation.unsorted"));
});
