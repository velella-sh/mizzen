/**
 * The Test Architecture acceptance case: it runs the installed package's own runner against a scratch project and proves
 * the epic's outcome — the unit, contract, and package tiers are separate and each reports its own duration — from the
 * artifact a consumer installs.
 *
 * `run` is the runner the installed package ships at `dist/testing/run.js`, passed in by the caller so the case itself
 * imports nothing from the checkout. The scenario is one passing test per tier. The case runs the runner twice: both
 * reports must name every tier with its own measured duration, and the two must agree on every value but that duration. A
 * deliberately failing package test must fail only its tier, with the stable code `test-suite.failed` and the file and
 * line the runner recorded.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Runs the installed runner in a folder and returns its exit code. */
export type SuiteRunner = (root: string) => number;

/** What a case may use: its own temporary folder and the runner under test. */
export interface TestSuitesContext {
  readonly dir: string;
  readonly run: SuiteRunner;
}

const UNIT = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("a unit test runs in process", () => { assert.equal(1 + 1, 2); });\n';
const CONTRACT = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("a contract test pins a format", () => { assert.ok("version 1"); });\n';
const PACKAGE_OK = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("a package test runs the artifact", () => { assert.ok(true); });\n';
const PACKAGE_FAIL = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("a package test fails", () => { assert.equal(1, 2); });\n';

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** One suite row of the report the runner wrote. */
interface SuiteRow {
  readonly id: string;
  readonly status: string;
  readonly tests: number;
  readonly passed: number;
  readonly failed: number;
  readonly ms: number;
}

/** One failure of the report the runner wrote. */
interface FailureRow {
  readonly suite: string;
  readonly code: string;
  readonly file?: string;
  readonly line?: number;
}

/** The report the last run wrote in `project`. */
function reportOf(project: string): { suites: SuiteRow[]; failures: FailureRow[] } {
  const text = readFileSync(join(project, ".mizzen/test-suites.json"), "utf8");
  return JSON.parse(text) as { suites: SuiteRow[]; failures: FailureRow[] };
}

/** The report with every measured time zeroed, so two runs compare on the values that must be deterministic. */
function withoutMs(report: { suites: SuiteRow[]; failures: FailureRow[] }): string {
  return JSON.stringify(report).replace(/"ms":\d+/g, '"ms":0');
}

/**
 * Runs the scenario against the runner under test and returns one line naming what passed, for the release summary. The
 * caller passes the installed `run` and a scratch `dir`; the case writes the project under it.
 */
export function acceptTestSuites({ dir, run }: TestSuitesContext): string {
  const project = join(dir, "project");
  tree(project, {
    "test/unit.test.ts": UNIT,
    "test/format-contract.test.ts": CONTRACT,
    "test/verified-change/artifact.test.ts": PACKAGE_OK,
  });

  // Two clean runs write a report that names every tier, counts its one test, and records its own duration.
  assert.equal(run(project), 0, "the clean run passes");
  const first = reportOf(project);
  assert.equal(run(project), 0, "the second clean run passes");
  const second = reportOf(project);

  assert.deepEqual(first.suites.map((suite) => suite.id), ["unit", "contract", "package"], "the report names every tier, in order");
  for (const suite of first.suites) {
    assert.equal(suite.status, "ok", `the ${suite.id} tier passed`);
    assert.equal(suite.tests, 1, `the ${suite.id} tier ran its one test`);
    assert.equal(suite.passed, 1, `the ${suite.id} tier passed its one test`);
    assert.equal(typeof suite.ms, "number", `the ${suite.id} tier measured its own duration`);
  }
  assert.deepEqual(first.failures, [], "a passing run names no failure");
  assert.equal(withoutMs(second), withoutMs(first), "two runs agree but for the measured milliseconds");

  // A failing package test fails only its tier, with the stable code and the position the runner recorded.
  writeFileSync(join(project, "test/verified-change/artifact.test.ts"), PACKAGE_FAIL);
  assert.equal(run(project), 1, "a failing tier exits 1");
  const failed = reportOf(project);
  const pkg = failed.suites.find((suite) => suite.id === "package")!;
  assert.equal(pkg.status, "failed", "the package tier is failed");
  assert.equal(pkg.failed, 1, "the package tier counts its one failure");
  assert.equal(failed.suites.find((suite) => suite.id === "unit")!.status, "ok", "the unit tier still passed");
  const failure = failed.failures[0]!;
  assert.equal(failure.suite, "package", "the failure names its tier");
  assert.equal(failure.code, "test-suite.failed", "the failure carries the stable code");
  assert.equal(failure.file, "test/verified-change/artifact.test.ts", "the failure names its file");
  assert.equal(typeof failure.line, "number", "the failure names its line");

  return `each tier ran on its own (${first.suites.map((suite) => `${suite.id} ${suite.ms}ms`).join(", ")}), two runs agree but for the measured milliseconds, and a failing package test lands on its tier with test-suite.failed`;
}
