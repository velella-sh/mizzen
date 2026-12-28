// acc-0210-streaming-scale-1: the data benchmark's report and budget are a versioned contract. A valid document reads
// without a problem, an unknown key is refused at its path, an invalid value is refused with its code, and the
// committed budget reads through the same reader the release gate uses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DATA_BENCHMARK_VERSION } from "../src/contracts/version.ts";
import { readDataBenchmarkBudget, readDataBenchmarkReport, DATA_BENCHMARK_CASES } from "../src/runtime/benchmark.ts";

const read = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/benchmark/${name}`, import.meta.url)), "utf8"));
const budgetFile = (): unknown => JSON.parse(readFileSync(fileURLToPath(new URL("../bench/budget.json", import.meta.url)), "utf8"));

test("the contract is version 1 and names exactly the four cases", () => {
  assert.equal(DATA_BENCHMARK_VERSION, 1);
  assert.deepEqual(DATA_BENCHMARK_CASES, ["cold", "warm", "one-record", "search"]);
});

test("a valid report reads without a problem and keeps every measurement", () => {
  const result = readDataBenchmarkReport(read("valid-report.json"));
  assert.deepEqual(result.problems, []);
  const report = result.report!;
  assert.equal(report.node, "v24.22.3");
  assert.equal(report.runs, 3);
  assert.equal(report.measurements.length, 5);
  const cold = report.measurements.find((m) => m.records === 1000 && m.case === "cold")!;
  assert.deepEqual(cold.timings, { dataMs: 2400, renderMs: 700, outputsMs: 150, writeMs: 55 });
  const warm = report.measurements.find((m) => m.case === "warm")!;
  assert.equal(warm.timings, undefined, "the warm case ran no stage");
});

test("a report with a key version 1 does not name is refused at that key", () => {
  const result = readDataBenchmarkReport(read("unknown-key-report.json"));
  assert.equal(result.report, undefined);
  assert.deepEqual(result.problems.map((problem) => [problem.path, problem.code]), [
    ["/measurements/0/wallclock", "benchmark.unknown-key"],
  ]);
  assert.match(result.problems[0]!.message, /wallclock/);
});

test("a report whose measurement is missing a number or names another case is refused", () => {
  const base = read("valid-report.json") as { measurements: Record<string, unknown>[] };
  const missingPeak = structuredClone(base);
  delete missingPeak.measurements[0]!.peakMb;
  const missing = readDataBenchmarkReport(missingPeak);
  assert.equal(missing.report, undefined);
  assert.ok(missing.problems.some((problem) => problem.path === "/measurements/0/peakMb" && problem.code === "benchmark.number"));

  const oddCase = structuredClone(base);
  oddCase.measurements[0]!.case = "warm-ish";
  const refused = readDataBenchmarkReport(oddCase);
  assert.equal(refused.report, undefined);
  assert.ok(refused.problems.some((problem) => problem.path === "/measurements/0/case" && problem.code === "benchmark.case"));
});

test("worker timings inside a measurement's stages are optional, additive, and validated", () => {
  const base = read("valid-report.json") as { measurements: Record<string, unknown>[] };
  const withWorkers = structuredClone(base);
  withWorkers.measurements[0]!.timings = {
    dataMs: 2400,
    renderMs: 700,
    outputsMs: 150,
    writeMs: 55,
    workers: { count: 4, spawnMs: 1, transferMs: 2, initMs: 3, renderWaitMs: 4 },
  };
  const readWith = readDataBenchmarkReport(withWorkers);
  assert.deepEqual(readWith.problems, []);
  assert.deepEqual(readWith.report?.measurements[0]?.timings?.workers, { count: 4, spawnMs: 1, transferMs: 2, initMs: 3, renderWaitMs: 4 });

  const badCount = structuredClone(withWorkers);
  badCount.measurements[0]!.timings = { ...(badCount.measurements[0]!.timings as object), workers: { count: 0, spawnMs: 1, transferMs: 2, initMs: 3, renderWaitMs: 4 } };
  assert.ok(readDataBenchmarkReport(badCount).problems.some((problem) => problem.path === "/measurements/0/timings/workers/count"));
  const badField = structuredClone(withWorkers);
  badField.measurements[0]!.timings = { ...(badField.measurements[0]!.timings as object), workers: { count: 2, spawnMs: 1, transferMs: 2, initMs: 3, renderWaitMs: 4, extra: 1 } };
  assert.ok(readDataBenchmarkReport(badField).problems.some((problem) => problem.code === "benchmark.unknown-key" && problem.path.endsWith("/workers/extra")));
  const fractional = structuredClone(withWorkers);
  fractional.measurements[0]!.timings = { ...(fractional.measurements[0]!.timings as object), workers: { count: 2, spawnMs: 1.5, transferMs: 2, initMs: 3, renderWaitMs: 4 } };
  assert.ok(readDataBenchmarkReport(fractional).problems.some((problem) => problem.code === "benchmark.number" && problem.path === "/measurements/0/timings/workers/spawnMs"));
});

test("a report with a negative or non-finite number is refused", () => {
  const base = read("valid-report.json") as { measurements: Record<string, unknown>[] };
  const negative = structuredClone(base);
  negative.measurements[0]!.peakMb = -1;
  assert.ok(readDataBenchmarkReport(negative).problems.some((problem) => problem.path === "/measurements/0/peakMb"));

  const text = structuredClone(base);
  text.measurements[0]!.ms = "44054";
  assert.ok(readDataBenchmarkReport(text).problems.some((problem) => problem.path === "/measurements/0/ms"));
});

test("a budget row with a stage-timing object in place of a number is refused", () => {
  const base = read("valid-budget.json") as { budgets: Record<string, Record<string, Record<string, unknown>>> };
  base.budgets["1000"]!.cold!.cpuMs = { ms: 1 };
  const result = readDataBenchmarkBudget(base);
  assert.equal(result.budget, undefined);
  assert.ok(result.problems.some((problem) => problem.path === "/budgets/1000/cold/cpuMs" && problem.code === "benchmark.number"));
});

test("a valid budget reads without a problem, and a row with an unknown key is refused", () => {
  const valid = readDataBenchmarkBudget(read("valid-budget.json"));
  assert.deepEqual(valid.problems, []);
  assert.equal(valid.budget!.budgets["10000"]!.cold!.cpuMs, 756000);

  const unknown = readDataBenchmarkBudget(read("unknown-key-budget.json"));
  assert.equal(unknown.budget, undefined);
  assert.deepEqual(unknown.problems.map((problem) => [problem.path, problem.code]), [
    ["/budgets/10000/cold/warm", "benchmark.unknown-key"],
  ]);
});

test("the committed budget reads through the contract the release gate uses", () => {
  const result = readDataBenchmarkBudget(budgetFile());
  assert.deepEqual(result.problems, []);
  const budget = result.budget!;
  assert.deepEqual(Object.keys(budget.budgets).sort((a, b) => Number(a) - Number(b)), ["1000", "10000"]);
  for (const records of Object.keys(budget.budgets)) {
    for (const name of Object.keys(budget.budgets[records]!)) {
      assert.ok(DATA_BENCHMARK_CASES.includes(name as (typeof DATA_BENCHMARK_CASES)[number]), `${records}/${name} is a case`);
    }
  }
});

test("a document that is not an object is refused, not read", () => {
  for (const value of [null, 7, "report", []]) {
    assert.equal(readDataBenchmarkReport(value).report, undefined);
    assert.equal(readDataBenchmarkBudget(value).budget, undefined);
  }
});
