/**
 * Measure the package's dependency and package footprint from the two public entry points, then gate it.
 *
 * It runs `npm audit --json` and `npm pack --dry-run --json` in the target package, or reads documents already saved
 * from those commands with `--audit <file>` and `--pack <file>`, rolls both into one versioned `DependencyFootprint`
 * report, and with `--check footprint/budget.json` refuses a footprint that exceeds the budget. A finding names a stable
 * code and the report path it sits at, so a release can fail closed on an advisory, an oversized tarball, or a file that
 * leaked into the package. Without `--check` it only prints; it never changes the package or the lockfile.
 *
 * Usage: node scripts/footprint.ts [dir] [options]
 *   --audit <file>    Read `npm audit --json` from a file instead of running the command
 *   --pack <file>     Read `npm pack --dry-run --json` from a file instead of running the command
 *   --report <file>   Check a saved footprint report instead of measuring again
 *   --check <file>    Gate the footprint against a budget, and exit 1 on any finding
 *   --json            Print the report as JSON (default: a text summary)
 *   --summary <file>  Append the check's result to a file, such as a CI step summary
 */
import { appendFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { DependencyFootprintReport } from "../src/contracts/footprint.ts";
import { checkDependencyFootprint, footprintFromNpm, readDependencyFootprint, readDependencyFootprintBudget } from "../src/runtime/footprint.ts";

/** One parsed command line. */
interface Options {
  readonly dir: string;
  readonly audit?: string;
  readonly pack?: string;
  readonly report?: string;
  readonly check?: string;
  readonly summary?: string;
  readonly json: boolean;
}

/** Reads `--name value` options and one optional positional directory. */
function parseArgs(argv: readonly string[]): Options {
  let dir = ".";
  let audit: string | undefined;
  let pack: string | undefined;
  let report: string | undefined;
  let check: string | undefined;
  let summary: string | undefined;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--audit" || arg === "--pack" || arg === "--report" || arg === "--check" || arg === "--summary") {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (arg === "--audit") audit = value;
      else if (arg === "--pack") pack = value;
      else if (arg === "--report") report = value;
      else if (arg === "--check") check = value;
      else summary = value;
    } else if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`);
    else dir = arg;
  }
  return { dir, ...(audit === undefined ? {} : { audit }), ...(pack === undefined ? {} : { pack }), ...(report === undefined ? {} : { report }), ...(check === undefined ? {} : { check }), ...(summary === undefined ? {} : { summary }), json };
}

/** Runs one npm command in `dir` and returns its stdout, tolerating the exit code `npm audit` uses for a finding. */
function runNpm(args: readonly string[], dir: string, tolerateNonZero: boolean): string {
  const result = spawnSync("npm", args, { cwd: dir, encoding: "utf8", shell: process.platform === "win32", timeout: 300_000 });
  if (result.error !== undefined) throw new Error(`npm ${args.join(" ")} failed: ${result.error.message}`);
  if (!tolerateNonZero && result.status !== 0) throw new Error(`npm ${args.join(" ")} exited ${result.status}\n${result.stderr}`);
  return result.stdout;
}

/** The report to check: one read from `--report`, or one measured from the two documents. */
function reportOf(options: Options): DependencyFootprintReport {
  if (options.report !== undefined) {
    const parsed = readDependencyFootprint(JSON.parse(readFileSync(options.report, "utf8")));
    if (parsed.report === undefined) throw new Error(`the saved report is not a footprint:\n${parsed.problems.map((problem) => `  ${problem.path} ${problem.code}: ${problem.message}`).join("\n")}`);
    return parsed.report;
  }
  const auditText = options.audit === undefined ? runNpm(["audit", "--json"], options.dir, true) : readFileSync(options.audit, "utf8");
  const packText = options.pack === undefined ? runNpm(["pack", "--dry-run", "--json"], options.dir, false) : readFileSync(options.pack, "utf8");
  const parsed = footprintFromNpm(JSON.parse(auditText), JSON.parse(packText));
  if (parsed.report === undefined) throw new Error(`the measurement is not a footprint:\n${parsed.problems.map((problem) => `  ${problem.path} ${problem.code}: ${problem.message}`).join("\n")}`);
  return parsed.report;
}

/** The report as a short text summary, one line per audit bucket and published group. */
function textOf(report: DependencyFootprintReport): string {
  const lines = [
    `audit: ${report.audit.counts.total} advisories (critical ${report.audit.counts.critical}, high ${report.audit.counts.high}, moderate ${report.audit.counts.moderate}, low ${report.audit.counts.low})`,
    `pack: ${report.pack.files} files, ${report.pack.bytes} bytes packed, ${report.pack.unpackedBytes} bytes unpacked`,
  ];
  for (const group of report.pack.groups) lines.push(`  ${group.path}: ${group.files} files, ${group.bytes} bytes`);
  for (const advisory of report.audit.advisories) lines.push(`  advisory ${advisory.name} ${advisory.severity} ${advisory.range}${advisory.via.length === 0 ? "" : ` via ${advisory.via.join(">")}`}`);
  return lines.join("\n");
}

/** Runs the footprint gate. Returns the process exit code: 0 within budget, 1 over it, 2 usage. */
export function run(argv: readonly string[], log: (message: string) => void, error: (message: string) => void): number {
  let options: Options;
  try {
    options = parseArgs(argv);
  } catch (err) {
    error(`mizzen: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }

  let report: DependencyFootprintReport;
  try {
    report = reportOf(options);
  } catch (err) {
    error(`mizzen: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  log(options.json ? JSON.stringify(report, null, 2) : textOf(report));

  if (options.check === undefined) return 0;
  const budgetFile = options.check;
  const parsedBudget = readDependencyFootprintBudget(JSON.parse(readFileSync(budgetFile, "utf8")));
  if (parsedBudget.budget === undefined) {
    error(`mizzen: the budget ${budgetFile} is not a footprint budget:\n${parsedBudget.problems.map((problem) => `  ${problem.path} ${problem.code}: ${problem.message}`).join("\n")}`);
    return 1;
  }
  const { findings } = checkDependencyFootprint(report, parsedBudget.budget);
  for (const item of findings) error(`error ${item.code} ${item.path}: ${item.message}`);
  const line = `${findings.length === 0 ? "ok" : "fail"} footprint ${findings.length} finding(s)`;
  if (!options.json) log(line);
  if (options.summary !== undefined) appendFileSync(options.summary, `${line}\n`);
  return findings.some((item) => item.severity === "error") ? 1 : 0;
}

/** Runs the script from the command line, printing through the process streams. */
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = run(process.argv.slice(2), (message) => process.stdout.write(`${message}\n`), (message) => process.stderr.write(`${message}\n`));
}
