/**
 * The Test Architecture contract (#2145): version 1 of `schema/test-suites.schema.json`, the classifier that places a
 * test file in the unit, contract, or package tier, and the checked-in valid and invalid reports.
 *
 * The fixtures are the contract in examples: a clean run names all three tiers with no failure; a failing package test is
 * `failed` with one positioned failure; the invalid fixture pins one problem for every shape this version refuses. The
 * valid fixtures are also validated against the published JSON schema, so the schema the package ships and the fixtures a
 * reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { TEST_SUITES_VERSION } from "../src/contracts/version.ts";
import type { TestSuiteReport } from "../src/contracts/test-suites.ts";
import { parseTestSuiteReport, serializeTestSuiteReport, suiteOf, TEST_SUITE_ORDER } from "../src/testing/suites.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/test-suites/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly statuses?: readonly string[];
  readonly failed?: readonly number[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly suites: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version and the tier order this release writes", () => {
  assert.equal(EXPECTED.version, TEST_SUITES_VERSION);
  assert.deepEqual(EXPECTED.suites, [...TEST_SUITE_ORDER]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["pass", "failed", "invalid"]);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/test-suites.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("suites-invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = parseTestSuiteReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as TestSuiteReport;
    assert.deepEqual(report.suites.map((suite) => suite.id), [...TEST_SUITE_ORDER], `${entry.input}: every tier, in order`);
    assert.deepEqual(report.suites.map((suite) => suite.status), entry.statuses, `${entry.input}: statuses`);
    assert.deepEqual(report.suites.map((suite) => suite.failed), entry.failed, `${entry.input}: failed counts`);
    // A failure is only ever a failing tier, and a tier marked failed names at least one failure.
    const failedTiers = report.suites.filter((suite) => suite.status === "failed").map((suite) => suite.id);
    assert.deepEqual([...new Set(report.failures.map((failure) => failure.suite))], failedTiers, `${entry.input}: failures match failed tiers`);
    for (const failure of report.failures) {
      assert.equal(failure.code, "test-suite.failed", `${entry.input}: a failure carries the stable code`);
      assert.ok(failure.message.trim() !== "", `${entry.input}: every failure has a message`);
      if (failure.file !== undefined) assert.equal(failure.file.startsWith("/"), false, `${entry.input}: a failure path is relative`);
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseTestSuiteReport(fixture("suites-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid report to bend one value at a time. */
function validReport(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DIR, "suites-pass.json"), "utf8")) as Record<string, unknown>;
}

test("the reader refuses an unknown tier, a duplicate tier, and a missing tier", () => {
  const unknown = validReport();
  (unknown["suites"] as { id: string }[])[1]!.id = "smoke";
  assert.ok(parseTestSuiteReport(unknown).problems.some((problem) => problem.code === "test-suite.suite" && problem.path === "/suites/1/id"));

  const duplicate = validReport();
  (duplicate["suites"] as { id: string }[])[1]!.id = "unit";
  assert.ok(parseTestSuiteReport(duplicate).problems.some((problem) => problem.code === "test-suite.duplicate-suite"));

  const missing = validReport();
  (missing["suites"] as unknown[]).pop();
  assert.ok(parseTestSuiteReport(missing).problems.some((problem) => problem.code === "test-suite.missing-suite"));

  // A value that is not an object at all is one problem on the document.
  assert.deepEqual(parseTestSuiteReport(null).problems.map((problem) => problem.code), ["test-suite.type"]);
  assert.equal(parseTestSuiteReport([]).problems[0]!.path, "");

  // A `suites` field that is not a list is one problem at `/suites`.
  const notAList = { version: 1, suites: "nope", failures: [] };
  const problems = parseTestSuiteReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["test-suite.type"]);
  assert.equal(problems[0]!.path, "/suites");
});

test("serializing a parsed report is byte-identical even when the input order is reversed", () => {
  const report = parseTestSuiteReport(fixture("suites-failed.json")).report as TestSuiteReport;
  const once = serializeTestSuiteReport(report);
  assert.match(once, /\n$/, "the serialized report ends with one newline");
  const reversed: TestSuiteReport = { suites: [...report.suites].reverse(), failures: [...report.failures].reverse() };
  assert.equal(serializeTestSuiteReport(reversed), once, "tier order and failure order are canonicalized");
});

test("the classifier places a test by its path, its name, and whether it builds the artifact", () => {
  // A package case lives under the verified-change folder, whatever its name.
  assert.equal(suiteOf("test/verified-change/public-sdk.test.ts"), "package");
  // A spec or contract test pins a versioned format.
  assert.equal(suiteOf("test/pipeline-boundaries-spec.test.ts"), "contract");
  assert.equal(suiteOf("test/diagnostics-contract.test.ts"), "contract");
  // A test that compiles or packs the artifact is a package test wherever it sits.
  assert.equal(suiteOf("test/theme-contract-acceptance.test.ts", 'const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");'), "package");
  assert.equal(suiteOf("test/docs-truth.test.ts", 'execFileSync("npm", ["pack", "--silent"]);'), "package");
  // The engine's own `pack` command and a mention of `npm install` in prose are not enough to move a unit test.
  assert.equal(suiteOf("test/pack-journeys.test.ts", 'await main(["pack", "journey"]);'), "unit");
  assert.equal(suiteOf("test/agent-ops/ask-docs-10.test.ts", 'text: "Run npm install mizzen."'), "unit");
  // Everything else is a unit test.
  assert.equal(suiteOf("test/cache.test.ts"), "unit");
  assert.equal(suiteOf("test/agent-ops/ask-docs-1.test.ts"), "unit");
});
