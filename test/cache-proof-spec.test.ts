/**
 * The Cache Correctness contract, checked against the fixtures the implementation and the installed case read. A clean
 * run restores the reference bytes on every hazard that can restore them and refuses the rest; a run with a `failed`
 * scenario is a report the CLI must exit `1` on. The valid fixtures are also validated against the published JSON
 * schema, so a schema the package ships and the fixtures a reader checks agree. The invalid fixture pins one positioned
 * problem for every shape this version refuses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { CACHE_PROOF_VERSION } from "../src/contracts/version.ts";
import type { CacheProofReport } from "../src/contracts/cache-proof.ts";
import {
  CACHE_PROOF_ORDER,
  cacheProofPasses,
  formatCacheProof,
  parseCacheProofReport,
  serializeCacheProofReport,
} from "../src/pipeline/cache-proof.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/cache-proof/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly passes?: boolean;
  readonly restored?: readonly string[];
  readonly missed?: readonly string[];
  readonly skipped?: readonly string[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly hazards: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version and the hazard order this release writes", () => {
  assert.equal(EXPECTED.version, CACHE_PROOF_VERSION);
  assert.deepEqual(EXPECTED.hazards, [...CACHE_PROOF_ORDER]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["ok", "skipped", "failed", "invalid"]);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/cache-proof.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = parseCacheProofReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as CacheProofReport;
    assert.deepEqual(report.scenarios.map((scenario) => scenario.id), [...CACHE_PROOF_ORDER], `${entry.input}: every hazard, in order`);
    assert.deepEqual(report.scenarios.filter((scenario) => scenario.status === "restored").map((scenario) => scenario.id), entry.restored, `${entry.input}: restored`);
    assert.deepEqual(report.scenarios.filter((scenario) => scenario.status === "missed").map((scenario) => scenario.id), entry.missed, `${entry.input}: missed`);
    assert.deepEqual(report.scenarios.filter((scenario) => scenario.status === "skipped").map((scenario) => scenario.id), entry.skipped ?? [], `${entry.input}: skipped`);
    assert.equal(cacheProofPasses(report), entry.passes, `${entry.input}: passes`);
    // A restored scenario names the digest it restored; a missed one names why; a skipped one says why it could not run.
    for (const scenario of report.scenarios) {
      if (scenario.status === "restored") assert.match(scenario.digest ?? "", /^[0-9a-f]{64}$/, `${scenario.id} names its digest`);
      if (scenario.status === "missed") assert.match(scenario.reason ?? "", /^(missing|corrupt|incompatible)$/, `${scenario.id} names its reason`);
      if (scenario.status === "skipped") assert.notEqual((scenario.note ?? "").trim(), "", `${scenario.id} names why it could not run`);
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseCacheProofReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid report to bend one field at a time. */
function validReport(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DIR, "report-ok.json"), "utf8")) as Record<string, unknown>;
}

test("the reader refuses an unknown hazard, a duplicate hazard, and a missing hazard", () => {
  const unknown = validReport();
  (unknown["scenarios"] as { id: string }[])[1]!.id = "time-travel";
  assert.ok(parseCacheProofReport(unknown).problems.some((problem) => problem.code === "cache-proof.scenario" && problem.path === "/scenarios/1/id"));

  const duplicate = validReport();
  (duplicate["scenarios"] as { id: string }[])[1]!.id = "clean-hit";
  assert.ok(parseCacheProofReport(duplicate).problems.some((problem) => problem.code === "cache-proof.duplicate-scenario"));

  const missing = validReport();
  (missing["scenarios"] as unknown[]).pop();
  assert.ok(parseCacheProofReport(missing).problems.some((problem) => problem.code === "cache-proof.missing-scenario"));

  // A value that is not an object at all is one problem on the document.
  assert.deepEqual(parseCacheProofReport(null).problems.map((problem) => problem.code), ["cache-proof.type"]);
  assert.equal(parseCacheProofReport([]).problems[0]!.path, "");

  // A `scenarios` field that is not a list is one problem at `/scenarios`.
  const notAList = { version: 1, digest: "a".repeat(64), scenarios: "nope" };
  const problems = parseCacheProofReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["cache-proof.type"]);
  assert.equal(problems[0]!.path, "/scenarios");
});

test("a restore names its digest and a miss names its reason, so a reader never guesses", () => {
  const restored = validReport();
  delete (restored["scenarios"] as Record<string, unknown>[])[0]!["digest"];
  assert.ok(parseCacheProofReport(restored).problems.some((problem) => problem.code === "cache-proof.scenario" && problem.path === "/scenarios/0/digest"));

  const missed = validReport();
  delete (missed["scenarios"] as Record<string, unknown>[])[1]!["reason"];
  assert.ok(parseCacheProofReport(missed).problems.some((problem) => problem.code === "cache-proof.scenario" && problem.path === "/scenarios/1/reason"));
});

test("a report serializes to the same bytes its fixture holds, so the CLI writes what this test reads", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = parseCacheProofReport(fixture(entry.input));
    const report = parsed.report as CacheProofReport;
    const text = readFileSync(join(DIR, entry.input), "utf8");
    assert.equal(serializeCacheProofReport(report), text, `${entry.input} is already canonical`);
    assert.equal(text.endsWith("\n"), true, `${entry.input} ends with one line feed`);
  }
});

test("the text form names the counts and every hazard that did not restore", () => {
  const ok = parseCacheProofReport(fixture("report-ok.json")).report as CacheProofReport;
  assert.match(formatCacheProof(ok), /9 hazards, 5 restored, 4 missed, 0 skipped, 0 failed/);
  assert.match(formatCacheProof(ok), /missed: missing-entry \(missing\)/);

  const failed = parseCacheProofReport(fixture("report-failed.json")).report as CacheProofReport;
  assert.equal(cacheProofPasses(failed), false);
  assert.match(formatCacheProof(failed), /failed: fuzz-tamper/);
});
