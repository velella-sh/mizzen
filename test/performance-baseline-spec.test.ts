/**
 * The Official Performance Baseline contract (#2260–#2262): the six-item scope, the valid and invalid fixtures, the
 * positioned readers, and the history-versus-budget check. The committed `bench/budget.json` and
 * `bench/history/performance-baseline.json` are read through the same public readers, so the fixtures and the real
 * baseline cannot drift apart.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PERFORMANCE_BASELINE_VERSION } from "../src/contracts/version.ts";
import type {
  PerformanceBaselineBudget,
  PerformanceBaselineHistory,
} from "../src/contracts/performance-baseline.ts";
import {
  PERFORMANCE_BASELINE_GATEWAY_CASES,
  PERFORMANCE_BASELINE_SCOPE,
  checkPerformanceBaselineHistory,
  formatPerformanceBaselineFinding,
  formatPerformanceBaselineProblem,
  readPerformanceBaselineBudget,
  readPerformanceBaselineHistory,
} from "../src/runtime/performance-baseline.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIR = join(ROOT, "test/fixtures/performance-baseline");

function fixture(name: string): string {
  return readFileSync(join(DIR, name), "utf8");
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readBudget(text: string | object, file = "budget.json") {
  return readPerformanceBaselineBudget(typeof text === "string" ? text : JSON.stringify(text, null, 2), file);
}

function readHistory(text: string | object, file = "history.json") {
  return readPerformanceBaselineHistory(typeof text === "string" ? text : JSON.stringify(text, null, 2), file);
}

test("version 1 names the six scope items and four gateway cases in canonical order", () => {
  assert.equal(PERFORMANCE_BASELINE_VERSION, 1);
  assert.deepEqual(PERFORMANCE_BASELINE_SCOPE, ["cold", "warm", "one-record", "memory", "search", "gateway"]);
  assert.deepEqual(PERFORMANCE_BASELINE_GATEWAY_CASES, ["startup", "snapshot", "session", "concurrent"]);
});

test("the valid fixtures and the committed baseline parse and fit their budget", () => {
  const budget = readBudget(fixture("valid-budget.json"), "valid-budget.json");
  assert.deepEqual(budget.problems, []);
  const parsedBudget = budget.budget as PerformanceBaselineBudget;
  assert.equal(parsedBudget.version, 1);
  assert.deepEqual(parsedBudget.scope, [...PERFORMANCE_BASELINE_SCOPE]);
  assert.deepEqual(Object.keys(parsedBudget.gateway), [...PERFORMANCE_BASELINE_GATEWAY_CASES]);

  const history = readHistory(fixture("valid-history.json"), "valid-history.json");
  assert.deepEqual(history.problems, []);
  const parsedHistory = history.history as PerformanceBaselineHistory;
  assert.equal(parsedHistory.records.filter((record) => record.kind === "data").length, 8);
  assert.equal(parsedHistory.records.filter((record) => record.kind === "gateway").length, 4);

  assert.deepEqual(checkPerformanceBaselineHistory(parsedHistory, parsedBudget, budget.posOf), { findings: [] });

  const committedBudget = readBudget(readFileSync(join(ROOT, "bench/budget.json"), "utf8"), "bench/budget.json");
  assert.deepEqual(committedBudget.problems, []);
  const committedHistory = readHistory(
    readFileSync(join(ROOT, "bench/history/performance-baseline.json"), "utf8"),
    "bench/history/performance-baseline.json",
  );
  assert.deepEqual(committedHistory.problems, []);
  assert.deepEqual(
    checkPerformanceBaselineHistory(
      committedHistory.history as PerformanceBaselineHistory,
      committedBudget.budget as PerformanceBaselineBudget,
      committedBudget.posOf,
    ),
    { findings: [] },
  );
  // The valid fixtures mirror the committed baseline, so a fixture edit cannot silently diverge.
  assert.deepEqual(parsedBudget, committedBudget.budget);
  assert.deepEqual(parsedHistory, committedHistory.history);
});

test("the invalid budget fixture pins every stable code at its positioned path", () => {
  const text = fixture("invalid-budget.json");
  const result = readBudget(text, "invalid-budget.json");
  assert.equal(result.budget, undefined);
  assert.deepEqual(
    result.problems.map((problem) => `${problem.code} ${problem.path}`),
    [
      "performance-baseline.unknown-key /budgets/1000/cold/bogus",
      "performance-baseline.budget /budgets/1000/nope",
      "performance-baseline.number /budgets/1000/warm/ms",
      "performance-baseline.budget /budgets/abc",
      "performance-baseline.missing-case /gateway/concurrent",
      "performance-baseline.missing-case /gateway/session",
      "performance-baseline.number /gateway/snapshot/ms",
      "performance-baseline.unknown-key /gateway/startup/extra",
      "performance-baseline.number /gateway/startup/ms",
      "performance-baseline.unknown-key /gateway/unknown",
      "performance-baseline.number /margin/cpuMs",
      "performance-baseline.missing-scope /scope",
      "performance-baseline.unknown-key /unexpected",
      "performance-baseline.version /version",
    ],
  );
  for (const problem of result.problems) {
    assert.ok(problem.pos, `${problem.code} ${problem.path} has a source position`);
    assert.equal(problem.pos.file, "invalid-budget.json");
    assert.ok(problem.pos.line >= 1 && problem.pos.column >= 1);
  }
  const version = result.problems.find((problem) => problem.code === "performance-baseline.version");
  assert.equal(version?.pos?.file, "invalid-budget.json");
  assert.equal(version?.pos?.line, 2);
  assert.equal(version?.pos?.column, 3);
  assert.equal(result.posOf("/gateway/startup/ms")?.line, 15);
  assert.ok(result.posOf("/gateway/startup/extra"));
});

test("the invalid history fixture pins every stable code at its positioned path", () => {
  const result = readHistory(fixture("invalid-history.json"), "invalid-history.json");
  assert.equal(result.history, undefined);
  assert.deepEqual(
    result.problems.map((problem) => `${problem.code} ${problem.path}`),
    [
      "performance-baseline.unknown-key /extra",
      "performance-baseline.missing-case /records",
      "performance-baseline.missing-case /records",
      "performance-baseline.missing-case /records",
      "performance-baseline.duplicate-record /records/1",
      "performance-baseline.case /records/2/case",
      "performance-baseline.number /records/2/cpuMs",
      "performance-baseline.number /records/2/ms",
      "performance-baseline.number /records/2/peakMb",
      "performance-baseline.record /records/2/records",
      "performance-baseline.unknown-key /records/2/surprise",
      "performance-baseline.count /records/3/calls",
      "performance-baseline.count /records/3/fingerprints",
      "performance-baseline.count /records/3/rebuilds",
      "performance-baseline.record /records/4/kind",
      "performance-baseline.history /records/5",
      "performance-baseline.missing-scope /scope",
      "performance-baseline.version /version",
    ],
  );
  for (const problem of result.problems) {
    assert.ok(problem.pos, `${problem.code} ${problem.path} has a source position`);
    assert.equal(problem.pos.file, "invalid-history.json");
  }
  const duplicate = result.problems.find((problem) => problem.code === "performance-baseline.duplicate-record");
  assert.equal(duplicate?.pos?.file, "invalid-history.json");
  assert.equal(duplicate?.pos?.line, 7);
  assert.equal(duplicate?.pos?.column, 5);
});

test("malformed JSON, duplicate keys, and non-object documents are refused with stable codes", () => {
  const malformed = readBudget('{\n  "version": 1,\n  "scope": [\n', "broken.json");
  assert.equal(malformed.budget, undefined);
  assert.equal(malformed.problems[0]?.code, "performance-baseline.json");
  assert.equal(malformed.problems[0]?.pos?.line, 4);

  const duplicate = readHistory('{\n  "version": 1,\n  "version": 1,\n  "scope": [],\n  "records": []\n}\n', "dup.json");
  assert.equal(duplicate.history, undefined);
  assert.equal(duplicate.problems[0]?.code, "performance-baseline.json");
  assert.match(duplicate.problems[0]?.message ?? "", /Duplicate key/);
  assert.equal(duplicate.problems[0]?.pos?.line, 3);

  for (const [reader, code] of [
    [readBudget, "performance-baseline.type"],
    [readHistory, "performance-baseline.type"],
  ] as const) {
    const result = reader("[]", "array.json");
    assert.equal(result.problems.length, 1);
    assert.equal(result.problems[0]?.code, code);
    assert.equal(result.problems[0]?.pos?.line, 1);
  }
});

test("scope, gateway, and history shape rules refuse missing or out-of-order entries", () => {
  const validBudget = JSON.parse(fixture("valid-budget.json")) as Record<string, unknown>;
  const validHistory = JSON.parse(fixture("valid-history.json")) as Record<string, unknown>;

  for (const [scope, code] of [
    [undefined, "performance-baseline.missing-scope"],
    ["cold", "performance-baseline.scope"],
    [["cold", "cold"], "performance-baseline.scope"],
    [["cold", "warm", "one-record", "memory", "search", "extra"], "performance-baseline.scope"],
    [["gateway", "cold", "warm", "one-record", "memory", "search"], "performance-baseline.scope"],
  ] as const) {
    const budget = { ...validBudget, scope };
    const result = readBudget(budget);
    assert.equal(result.budget, undefined);
    assert.ok(result.problems.some((problem) => problem.code === code), `${JSON.stringify(scope)} -> ${code}`);
  }
  const missingScope = { ...validBudget, scope: undefined };
  assert.equal(readBudget(missingScope).problems[0]?.code, "performance-baseline.missing-scope");

  const gatewayMissing = { ...validBudget, gateway: undefined };
  assert.equal(readBudget(gatewayMissing).problems[0]?.code, "performance-baseline.gateway");
  const gatewayRow = { ...validBudget, gateway: { ...(validBudget.gateway as object), startup: "fast" } };
  assert.ok(readBudget(gatewayRow).problems.some((problem) => problem.code === "performance-baseline.gateway"));

  const historyNoRecords = { ...validHistory, records: [] };
  assert.equal(readHistory(historyNoRecords).problems[0]?.code, "performance-baseline.history");
  const records = validHistory.records as unknown[];
  const gatewayOnly = { ...validHistory, records: records.filter((row) => (row as { kind?: string }).kind === "gateway") };
  assert.ok(readHistory(gatewayOnly).problems.some((problem) => problem.code === "performance-baseline.history"));
  for (const bad of [
    { ...validHistory, records: [42] },
    { ...validHistory, records: [{ kind: "data", records: 1000, case: "cold", ms: 1, peakMb: 1, extra: 1 }] },
    { ...validHistory, records: [{ kind: "gateway", case: "cold", ms: 1, perCallMs: 1, calls: 1, fingerprints: 1, rebuilds: 0 }] },
    { ...validHistory, records: [{ kind: "gateway", case: "startup", ms: 1, perCallMs: 1, calls: 1, fingerprints: 1, rebuilds: 0 }, { kind: "gateway", case: "startup", ms: 1, perCallMs: 1, calls: 1, fingerprints: 1, rebuilds: 0 }] },
  ]) {
    assert.equal(readHistory(bad).history, undefined);
  }
});

test("history regressions, missing baselines, and missing budget rows are located at budget keys", () => {
  const budgetResult = readBudget(fixture("valid-budget.json"), "valid-budget.json");
  const budget = clone(budgetResult.budget as PerformanceBaselineBudget) as unknown as {
    budgets: Record<string, Record<string, { ms: number; cpuMs?: number; peakMb: number; indexKb?: number }>>;
    gateway: Record<string, { ms: number }>;
  };
  const historyText = fixture("valid-history.json");
  const history = clone(JSON.parse(historyText)) as {
    records: Record<string, unknown>[];
  };
  const cold = history.records.find((row) => row.kind === "data" && row.records === 1000 && row.case === "cold") as Record<string, unknown>;
  cold.cpuMs = 30000;
  const search = history.records.find((row) => row.kind === "data" && row.records === 1000 && row.case === "search") as Record<string, unknown>;
  search.peakMb = 900;
  search.indexKb = 9000;
  const warm = history.records.find((row) => row.kind === "data" && row.records === 1000 && row.case === "warm") as Record<string, unknown>;
  warm.ms = 999999;
  const startup = history.records.find((row) => row.kind === "gateway" && row.case === "startup") as Record<string, unknown>;
  startup.ms = 999999;
  history.records.push({ kind: "data", records: 5000, case: "cold", ms: 10, peakMb: 10 });

  const gappy = readHistory(history, "history-regressed.json");
  assert.deepEqual(gappy.problems, []);
  const gappyHistory = clone(gappy.history as PerformanceBaselineHistory) as unknown as { records: Record<string, unknown>[] };
  gappyHistory.records = gappyHistory.records.filter((row) => !(row.kind === "gateway" && row.case === "snapshot"));
  const rereadBudget = readBudget(budgetResult.budget as PerformanceBaselineBudget, "budget.json");
  const check = checkPerformanceBaselineHistory(
    gappyHistory as unknown as PerformanceBaselineHistory,
    rereadBudget.budget as PerformanceBaselineBudget,
    budgetResult.posOf,
  );
  const pairs = check.findings.map((item) => `${item.code} ${item.path}`);
  assert.deepEqual(pairs, [
    "performance-baseline.regressed /budgets/1000/cold/cpuMs",
    "performance-baseline.regressed /budgets/1000/search/indexKb",
    "performance-baseline.regressed /budgets/1000/search/peakMb",
    "performance-baseline.regressed /budgets/1000/warm/ms",
    "performance-baseline.missing-budget /budgets/5000/cold",
    "performance-baseline.missing-baseline /gateway/snapshot",
    "performance-baseline.regressed /gateway/startup/ms",
  ]);
  for (const item of check.findings) {
    assert.ok(item.pos, `${item.code} ${item.path} points at a budget line`);
    assert.equal(item.pos.file, "valid-budget.json");
  }
  assert.match(formatPerformanceBaselineFinding(check.findings[0]!), /^valid-budget\.json:\d+:\d+  performance-baseline\.regressed \/budgets\/1000\/cold\/cpuMs:/);
  const noPos = { code: "performance-baseline.regressed", path: "/gateway/startup/ms", message: "Over." };
  assert.equal(formatPerformanceBaselineFinding(noPos), "<baseline>  performance-baseline.regressed /gateway/startup/ms: Over.");
  assert.equal(
    formatPerformanceBaselineProblem({ path: "/version", code: "performance-baseline.version", message: "Bad." }, "budget.json"),
    "budget.json  performance-baseline.version /version: Bad.",
  );

  // A history missing a data record fails against the full budget, and a budget dropping a row reports the extra record.
  const withoutWarm = clone(gappyHistory) as { records: Record<string, unknown>[] };
  withoutWarm.records = withoutWarm.records.filter((row) => !(row.kind === "data" && row.records === 1000 && row.case === "warm"));
  const missingData = checkPerformanceBaselineHistory(
    withoutWarm as unknown as PerformanceBaselineHistory,
    rereadBudget.budget as PerformanceBaselineBudget,
    rereadBudget.posOf,
  );
  assert.ok(missingData.findings.some((item) => item.code === "performance-baseline.missing-baseline" && item.path === "/budgets/1000/warm"));
  budget.budgets["1000"] = { cold: budget.budgets["1000"]!.cold as never };
  const reducedBudget = readBudget({ ...budgetResult.budget, budgets: budget.budgets }, "reduced.json");
  assert.ok(reducedBudget.budget);
  const reducedCheck = checkPerformanceBaselineHistory(
    gappyHistory as unknown as PerformanceBaselineHistory,
    reducedBudget.budget as PerformanceBaselineBudget,
    reducedBudget.posOf,
  );
  assert.ok(reducedCheck.findings.some((item) => item.code === "performance-baseline.missing-budget" && item.path === "/budgets/1000/warm"));
});
