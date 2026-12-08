/**
 * The Test Architecture runner: it discovers the test files under a package root, classifies each into the unit,
 * contract, or package tier, runs each tier as its own test-runner invocation, and writes the versioned
 * `TestSuiteReport` to `.mizzen/test-suites.json`.
 *
 * This module is the executable core. `npm test` reaches it through `scripts/test.ts`, and the compiled package reaches
 * the same code at `dist/testing/run.js`, so the split a contributor runs locally and the split the installed-package
 * case runs are one implementation. Each tier is a separate `node --test` invocation, so a tier's wall time is measured
 * on its own and a failure in the package tier cannot hide the unit tier's result.
 *
 * A failing test is reported with its stable code `test-suite.failed` and the source position the runner recorded, so a
 * failure points at the file and line instead of a wall of assertions.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestSuite, TestSuiteId, TestSuiteFailure, TestSuiteReport } from "../contracts/index.ts";
import { formatTestSuiteReport, reportFailed, reportOfTier, serializeTestSuiteReport, suiteOf, TEST_ROOT, TEST_SUITES_PATH, TEST_SUITE_ORDER } from "./suites.ts";

/** Every test file under `test/`, relative to the package root and sorted, so a run reads the same list twice. */
export function testFiles(root: string): string[] {
  const dir = join(root, TEST_ROOT);
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".test.ts")) files.push(relative(root, path).split(sep).join("/"));
    }
  };
  if (existsSync(dir)) walk(dir);
  return files.sort();
}

/** The tier of every test file, from its path and its text. */
export function classify(files: readonly string[], root: string): Map<TestSuiteId, string[]> {
  const tiers = new Map<TestSuiteId, string[]>(TEST_SUITE_ORDER.map((id) => [id, [] as string[]]));
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    tiers.get(suiteOf(file, text))!.push(file);
  }
  return tiers;
}

/**
 * Runs one tier as a single test-runner invocation and returns its TAP stream and exit status. The runner is the same
 * `node --test` the package uses, so a tier runs exactly as a contributor runs it by hand. The TAP stream is exact for a
 * whole tier: its closing summary counts every test the tier ran.
 *
 * The package tier packs and installs the artifact, and several of its tests run `npm pack` in the checkout, whose
 * `prepack` rebuilds the shared `dist`. Run them all at once and one test deletes `dist` while another reads it, so the
 * package tier runs one file at a time. The unit and contract tiers never mutate `dist`, so they keep CI's concurrency.
 */
function runTier(id: TestSuiteId, files: readonly string[], root: string): { tap: string; status: number } {
  // Clear the test context this process may have inherited: under `node --test`, a child runner that inherits
  // `NODE_TEST_CONTEXT` reports nothing, so a nested run would look empty. The tier is always its own root run.
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  const concurrency = id === "package" ? 1 : 4;
  const result = spawnSync(process.execPath, ["--test", `--test-concurrency=${concurrency}`, "--test-reporter=tap", ...files], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env,
  });
  return { tap: `${result.stdout ?? ""}${result.stderr ?? ""}`, status: result.status ?? 2 };
}

/** Writes the report under `.mizzen/`, replacing a previous run's. */
export function writeReport(root: string, report: TestSuiteReport): void {
  mkdirSync(join(root, ".mizzen"), { recursive: true });
  writeFileSync(join(root, TEST_SUITES_PATH), serializeTestSuiteReport(report));
}

/**
 * Folds each tier's TAP into one report. A tier the caller did not select is written with its zero counts and stays
 * `ok`, so the report always names all three tiers the schema requires.
 */
