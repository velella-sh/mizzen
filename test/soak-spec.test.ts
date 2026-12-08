/**
 * The Long-Running Reliability contract (#2173): version 1 of `schema/soak.schema.json`, its reader, and the checked-in
 * valid and invalid reports.
 *
 * The fixtures are the contract in examples: a clean run names all four scenarios with no leak; a skipped scenario says
 * why the platform cannot run it and still passes; a failed run names what leaked and points at it; the invalid fixture
 * pins one problem for every shape this version refuses. The valid fixtures are also validated against the published
 * JSON schema, so the schema the package ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { SOAK_REPORT_VERSION } from "../src/contracts/version.ts";
import type { SoakReport } from "../src/contracts/soak.ts";
import {
  parseSoakReport,
  serializeSoakReport,
  soakPasses,
  SOAK_LEAK_KINDS,
  SOAK_SCENARIO_ORDER,
} from "../src/soak/run.ts";
import { parseSoakArgs } from "../src/cli/soak.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/soak/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly passes?: boolean;
  readonly statuses?: readonly string[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly scenarios: readonly string[];
  readonly leaks: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version, the scenario order, and the leak kinds this release writes", () => {
  assert.equal(EXPECTED.version, SOAK_REPORT_VERSION);
  assert.deepEqual(EXPECTED.scenarios, [...SOAK_SCENARIO_ORDER]);
  assert.deepEqual(EXPECTED.leaks, [...SOAK_LEAK_KINDS]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["ok", "skipped", "failed", "invalid"]);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/soak.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = parseSoakReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as SoakReport;
    assert.deepEqual(report.scenarios.map((scenario) => scenario.id), [...SOAK_SCENARIO_ORDER], `${entry.input}: every scenario, in order`);
    assert.deepEqual(report.scenarios.map((scenario) => scenario.status), entry.statuses, `${entry.input}: statuses`);
    assert.equal(soakPasses(report), entry.passes, `${entry.input}: passes`);
    // A leak is only ever named by a failed scenario, and a failed scenario always points at what it found.
    const failedScenarios = report.scenarios.filter((scenario) => scenario.status === "failed").map((scenario) => scenario.id);
    const withLeaks = report.scenarios.filter((scenario) => scenario.leaks !== undefined).map((scenario) => scenario.id);
    assert.deepEqual(withLeaks, failedScenarios, `${entry.input}: leaks match failed scenarios`);
    for (const scenario of report.scenarios) {
      assert.ok(scenario.cycles >= 1, `${entry.input}: every scenario names at least one cycle`);
      for (const leak of scenario.leaks ?? []) assert.ok(leak.count >= 1, `${entry.input}: every leak counts at least one`);
      if (scenario.status === "failed") assert.ok(scenario.pos !== undefined, `${entry.input}: a failed scenario points at what it found`);
      if (scenario.pos !== undefined) assert.equal(scenario.pos.file.startsWith("/"), false, `${entry.input}: a position is relative`);
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseSoakReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid report to bend one value at a time. */
function validReport(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DIR, "report-ok.json"), "utf8")) as Record<string, unknown>;
}

test("the reader refuses an unknown scenario, a duplicate scenario, and a missing scenario", () => {
  const unknown = validReport();
  (unknown["scenarios"] as { id: string }[])[1]!.id = "smoke";
  assert.ok(parseSoakReport(unknown).problems.some((problem) => problem.code === "soak.scenario" && problem.path === "/scenarios/1/id"));

  const duplicate = validReport();
  (duplicate["scenarios"] as { id: string }[])[1]!.id = "repeated-builds";
  assert.ok(parseSoakReport(duplicate).problems.some((problem) => problem.code === "soak.duplicate-scenario"));

  const missing = validReport();
  (missing["scenarios"] as unknown[]).pop();
  assert.ok(parseSoakReport(missing).problems.some((problem) => problem.code === "soak.missing-scenario"));

  // A value that is not an object at all is one problem on the document.
  assert.deepEqual(parseSoakReport(null).problems.map((problem) => problem.code), ["soak.type"]);
  assert.equal(parseSoakReport([]).problems[0]!.path, "");

  // A `scenarios` field that is not a list is one problem at `/scenarios`.
  const notAList = { version: 1, digest: "a".repeat(64), scenarios: "nope" };
  const problems = parseSoakReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["soak.type"]);
  assert.equal(problems[0]!.path, "/scenarios");
});

test("serializing a parsed report is byte-identical even when the input order is reversed", () => {
  const report = parseSoakReport(fixture("report-failed.json")).report as SoakReport;
  const once = serializeSoakReport(report);
  assert.match(once, /\n$/, "the serialized report ends with one newline");
  const reversed: SoakReport = { digest: report.digest, scenarios: [...report.scenarios].reverse() };
  assert.equal(serializeSoakReport(reversed), once, "scenario order is canonicalized");
});

test("the soak argument reader takes every flag and refuses bad input", () => {
  const asOf = (raw: string): string | { readonly error: string } => (raw === "someday" ? { error: "--as-of is not a date" } : raw);
  const values = parseSoakArgs(
    ["site", "--out", "o", "--theme", "t", "--as-of", "2026-01-01", "--format", "json", "--cycles", "2", "--concurrency", "4"],
    asOf,
  );
  assert.deepEqual(values, {
    values: { root: "site", format: "json", out: "o", theme: "t", asOf: "2026-01-01", cycles: 2, concurrency: 4 },
  });
  assert.deepEqual(parseSoakArgs([], asOf), { values: { root: ".", format: "text" } });
  // An empty error is the help request the dispatcher turns into `--help`.
  assert.deepEqual(parseSoakArgs(["--help"], asOf), { error: "" });
  assert.deepEqual(parseSoakArgs(["--nope"], asOf), { error: "unknown option for soak: --nope" });
  assert.deepEqual(parseSoakArgs(["--out"], asOf), { error: "--out needs a value" });
  assert.deepEqual(parseSoakArgs(["--format", "yaml"], asOf), { error: "--format for soak must be text or json, not yaml" });
  assert.deepEqual(parseSoakArgs(["--cycles", "0"], asOf), { error: "--cycles must be a whole number of at least 1, not 0" });
  assert.deepEqual(parseSoakArgs(["--concurrency", "x"], asOf), { error: "--concurrency must be a whole number of at least 1, not x" });
  assert.deepEqual(parseSoakArgs(["--as-of", "someday"], asOf), { error: "--as-of is not a date" });
  assert.deepEqual(parseSoakArgs(["a", "b"], asOf), { error: "unexpected argument: b" });
});
