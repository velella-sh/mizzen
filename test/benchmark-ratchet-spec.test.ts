// acc-0212-performance-ratchet-1: the performance budget ratchet is a versioned contract beside the budget. A valid
// ratchet reads without a problem, an unknown key or metric is refused at its path, the committed ratchet holds the
// committed budget at its own numbers, and a budget that raised a limit or dropped a case is a stable, positioned
// finding. The reader refuses the same document the gate refuses, so a loosened budget can never be mistaken for a
// tighter one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { DATA_BENCHMARK_RATCHET_VERSION } from "../src/contracts/version.ts";
import type { DataBenchmarkBudget, DataBenchmarkRatchet } from "../src/contracts/benchmark.ts";
import {
  DATA_BENCHMARK_CASES,
  DATA_BENCHMARK_METRICS,
  checkRatchet,
  ratchetOfBudget,
  readDataBenchmarkBudget,
  readDataBenchmarkRatchet,
} from "../src/runtime/benchmark.ts";

const read = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/benchmark/${name}`, import.meta.url)), "utf8"));
const committed = (path: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8"));

/** The committed budget, read through the same reader the gate uses. */
function budget(): DataBenchmarkBudget {
  const result = readDataBenchmarkBudget(committed("bench/budget.json"));
  assert.deepEqual(result.problems, [], JSON.stringify(result.problems));
  return result.budget!;
}

/** The committed budget as a mutable document, so a test can loosen one number or drop one row before reading it back. */
function mutableBudget(): { budgets: Record<string, Record<string, Record<string, number>>> } {
  return committed("bench/budget.json") as { budgets: Record<string, Record<string, Record<string, number>>> };
}

/** The committed ratchet, read through the same reader the gate uses. */
function ratchet(): DataBenchmarkRatchet {
  const result = readDataBenchmarkRatchet(committed("bench/ratchet.json"));
  assert.deepEqual(result.problems, [], JSON.stringify(result.problems));
  return result.ratchet!;
}

test("the ratchet contract is version 1 and names the four cases and four metrics", () => {
  assert.equal(DATA_BENCHMARK_RATCHET_VERSION, 1);
  assert.deepEqual(DATA_BENCHMARK_CASES, ["cold", "warm", "one-record", "search"]);
  assert.deepEqual(DATA_BENCHMARK_METRICS, ["ms", "cpuMs", "peakMb", "indexKb"]);
});

test("a valid ratchet reads without a problem and keeps every ceiling", () => {
  const result = readDataBenchmarkRatchet(read("valid-ratchet.json"));
  assert.deepEqual(result.problems, []);
  const ratchet = result.ratchet!;
  assert.equal(ratchet.budgets["10000"]!.cold!.cpuMs, 756000);
  assert.equal(ratchet.budgets["1000"]!.search!.indexKb, 2000);
  assert.equal(ratchet.note !== undefined, true);
});

test("a ratchet with a metric version 1 does not name is refused at that metric", () => {
  const result = readDataBenchmarkRatchet(read("unknown-key-ratchet.json"));
  assert.equal(result.ratchet, undefined);
  assert.deepEqual(result.problems.map((problem) => [problem.path, problem.code]), [
    ["/budgets/10000/cold/wallclock", "benchmark.unknown-key"],
  ]);
  assert.match(result.problems[0]!.message, /wallclock/);
});

test("a ratchet whose number is not a count is refused at its path", () => {
  const base = read("valid-ratchet.json") as { budgets: Record<string, Record<string, Record<string, unknown>>> };
  const broken = structuredClone(base);
  broken.budgets["1000"]!.cold!.cpuMs = -1;
  assert.ok(readDataBenchmarkRatchet(broken).problems.some((problem) => problem.path === "/budgets/1000/cold/cpuMs" && problem.code === "benchmark.number"));

  const text = structuredClone(base);
  text.budgets["1000"]!.cold!.cpuMs = "24000";
  assert.ok(readDataBenchmarkRatchet(text).problems.some((problem) => problem.path === "/budgets/1000/cold/cpuMs"));
});

test("a ratchet whose case is not one of the four is refused, and a document that is not an object is one problem", () => {
  const base = read("valid-ratchet.json") as { budgets: Record<string, Record<string, unknown>> };
  const broken = structuredClone(base);
  broken.budgets["1000"]!.lukewarm = { cpuMs: 1 };
  assert.ok(readDataBenchmarkRatchet(broken).problems.some((problem) => problem.path === "/budgets/1000/lukewarm" && problem.code === "benchmark.case"));

  for (const value of [null, 7, "ratchet", []]) {
    assert.equal(readDataBenchmarkRatchet(value).ratchet, undefined);
    assert.deepEqual(readDataBenchmarkRatchet(value).problems.map((problem) => problem.code), ["benchmark.invalid"]);
  }
});

test("the committed ratchet reads, and the committed budget is within it with nothing tightened", () => {
  const check = checkRatchet(budget(), ratchet());
  assert.deepEqual(check.findings, []);
  assert.equal(check.tightened, 0, "the committed budget already sits at the ratchet's numbers");
  assert.ok(check.next !== undefined);
  assert.deepEqual(check.next!.budgets, ratchet().budgets, "an unchanged budget leaves the ratchet as it is");
});

test("a budget that raised a limit is a benchmark.ratchet-loosened finding at the raised key", () => {
  const raised = mutableBudget();
  raised.budgets["10000"]!.cold!.cpuMs = 900000;
  const check = checkRatchet(raised as unknown as DataBenchmarkBudget, ratchet());
  assert.deepEqual(check.findings.map(({ code, metric, path }) => ({ code, metric, path })), [
    { code: "benchmark.ratchet-loosened", metric: "cpuMs", path: "/budgets/10000/cold/cpuMs" },
  ]);
  assert.equal(check.next, undefined, "a loosened budget yields no ratchet to write back");
});

test("a budget that dropped a case or a metric is a benchmark.ratchet-dropped finding", () => {
  const dropped = mutableBudget();
  delete dropped.budgets["1000"]!.warm;
  delete dropped.budgets["10000"]!.cold!.peakMb;
  const check = checkRatchet(dropped as unknown as DataBenchmarkBudget, ratchet());
  const found = check.findings.map(({ code, records, case: name, metric }) => [code, records, name, metric]);
  assert.deepEqual(found, [
    ["benchmark.ratchet-dropped", 1000, "warm", "ms"],
    ["benchmark.ratchet-dropped", 1000, "warm", "cpuMs"],
    ["benchmark.ratchet-dropped", 1000, "warm", "peakMb"],
    ["benchmark.ratchet-dropped", 10000, "cold", "peakMb"],
  ]);
});

test("a ratchet that holds a row below the budget's number tightens the next ratchet, and never loosens", () => {
  const lowered = mutableBudget();
  lowered.budgets["1000"]!.cold!.cpuMs = 12000; // below the committed ceiling 24000
  const check = checkRatchet(lowered as unknown as DataBenchmarkBudget, ratchet());
  assert.deepEqual(check.findings, []);
  assert.equal(check.tightened, 1);
  assert.equal(check.next!.budgets["1000"]!.cold!.cpuMs, 12000, "the lower number becomes the next ceiling");
  assert.equal(check.next!.budgets["1000"]!.cold!.peakMb, 650, "a row at its ceiling is untouched");
});

test("the loose fixture is refused with both a loosened and a dropped finding", () => {
  const loose = readDataBenchmarkRatchet(read("ratchet-loose.json")).ratchet!;
  const b = mutableBudget();
  delete b.budgets["10000"]!.warm; // the ratchet names it
  const check = checkRatchet(b as unknown as DataBenchmarkBudget, loose);
  const codes = check.findings.map((finding) => finding.code);
  assert.ok(codes.includes("benchmark.ratchet-loosened"), "1000/cold cpuMs is above the loose ceiling");
  assert.ok(codes.includes("benchmark.ratchet-dropped"), "10000/warm is named but absent");
  assert.equal(check.next, undefined, "a refused budget writes no ratchet");
});

test("ratchetOfBudget turns a budget into its own ceilings, so the files can be regenerated from one another", () => {
  const b = budget();
  const derived = ratchetOfBudget(b);
  assert.deepEqual(derived.budgets, ratchet().budgets, "the committed ratchet is exactly the committed budget's numbers");
  assert.deepEqual(checkRatchet(b, derived).findings, []);
});

test("the published schema accepts the valid ratchet, the committed ratchets, and refuses the unknown-key one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(fileURLToPath(new URL("../schema/benchmark-ratchet.schema.json", import.meta.url)), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  assert.equal(validate(read("valid-ratchet.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(committed("bench/ratchet.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(committed("bench/ratchet-large.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(read("unknown-key-ratchet.json")), false, "an unknown metric is refused by the schema too");
});

test("the check is order-independent: findings are sorted by records, case, then metric", () => {
  const both = mutableBudget();
  both.budgets["10000"]!.cold!.peakMb = 99999;
  both.budgets["1000"]!.warm!.cpuMs = 99999;
  const one = checkRatchet(both as unknown as DataBenchmarkBudget, ratchet()).findings.map((f) => f.path);
  const two = checkRatchet(mutableBudget() as unknown as DataBenchmarkBudget, ratchet()).findings;
  assert.deepEqual(two, [], "the untouched committed budget has no finding");
  assert.deepEqual(one, ["/budgets/1000/warm/cpuMs", "/budgets/10000/cold/peakMb"], "sorted by record count, then case");
});