export function buildReport(taps: ReadonlyMap<TestSuiteId, string>, root: string): TestSuiteReport {
  const suites: TestSuite[] = [];
  const failures: TestSuiteFailure[] = [];
  for (const id of TEST_SUITE_ORDER) {
    const tap = taps.get(id);
    if (tap === undefined) {
      suites.push({ id, status: "ok", tests: 0, passed: 0, failed: 0, skipped: 0, ms: 0 });
      continue;
    }
    const tier = reportOfTier(tap, id, root);
    suites.push(tier.suite);
    failures.push(...tier.failures);
  }
  const rank = new Map<TestSuiteId, number>(TEST_SUITE_ORDER.map((id, index) => [id, index]));
  failures.sort(
    (a, b) =>
      (rank.get(a.suite) ?? 0) - (rank.get(b.suite) ?? 0) ||
      (a.file ?? "").localeCompare(b.file ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      a.message.localeCompare(b.message),
  );
  return { suites, failures };
}

/** What a run may ask for: which tiers, and whether to print the report instead of the human summary. */
export interface RunOptions {
  readonly root: string;
  readonly tiers?: readonly TestSuiteId[];
  readonly json: boolean;
  readonly list: boolean;
  readonly out?: (text: string) => void;
  readonly err?: (text: string) => void;
}

/** Parses the command line into the selected tiers and output mode, or the problems with them. */
export function options(argv: readonly string[]): { tiers?: TestSuiteId[]; json: boolean; list: boolean; problems: string[] } {
  const tiers: TestSuiteId[] = [];
  let json = false;
  let list = false;
  const problems: string[] = [];
  for (const arg of argv) {
    if (arg === "--json") json = true;
    else if (arg === "--list") list = true;
    else if (arg.startsWith("--")) problems.push(`unknown option: ${arg}`);
    else if ((TEST_SUITE_ORDER as readonly string[]).includes(arg)) tiers.push(arg as TestSuiteId);
    else problems.push(`unknown tier: ${arg}; name one of ${TEST_SUITE_ORDER.join(", ")}`);
  }
  return { ...(tiers.length === 0 ? {} : { tiers }), json, list, problems };
}

/**
 * Runs the tiered suite and writes the report. Returns the exit code: 0 when every selected tier passed, 1 when one
 * failed, and 2 on a usage error (an unknown tier or option is never silently ignored).
 */
export function runTieredSuite(options: RunOptions): number {
  const out = options.out ?? ((text: string): void => void process.stdout.write(text));
  const err = options.err ?? ((text: string): void => void process.stderr.write(text));

  const tiers = classify(testFiles(options.root), options.root);
  if (options.list) {
    for (const id of TEST_SUITE_ORDER) {
      for (const file of tiers.get(id) ?? []) out(`${id}  ${file}\n`);
    }
    return 0;
  }

  const selected = options.tiers ?? TEST_SUITE_ORDER;
  const taps = new Map<TestSuiteId, string>();
  let failed = false;
  for (const id of selected) {
    const tierFiles = tiers.get(id) ?? [];
    if (tierFiles.length === 0) continue;
    const { tap, status } = runTier(id, tierFiles, options.root);
    taps.set(id, tap);
    if (status !== 0) failed = true;
    // The runner's own output goes to the terminal, so a failure reads as Node writes it. `--json` prints only the
    // report, so a caller can parse stdout.
    if (!options.json) out(tap.replace(/^TAP version 13\n/, ""));
  }

  const report = buildReport(taps, options.root);
  writeReport(options.root, report);
  out(options.json ? serializeTestSuiteReport(report) : formatTestSuiteReport(report));
  return failed || reportFailed(report) ? 1 : 0;
}

/**
 * The command-line entry point. `argv` is the user's arguments, `root` the package root, and the return value the exit
 * code. A usage problem is written to stderr and returns 2.
 */
export function runCli(argv: readonly string[], root: string): number {
  const parsed = options(argv);
  if (parsed.problems.length > 0) {
    for (const message of parsed.problems) process.stderr.write(`test: ${message}\n`);
    return 2;
  }
  return runTieredSuite({ root, ...(parsed.tiers === undefined ? {} : { tiers: parsed.tiers }), json: parsed.json, list: parsed.list });
}

// The compiled module (`dist/testing/run.js`) is itself the runner the installed package exposes, so it runs when it is
// the process's entry point. When `scripts/test.ts` imports it, this guard is false and the caller drives the run.
const ENTRY = process.argv[1];
if (ENTRY !== undefined && realpathSync(ENTRY) === realpathSync(fileURLToPath(import.meta.url))) {
  // A bare argument is the package root to run; it defaults to the folder this module sits above.
  const root = process.argv.find((arg, index) => index > 1 && !arg.startsWith("-")) ?? fileURLToPath(new URL("../..", import.meta.url));
  process.exitCode = runCli(process.argv.slice(2).filter((arg) => arg !== root), root);
}
