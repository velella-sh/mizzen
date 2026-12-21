/**
 * The MCP and Session Efficiency contract (`0213-gateway-efficiency`, #2224–#2227): version 1 of
 * `schema/session-benchmark.schema.json`, its reader, and the checked-in valid and invalid reports.
 *
 * The fixtures are the contract in examples: a clean report measures all four cases in canonical order; an unknown key is
 * refused at its path instead of guessed; the invalid document pins every shape this version refuses — the version, the
 * strings, the counts, and a case that is unknown, duplicated, or missing. The valid fixture is also validated against
 * the published JSON schema, so the schema the package ships and the reader agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { SESSION_BENCHMARK_VERSION } from "../src/contracts/version.ts";
import type { SessionBenchmarkReport } from "../src/contracts/session-benchmark.ts";
import {
  formatSessionBenchmark,
  readSessionBenchmarkReport,
  serializeSessionBenchmarkReport,
  SESSION_BENCHMARK_CASES,
} from "../src/runtime/session-benchmark.ts";

const DIR = new URL("./fixtures/agent-gateway/session-benchmark/", import.meta.url);

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, DIR), "utf8"));
}

test("the contract pins version 1 and the four cases in report order", () => {
  assert.equal(SESSION_BENCHMARK_VERSION, 1);
  assert.deepEqual([...SESSION_BENCHMARK_CASES], ["startup", "snapshot", "session", "concurrent"]);
});

test("the published schema accepts the valid report and refuses both invalid ones", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/session-benchmark.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  assert.equal(validate(fixture("report-ok.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(fixture("report-unknown-key.json")), false, "the schema refuses an unknown key");
  assert.equal(validate(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
});

test("the valid report parses to every case, in canonical order, with its counts", () => {
  const parsed = readSessionBenchmarkReport(fixture("report-ok.json"));
  assert.deepEqual(parsed.problems, []);
  const report = parsed.report as SessionBenchmarkReport;
  assert.equal(report.version, 1);
  assert.equal(report.runs, 3);
  assert.match(report.digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(report.measurements.map((row) => row.case), [...SESSION_BENCHMARK_CASES]);
  for (const row of report.measurements) {
    assert.ok(row.calls >= 1, `${row.case} performed at least one call`);
    assert.ok(row.ms >= 0 && row.perCallMs >= 0, `${row.case} has non-negative times`);
    assert.ok(Number.isInteger(row.fingerprints) && row.fingerprints >= 0, `${row.case} has a whole fingerprint count`);
    assert.ok(Number.isInteger(row.rebuilds) && row.rebuilds >= 0, `${row.case} has a whole build count`);
  }
  // The concurrent batch is the case the optimization is about: one source walk for the whole batch.
  assert.equal(report.measurements.find((row) => row.case === "concurrent")!.fingerprints, 1);
});

test("the serializer writes the canonical order even when the input order is reversed", () => {
  const report = readSessionBenchmarkReport(fixture("report-ok.json")).report as SessionBenchmarkReport;
  const once = serializeSessionBenchmarkReport(report);
  assert.match(once, /\n$/, "the serialized report ends with one newline");
  const reversed: SessionBenchmarkReport = { ...report, measurements: [...report.measurements].reverse() };
  assert.equal(serializeSessionBenchmarkReport(reversed), once, "measurement order is canonicalized");
  assert.match(formatSessionBenchmark(report), /^session benchmark: startup .*concurrent .*\n$/);
});

test("the reader refuses an unknown key at its own path", () => {
  const parsed = readSessionBenchmarkReport(fixture("report-unknown-key.json"));
  assert.equal(parsed.report, undefined);
  assert.deepEqual(
    parsed.problems.map((problem) => [problem.path, problem.code]),
    [
      ["/measurements/0/extra", "session-benchmark.unknown-key"],
      ["/note", "session-benchmark.unknown-key"],
    ],
  );
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "");
});

test("the invalid report gives one positioned problem for every shape this version refuses", () => {
  const parsed = readSessionBenchmarkReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const byPath = new Map(parsed.problems.map((problem) => [problem.path, problem.code] as const));
  assert.equal(byPath.get("/version"), "session-benchmark.version");
  assert.equal(byPath.get("/node"), "session-benchmark.string");
  assert.equal(byPath.get("/platform"), "session-benchmark.string");
  assert.equal(byPath.get("/arch"), "session-benchmark.string");
  assert.equal(byPath.get("/runs"), "session-benchmark.runs");
  assert.equal(byPath.get("/digest"), "session-benchmark.digest");
  assert.equal(byPath.get("/measurements/1/ms"), "session-benchmark.number");
  assert.equal(byPath.get("/measurements/1/calls"), "session-benchmark.calls");
  assert.equal(byPath.get("/measurements/1/fingerprints"), "session-benchmark.count");
  assert.equal(byPath.get("/measurements/2/case"), "session-benchmark.case");
  assert.equal(byPath.get("/measurements/3/case"), "session-benchmark.duplicate-case");
  assert.equal(
    parsed.problems.filter((problem) => problem.code === "session-benchmark.missing-case").length,
    2,
    "session and concurrent are missing; snapshot is present but its row is invalid",
  );
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "");
});

test("a document that is not an object, or measurements that are not a list, is one positioned problem", () => {
  assert.deepEqual(readSessionBenchmarkReport(null).problems.map((problem) => [problem.path, problem.code]), [
    ["", "session-benchmark.type"],
  ]);
  assert.equal(readSessionBenchmarkReport([]).problems[0]!.path, "");

  const valid = fixture("report-ok.json") as Record<string, unknown>;
  const notAList = { ...valid, measurements: "nope" };
  const problems = readSessionBenchmarkReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => [problem.path, problem.code]), [["/measurements", "session-benchmark.measurements"]]);
});
