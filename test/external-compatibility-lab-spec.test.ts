/**
 * The External Consumer Compatibility Lab contract (#2245), checked against the fixtures the implementation, the
 * `compat` command, and the installed case read. Every valid fixture is also validated against the published JSON
 * schema, so the schema the package ships and the reader that checks it agree, and every invalid fixture pins one
 * positioned problem for each shape this version refuses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { EXTERNAL_COMPATIBILITY_LAB_VERSION } from "../src/contracts/version.ts";
import type { ExternalCompatibilityInput, ExternalCompatibilityProblem } from "../src/contracts/external-compatibility-lab.ts";
import { createExternalCompatibilityReport } from "../src/compat/lab.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/external-compatibility-lab/", import.meta.url));

interface InvalidCase {
  readonly input: string;
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly format: string;
  readonly valid: { readonly input: string; readonly passed: boolean };
  readonly incompatible: { readonly input: string; readonly passed: boolean };
  readonly invalid: readonly InvalidCase[];
};

/** Reads one checked-in fixture as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version and the format this release writes", () => {
  assert.equal(EXPECTED.version, EXTERNAL_COMPATIBILITY_LAB_VERSION);
  assert.equal(EXPECTED.format, "mizzen-external-compatibility");
});

test("the published schema accepts every input fixture and refuses a malformed one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/external-compatibility-lab.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema) as ValidateFunction;

  for (const entry of [EXPECTED.valid, EXPECTED.incompatible]) {
    const value = fixture(entry.input);
    assert.equal(validate(value), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate({ version: 1, versions: [], consumers: [], extra: true }), false, "the schema is closed");
  assert.equal(validate(fixture("invalid-top.json")), false, "the schema refuses a malformed top-level document");
});

test("the valid and incompatible fixtures build to a report and both invalid shapes are refused", () => {
  const valid = createExternalCompatibilityReport(fixture(EXPECTED.valid.input) as ExternalCompatibilityInput);
  assert.notEqual(valid.report, undefined);
  assert.equal(valid.report?.passed, EXPECTED.valid.passed);
  assert.deepEqual(valid.problems, []);

  const incompatible = createExternalCompatibilityReport(fixture(EXPECTED.incompatible.input) as ExternalCompatibilityInput);
  assert.notEqual(incompatible.report, undefined);
  assert.equal(incompatible.report?.passed, EXPECTED.incompatible.passed);

  for (const entry of EXPECTED.invalid) {
    const result = createExternalCompatibilityReport(fixture(entry.input) as ExternalCompatibilityInput);
    assert.equal(result.report, undefined, entry.input);
    assert.deepEqual(result.problems.map((problem) => problem.code), entry.codes, entry.input);
    assert.deepEqual(result.problems.map((problem) => problem.path), entry.paths, entry.input);
  }
});

test("an invalid consumer fixture carries the declared source position on its problem", () => {
  const entry = EXPECTED.invalid.find((value) => value.input === "invalid-consumer.json")!;
  const result = createExternalCompatibilityReport(fixture(entry.input) as ExternalCompatibilityInput);
  const duplicate = result.problems.find((problem: ExternalCompatibilityProblem) => problem.code === "external-compatibility.duplicate-consumer");
  assert.deepEqual(duplicate?.pos, { file: "themes/lateen/other.ts", line: 2, column: 1, endLine: 2, endColumn: 20 });
});
