/**
 * The Maintainability Gates runner: analyze a package against its budget, decide each gate, and write the report.
 *
 * This module is the executable core. `npm run test:coverage` and `npm run gates` reach it through `scripts/gates.ts`,
 * and the compiled package reaches the same code at `dist/gates/run.js`, so the check a contributor runs locally and the
 * check the installed-package case runs are one implementation. It reads `maintenance/budget.json` and the tree, and with
 * `--coverage <lcov>` it also checks line coverage from the report `npm run test:coverage` writes. Every finding names a
 * stable code and, where it can, the exact source line. Without `--coverage` the coverage gate is `skipped`, not silently
 * passed, so a run that could not measure coverage says so.
 */
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import type { MaintainabilityBudget, MaintainabilityFinding, MaintainabilityGateId, MaintainabilityReport } from "../contracts/gates.ts";
import { boundaryFindings, complexityFindings, coverageFindings, coverageOf, dependencyFindings, readTree, sourceFiles } from "./analyze.ts";
import { formatMaintainabilityReport, gateFrom, readMaintainabilityBudget, reportFailed, reportOf, serializeMaintainabilityReport } from "../runtime/gates.ts";

/** Every gate, in the canonical order a run decides them. */
const GATES: readonly MaintainabilityGateId[] = ["boundary", "complexity", "coverage", "dependencies"];

/** What a run may ask for. */
export interface GateOptions {
  /** The package root to analyze. */
  readonly root: string;
  /** The budget file to check against. */
  readonly budget: string;
  /** An `lcov` report to check line coverage from; when absent, the coverage gate is skipped. */
  readonly coverage?: string;
  /** A file to write the versioned report to, appended so a caller may pre-seed it. */
  readonly write?: string;
  /** A file to append the one-line result to, such as a CI step summary. */
  readonly summary?: string;
  /** Whether to print the report as JSON instead of a text summary. */
  readonly json: boolean;
  readonly out?: (text: string) => void;
  readonly err?: (text: string) => void;
}

/** One parsed command line. */
export interface GateArguments {
  readonly dir: string;
  readonly budget: string;
  readonly coverage?: string;
  readonly write?: string;
  readonly summary?: string;
  readonly json: boolean;
}

/** Reads `--name value` options and one optional positional directory. */
export function argumentsOf(argv: readonly string[]): { args?: GateArguments; problem?: string } {
  let dir = ".";
  let budget = "maintenance/budget.json";
  let coverage: string | undefined;
  let write: string | undefined;
  let summary: string | undefined;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--budget" || arg === "--coverage" || arg === "--write" || arg === "--summary") {
      const value = argv[++i];
      if (value === undefined) return { problem: `${arg} needs a value` };
      if (arg === "--budget") budget = value;
      else if (arg === "--coverage") coverage = value;
      else if (arg === "--write") write = value;
      else summary = value;
    } else if (arg.startsWith("-")) return { problem: `unknown option: ${arg}` };
    else dir = arg;
  }
  return { args: { dir, budget, ...(coverage === undefined ? {} : { coverage }), ...(write === undefined ? {} : { write }), ...(summary === undefined ? {} : { summary }), json } };
}

/** The budget, read through the same reader a consumer uses. */
export function budgetOf(file: string): MaintainabilityBudget {
  const parsed = readMaintainabilityBudget(JSON.parse(readFileSync(file, "utf8")));
  if (parsed.budget === undefined) {
    throw new Error(`the budget ${file} is not a maintainability budget:\n${parsed.problems.map((problem) => `  ${problem.path} ${problem.code}: ${problem.message}`).join("\n")}`);
  }
  return parsed.budget;
}

/**
 * Every gate's findings over `root` against `budget`. The coverage gate runs only when `coverageFile` is given; the
 * returned `skipped` set names the gates whose analysis did not run, so the caller writes `skipped`, not `ok`.
 */
export function analyzeTree(root: string, budget: MaintainabilityBudget, coverageFile?: string): { findings: MaintainabilityFinding[]; skipped: ReadonlySet<MaintainabilityGateId> } {
  const files = sourceFiles(root);
  const tree = readTree(root, files);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies?: Readonly<Record<string, string>> };
  const findings = [...boundaryFindings(files, budget, tree), ...complexityFindings(files, budget, tree), ...dependencyFindings(manifest, budget, tree)];
  const skipped = new Set<MaintainabilityGateId>();
  if (coverageFile === undefined) skipped.add("coverage");
  else findings.push(...coverageFindings(coverageOf(readFileSync(coverageFile, "utf8")), budget));
  return { findings, skipped };
}

/** The report from one analysis: every gate, a status, and the gathered findings. */
export function reportFor(findings: readonly MaintainabilityFinding[], skipped: ReadonlySet<MaintainabilityGateId>): MaintainabilityReport {
  return reportOf(GATES.map((id) => gateFrom(id, findings, skipped.has(id))));
}

/** Runs the gates and writes what was asked for. Returns the exit code: 0 within budget, 1 over it. */
export function runGates(options: GateOptions): number {
  const out = options.out ?? ((text: string): void => void process.stdout.write(text));
  const err = options.err ?? ((text: string): void => void process.stderr.write(text));
  let report: MaintainabilityReport;
  try {
    const { findings, skipped } = analyzeTree(options.root, budgetOf(options.budget), options.coverage);
    report = reportFor(findings, skipped);
  } catch (error) {
    err(`gates: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  out(options.json ? `${serializeMaintainabilityReport(report).trimEnd()}\n` : `${formatMaintainabilityReport(report).trimEnd()}\n`);
  if (options.write !== undefined) appendFileSync(options.write, serializeMaintainabilityReport(report));
  const failed = reportFailed(report);
  const line = `${failed ? "fail" : "ok"} gates ${report.findings.length} finding(s)`;
  if (!options.json) out(`${line}\n`);
  if (options.summary !== undefined) appendFileSync(options.summary, `${line}\n`);
  return failed ? 1 : 0;
}

/** The command-line entry point: `argv` is the arguments, `root` the package root, and the value the exit code. */
export function runCli(argv: readonly string[], root: string): number {
  const parsed = argumentsOf(argv);
  if (parsed.args === undefined) {
    process.stderr.write(`gates: ${parsed.problem ?? "invalid arguments"}\n`);
    return 2;
  }
  const args = parsed.args;
  // The analyzed folder is taken from the working directory when relative; its budget is taken from that folder, so an
  // installed runner reads the tree's own `maintenance/budget.json`. The lcov report and output files are taken from the
  // working directory, as a command run from a checkout expects. An absolute argument is always used as given.
  const analyzed = isAbsolute(args.dir) ? args.dir : join(process.cwd(), args.dir);
  const at = (path: string): string => (isAbsolute(path) ? path : join(process.cwd(), path));
  return runGates({
    root: analyzed,
    budget: isAbsolute(args.budget) ? args.budget : join(analyzed, args.budget),
    ...(args.coverage === undefined ? {} : { coverage: at(args.coverage) }),
    ...(args.write === undefined ? {} : { write: at(args.write) }),
    ...(args.summary === undefined ? {} : { summary: at(args.summary) }),
    json: args.json,
  });
}

// The compiled module (`dist/gates/run.js`) is itself the runner the installed package exposes, so it runs when it is the
// process's entry point. When `scripts/gates.ts` imports it, this guard is false and the caller drives the run.
const ENTRY = process.argv[1];
if (ENTRY !== undefined && realpathSync(ENTRY) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  process.exitCode = runCli(process.argv.slice(2), root);
}
