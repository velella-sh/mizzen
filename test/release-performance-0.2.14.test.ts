/**
 * The official performance baseline for 0.2.14 (#2260, #2261, #2262): the committed contract, history, and gate are
 * exercised rather than asserted from a document. The committed budget covers cold, warm, one-record, memory, search,
 * and gateway; the committed history fits every ceiling; a refused document exits with positioned stable codes; and a
 * regressed or missing baseline exits at the budget key where the ceiling lives. The release record lives in
 * `docs/release-performance-0.2.14.md`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { PerformanceBaselineBudget, PerformanceBaselineHistory } from "../src/contracts/performance-baseline.ts";
import { DATA_BENCHMARK_CASES } from "../src/runtime/benchmark.ts";
import {
  PERFORMANCE_BASELINE_GATEWAY_CASES,
  PERFORMANCE_BASELINE_SCOPE,
  checkPerformanceBaselineHistory,
  readPerformanceBaselineBudget,
  readPerformanceBaselineHistory,
} from "../src/runtime/performance-baseline.ts";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const SCRIPT = join(PACKAGE, "scripts/bench-baseline.ts");
const BUDGET = join(PACKAGE, "bench/budget.json");
const HISTORY = join(PACKAGE, "bench/history/performance-baseline.json");
const CASE = "acc-0214-final-performance-baseline";

/** Runs the baseline gate from the checkout and returns what it wrote. */
function gate(args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: PACKAGE, encoding: "utf8", timeout: 120_000 });
  return { status: result.status ?? 2, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

test(`${CASE}: the committed budget and history cover every dimension and fit every ceiling`, () => {
  const budgetResult = readPerformanceBaselineBudget(readFileSync(BUDGET, "utf8"), "bench/budget.json");
  assert.deepEqual(budgetResult.problems, []);
  const budget = budgetResult.budget as PerformanceBaselineBudget;
  assert.deepEqual(budget.scope, [...PERFORMANCE_BASELINE_SCOPE]);
  assert.deepEqual(Object.keys(budget.gateway), [...PERFORMANCE_BASELINE_GATEWAY_CASES]);
  assert.deepEqual(Object.keys(budget.budgets).sort((a, b) => Number(a) - Number(b)), ["1000", "10000"]);
  for (const records of Object.keys(budget.budgets)) {
    assert.deepEqual(Object.keys(budget.budgets[records] ?? {}).sort(), [...DATA_BENCHMARK_CASES].sort(), `${records} records budgets every case`);
  }

  const historyResult = readPerformanceBaselineHistory(readFileSync(HISTORY, "utf8"), "bench/history/performance-baseline.json");
  assert.deepEqual(historyResult.problems, []);
  const history = historyResult.history as PerformanceBaselineHistory;
  assert.deepEqual(history.scope, [...PERFORMANCE_BASELINE_SCOPE]);
  assert.deepEqual(
    history.records.filter((record) => record.kind === "gateway").map((record) => record.case),
    [...PERFORMANCE_BASELINE_GATEWAY_CASES],
  );
  for (const records of Object.keys(budget.budgets)) {
    for (const name of DATA_BENCHMARK_CASES) {
      assert.ok(
        history.records.some((record) => record.kind === "data" && record.records === Number(records) && record.case === name),
        `${records} records "${name}" is recorded`,
      );
    }
  }
  const check = checkPerformanceBaselineHistory(history, budget, budgetResult.posOf);
  assert.deepEqual(check.findings, []);
});

test(`${CASE}: the gate passes the committed pair and reports refused and regressed documents at their keys`, () => {
  const passed = gate([]);
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(passed.stderr, "");
  assert.match(passed.stdout, /^Official performance baseline: 12 records cover cold, warm, one-record, memory, search, gateway and fit .*bench\/budget\.json\n$/);
  assert.deepEqual(gate([]), passed, "two runs print the same bytes");

  const dir = mkdtempSync(join(tmpdir(), "mizzen-baseline-gate-"));
  try {
    const budget = JSON.parse(readFileSync(BUDGET, "utf8")) as Record<string, unknown>;
    const versioned = join(dir, "invalid-budget.json");
    writeFileSync(versioned, `${JSON.stringify({ ...budget, version: 2 }, null, 2)}\n`);
    const refusedBudget = gate(["--budget", versioned]);
    assert.equal(refusedBudget.status, 2);
    assert.match(refusedBudget.stderr, /invalid-budget\.json:\d+:\d+  performance-baseline\.version \/version: `version` must be 1\./);
    assert.deepEqual(gate(["--budget", versioned]), refusedBudget, "a refused document prints the same bytes every run");

    const history = JSON.parse(readFileSync(HISTORY, "utf8")) as { records: Record<string, unknown>[] };
    const regressed = join(dir, "regressed.json");
    const badHistory = structuredClone(history);
    const cold = badHistory.records.find((record) => record.kind === "data" && record.records === 1000 && record.case === "cold") as Record<string, unknown>;
    cold.ms = 999_999_999;
    writeFileSync(regressed, `${JSON.stringify(badHistory, null, 2)}\n`);
    const regression = gate(["--history", regressed]);
    assert.equal(regression.status, 1);
    assert.match(regression.stderr, /bench\/budget\.json:\d+:\d+  performance-baseline\.regressed \/budgets\/1000\/cold\/ms: /);
    assert.deepEqual(gate(["--history", regressed]), regression, "a regression prints the same bytes every run");

    const missing = join(dir, "missing-baseline.json");
    const gap = structuredClone(history);
    gap.records = gap.records.filter((record) => !(record.kind === "data" && record.records === 1000 && record.case === "cold"));
    writeFileSync(missing, `${JSON.stringify(gap, null, 2)}\n`);
    const gapResult = gate(["--history", missing]);
    assert.equal(gapResult.status, 1);
    assert.match(gapResult.stderr, /bench\/budget\.json:\d+:\d+  performance-baseline\.missing-baseline \/budgets\/1000\/cold: /);

    const malformed = join(dir, "malformed.json");
    writeFileSync(malformed, "{\n");
    const malformedResult = gate(["--history", malformed]);
    assert.equal(malformedResult.status, 2);
    assert.match(malformedResult.stderr, /malformed\.json:\d+:\d+  performance-baseline\.json /);

    const absent = gate(["--budget", join(dir, "absent.json")]);
    assert.equal(absent.status, 2);
    assert.match(absent.stderr, /^bench-baseline: .*absent\.json/);
    const unknown = gate(["--surprise"]);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /^bench-baseline: unknown option --surprise/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(`${CASE}: the contract, fixtures, and release record document the supported input`, () => {
  const contract = readFileSync(join(PACKAGE, "docs/performance-baseline.md"), "utf8");
  for (const name of [...PERFORMANCE_BASELINE_SCOPE, ...PERFORMANCE_BASELINE_GATEWAY_CASES]) {
    assert.ok(contract.includes(`"${name}"`) || contract.includes(`\`${name}\``), `contract names ${name}`);
  }
  for (const code of [
    "performance-baseline.json",
    "performance-baseline.type",
    "performance-baseline.unknown-key",
    "performance-baseline.version",
    "performance-baseline.scope",
    "performance-baseline.missing-scope",
    "performance-baseline.number",
    "performance-baseline.string",
    "performance-baseline.margin",
    "performance-baseline.budget",
    "performance-baseline.gateway",
    "performance-baseline.history",
    "performance-baseline.record",
    "performance-baseline.case",
    "performance-baseline.count",
    "performance-baseline.duplicate-record",
    "performance-baseline.missing-case",
    "performance-baseline.regressed",
    "performance-baseline.missing-baseline",
    "performance-baseline.missing-budget",
  ]) {
    assert.ok(contract.includes(code), `contract lists ${code}`);
  }
  assert.ok(contract.includes("PERFORMANCE_BASELINE_VERSION"));
  assert.ok(contract.includes("test/fixtures/performance-baseline/"));
  assert.ok(contract.includes("valid-budget.json") && contract.includes("invalid-history.json"));
  const release = readFileSync(join(PACKAGE, "docs/release-performance-0.2.14.md"), "utf8");
  assert.ok(release.includes("#2260") && release.includes("#2261") && release.includes("#2262") && release.includes("#2263"));
  assert.ok(release.includes("tarball SHA-256") && release.includes("commit"));
  assert.ok(release.includes(CASE));
  const scope = JSON.parse(readFileSync(join(PACKAGE, "release/scope.json"), "utf8")) as { features: { id: string; case?: string; test?: string; release?: string }[] };
  const features = scope.features.filter((feature) => feature.id.startsWith("final-performance-baseline-"));
  assert.deepEqual(features.map((feature) => feature.id), [
    "final-performance-baseline-1",
    "final-performance-baseline-2",
    "final-performance-baseline-3",
  ]);
  for (const feature of features) assert.equal(feature.release, "0.2.14");
  assert.equal(features[2]?.case, CASE);
});
