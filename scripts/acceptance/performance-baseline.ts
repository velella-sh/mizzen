/**
 * The `acc-0214-final-performance-baseline` acceptance case (#2263): the two public entry points the epic names,
 * `bench/budget.json` and `bench/history/`, read twice beside an installed tarball. The case reads the committed budget
 * and baseline history, proves both parse with no problem and the history fits every data, memory, search, and gateway
 * ceiling, then runs the installed `mizzen mcp --benchmark` twice over fresh sites: the gateway measurements and their
 * deterministic counts agree on both runs and fit the gateway ceilings. The scenario returns one line a verified-change
 * test matches; that test records the test identifier, the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  PerformanceBaselineBudget,
  PerformanceBaselineHistory,
} from "../../src/contracts/performance-baseline.ts";
import type { SessionBenchmarkReport } from "../../src/contracts/session-benchmark.ts";
import { DATA_BENCHMARK_CASES } from "../../src/runtime/benchmark.ts";
import {
  PERFORMANCE_BASELINE_GATEWAY_CASES,
  PERFORMANCE_BASELINE_SCOPE,
  checkPerformanceBaselineHistory,
  readPerformanceBaselineBudget,
  readPerformanceBaselineHistory,
} from "../../src/runtime/performance-baseline.ts";
import type { CaseContext } from "./cases.ts";

/** The package the case runs from, so the public baseline files are read beside the installed tarball. */
const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a two-page site into `dir` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Performance Baseline\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "page-1.md": "---\ntitle: Page 1\n---\n# Page 1\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Runs the installed gateway benchmark once against a fresh site and returns its report and text. */
function runGateway(name: string, dir: string, themeDir: string, mizzen: CaseContext["mizzen"]): { report: SessionBenchmarkReport; text: string; site: string } {
  const site = writeSite(join(dir, name));
  const result = mizzen(["mcp", site, "--theme", themeDir, "--benchmark", "--runs", "1"], dir);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return { report: JSON.parse(result.stdout) as SessionBenchmarkReport, text: result.stdout, site };
}

/** The measurement counts: the deterministic half every gateway run must agree on. */
function gatewayCounts(report: SessionBenchmarkReport): readonly (readonly [string, number, number, number])[] {
  return report.measurements.map((row) => [row.case, row.calls, row.fingerprints, row.rebuilds] as const);
}

/** Reads and checks the committed public baseline once. */
function readCommittedBaseline(): {
  budget: PerformanceBaselineBudget;
  history: PerformanceBaselineHistory;
  findings: readonly string[];
} {
  const budgetResult = readPerformanceBaselineBudget(readFileSync(join(PACKAGE, "bench/budget.json"), "utf8"), "bench/budget.json");
  assert.deepEqual(budgetResult.problems, [], "bench/budget.json parses with no problem");
  assert.ok(budgetResult.budget, "bench/budget.json returns a budget");
  const historyResult = readPerformanceBaselineHistory(
    readFileSync(join(PACKAGE, "bench/history/performance-baseline.json"), "utf8"),
    "bench/history/performance-baseline.json",
  );
  assert.deepEqual(historyResult.problems, [], "bench/history/performance-baseline.json parses with no problem");
  assert.ok(historyResult.history, "bench/history/performance-baseline.json returns a history");
  const check = checkPerformanceBaselineHistory(historyResult.history, budgetResult.budget, budgetResult.posOf);
  const findings = check.findings;
  assert.equal(findings.length, 0, "every recorded baseline fits the budget");
  assert.deepEqual(budgetResult.budget.scope, [...PERFORMANCE_BASELINE_SCOPE], "the budget names every scope item");
  assert.deepEqual(historyResult.history.scope, [...PERFORMANCE_BASELINE_SCOPE], "the history names every scope item");
  const gatewayRecords = historyResult.history.records.filter((record) => record.kind === "gateway").map((record) => record.case);
  assert.deepEqual(gatewayRecords, [...PERFORMANCE_BASELINE_GATEWAY_CASES], "the history records every gateway case");
  const budgetCounts = Object.keys(budgetResult.budget.budgets).sort((a, b) => Number(a) - Number(b));
  assert.ok(budgetCounts.length > 0, "the budget names at least one record count");
  for (const records of budgetCounts) {
    assert.deepEqual(
      Object.keys(budgetResult.budget.budgets[records] ?? {}).sort(),
      [...DATA_BENCHMARK_CASES].sort(),
      `${records} records budgets every data case`,
    );
  }
  return {
    budget: budgetResult.budget,
    history: historyResult.history,
    findings: findings.map((finding) => `${finding.code} ${finding.path}`),
  };
}

export function acceptPerformanceBaseline({ dir, mizzen }: CaseContext): string {
  const firstBaseline = readCommittedBaseline();
  const secondBaseline = readCommittedBaseline();
  assert.deepEqual(firstBaseline, secondBaseline, "two baseline reads agree on every value and finding");

  const themeDir = writeMinimalTheme(dir);
  const first = runGateway("first", dir, themeDir, mizzen);
  const second = runGateway("second", dir, themeDir, mizzen);

  assert.equal(first.report.version, 1, "the gateway report is version 1");
  assert.deepEqual(first.report.measurements.map((row) => row.case), [...PERFORMANCE_BASELINE_GATEWAY_CASES], "every gateway case, in order");
  assert.deepEqual(gatewayCounts(first.report), gatewayCounts(second.report), "two runs agree on every gateway count");
  assert.deepEqual(gatewayCounts(first.report), [
    ["startup", 1, 1, 1],
    ["snapshot", 1, 1, 1],
    ["session", 24, 24, 0],
    ["concurrent", 8, 1, 0],
  ]);
  assert.match(first.report.digest, /^[0-9a-f]{64}$/, "the digest is a SHA-256");
  assert.equal(first.report.digest, second.report.digest, "two runs write the same output digest");
  assert.equal(first.text.includes(dir), false, "no absolute path leaks into the report");
  assert.equal(existsSync(join(first.site, "bench-0.md")), false, "the gateway benchmark wrote no page into the source site");

  // The installed gateway measurements fit the committed gateway ceilings on both runs.
  for (const report of [first.report, second.report]) {
    for (const row of report.measurements) {
      assert.ok(row.ms >= 0 && row.ms <= firstBaseline.budget.gateway[row.case].ms, `gateway ${row.case} fits its committed ceiling`);
      assert.ok(row.perCallMs >= 0, `gateway ${row.case} reports non-negative per-call time`);
    }
  }

  const gateway = first.report.measurements.map((row) => row.case).join(", ");
  return `official performance baseline read twice from the installed package: ${firstBaseline.history.records.length} records cover cold, warm, one-record, memory, search, and gateway (${gateway}); every record fits bench/budget.json, and both gateway runs agree on ${first.report.digest.slice(0, 12)} and every count`;
}
