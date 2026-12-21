/**
 * Checks the Official Performance Baseline: reads `bench/budget.json` and `bench/history/performance-baseline.json` with
 * the positioned readers, then checks every recorded baseline against its budget ceiling.
 *
 * Usage: node scripts/bench-baseline.ts [--budget bench/budget.json] [--history bench/history/performance-baseline.json]
 *
 * Exit codes: 0 when both documents parse and every baseline fits; 1 when a baseline regresses or is missing; 2 when a
 * document is refused or unreadable. Diagnostics print as `file:line:column  code pointer: message`.
 */
import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkPerformanceBaselineHistory,
  formatPerformanceBaselineFinding,
  formatPerformanceBaselineProblem,
  readPerformanceBaselineBudget,
  readPerformanceBaselineHistory,
} from "../src/runtime/performance-baseline.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function flag(args: readonly string[], name: string, fallback: string): string {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) {
    console.error(`bench-baseline: --${name} needs a path`);
    process.exit(2);
  }
  return value;
}

const args = process.argv.slice(2);
const unknown = args.filter((arg, index) => arg.startsWith("--") && !["--budget", "--history", "--check"].includes(arg) && args[index - 1] !== "--budget" && args[index - 1] !== "--history");
if (unknown.length > 0) {
  console.error(`bench-baseline: unknown option ${unknown[0]}`);
  process.exit(2);
}

const pathOf = (value: string): string => (isAbsolute(value) ? value : resolve(process.cwd(), value));
const budgetPath = pathOf(flag(args, "budget", resolve(ROOT, "bench/budget.json")));
const historyPath = pathOf(flag(args, "history", resolve(ROOT, "bench/history/performance-baseline.json")));

let budgetText: string;
let historyText: string;
try {
  budgetText = readFileSync(budgetPath, "utf8");
  historyText = readFileSync(historyPath, "utf8");
} catch (error) {
  console.error(`bench-baseline: ${(error as Error).message}`);
  process.exit(2);
}

const budget = readPerformanceBaselineBudget(budgetText, budgetPath);
if (budget.budget === undefined) {
  for (const problem of budget.problems) console.error(formatPerformanceBaselineProblem(problem, budgetPath));
  process.exit(2);
}
const history = readPerformanceBaselineHistory(historyText, historyPath);
if (history.history === undefined) {
  for (const problem of history.problems) console.error(formatPerformanceBaselineProblem(problem, historyPath));
  process.exit(2);
}

const check = checkPerformanceBaselineHistory(history.history, budget.budget, budget.posOf);
if (check.findings.length > 0) {
  for (const finding of check.findings) console.error(formatPerformanceBaselineFinding(finding, budgetPath));
  process.exit(1);
}

console.log(
  `Official performance baseline: ${history.history.records.length} records cover ${budget.budget.scope.join(", ")} and fit ${budgetPath}`,
);
