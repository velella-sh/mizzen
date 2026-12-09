/**
 * The Actionable Observability contract: the versioned report `mizzen build --report` and `mizzen trace show` render.
 * The valid fixtures pin both sources, the published schema accepts them, and the invalid fixture pins one positioned
 * problem for every shape this version refuses, including an unknown key.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { ActionableReport } from "../src/contracts/actionable.ts";
import { ACTIONABLE_REPORT_VERSION } from "../src/contracts/version.ts";
import { parseActionableReport } from "../src/actionable/parse.ts";

const DIR = fileURLToPath(new URL("./fixtures/actionable/", import.meta.url));

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixtures pin the version this release writes and both public sources", () => {
  const trace = fixture("valid-trace.json") as ActionableReport;
  const build = fixture("valid-build.json") as ActionableReport;
  assert.equal(trace.version, ACTIONABLE_REPORT_VERSION);
  assert.equal(build.version, ACTIONABLE_REPORT_VERSION);
  assert.equal(trace.source, "trace");
  assert.equal(build.source, "build");
  assert.deepEqual(parseActionableReport(trace).problems, []);
  assert.deepEqual(parseActionableReport(build).problems, []);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/actionable-report.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  for (const name of ["valid-trace.json", "valid-build.json"]) {
    assert.equal(validate(fixture(name)), true, `${name}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  const trace = parseActionableReport(fixture("valid-trace.json")).report as ActionableReport;
  assert.equal(trace.bottleneck.id, "verify");
  assert.deepEqual(trace.bottleneck.measure, { unit: "ms", value: 40 });
  assert.equal(trace.rebuild.length, 2);
  assert.equal(trace.rebuild[1]?.detail, "The doctor found one error.");
  assert.equal(trace.failures[0]?.sequence, 3);
  assert.equal(trace.fix[0]?.code, "actionable.rerun-failed");

  const build = parseActionableReport(fixture("valid-build.json")).report as ActionableReport;
  assert.equal(build.bottleneck.kind, "output");
  assert.equal(build.bottleneck.id, "/guide/install/");
  assert.deepEqual(build.bottleneck.measure, { unit: "causes", value: 2 });
  assert.equal(build.rebuild[1]?.pos?.file, "guide/install.md");
  assert.deepEqual(build.failures, []);
});

test("a non-object, a non-list, and a missing position are refused, not guessed", () => {
  assert.deepEqual(parseActionableReport(null).problems.map((entry) => entry.code), ["actionable.type"]);
  const build = fixture("valid-build.json") as ActionableReport;
  assert.equal(parseActionableReport({ ...build, rebuild: "no" }).problems[0]?.code, "actionable.type");
  assert.equal(parseActionableReport({ ...build, bottleneck: undefined }).problems[0]?.code, "actionable.bottleneck");
});

test("the invalid fixture reports every refusal at its own pointer and code", () => {
  const problems = parseActionableReport(fixture("invalid.json")).problems;
  const found = new Set(problems.map((entry) => `${entry.code} ${entry.path}`));
  for (const expected of [
    "actionable.unknown-key /surprise",
    "actionable.version /version",
    "actionable.enum /source",
    "actionable.enum /bottleneck/kind",
    "actionable.string /bottleneck/id",
    "actionable.string /bottleneck/detail",
    "actionable.unknown-key /bottleneck/extra",
    "actionable.enum /bottleneck/measure/unit",
    "actionable.number /bottleneck/measure/value",
    "actionable.string /rebuild/0/detail",
    "actionable.unknown-key /rebuild/0/nope",
    "actionable.string /fix/0/code",
    "actionable.string /failures/0/code",
    "actionable.number /failures/0/sequence",
    "actionable.pos /failures/0/pos",
  ]) {
    assert.ok(found.has(expected), `missing ${expected}; got ${[...found].sort().join(", ")}`);
  }
  // Problems are sorted by path then code, so two reads of the same bytes give the same list.
  assert.deepEqual(problems, parseActionableReport(fixture("invalid.json")).problems);
});
