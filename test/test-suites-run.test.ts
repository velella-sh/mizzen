/**
 * The Test Architecture runner (#2146): `npm test` splits the suite into the unit, contract, and package tiers, runs each
 * tier on its own, and writes the versioned `TestSuiteReport`. This test drives the runner against a tiny scratch package
 * so it proves the public entry point and the report it writes, not the shape of the engine's own suite.
 *
 * A clean run names all three tiers and passes; a failing package test is `failed` with its code and the source position
 * the runner recorded; a selected tier that does not exist is a usage error; and two runs of the same scratch package
 * agree on everything but the measured milliseconds.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runCli, runTieredSuite } from "../src/testing/run.ts";
import { formatTestSuiteReport, parseTestSuiteReport, reportFailed, TEST_SUITES_PATH } from "../src/testing/suites.ts";

/** Writes the given test files into a fresh scratch package root. */
function scratch(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), "mizzen-test-suites-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** Runs the runner against `root`, capturing what it wrote. */
function run(root: string, args: readonly string[] = []): { code: number; stdout: string; stderr: string } {
  let stdout = "";
  let stderr = "";
  const tiers = args.filter((arg) => ["unit", "contract", "package"].includes(arg)) as ("unit" | "contract" | "package")[];
  const code = runTieredSuite({
    root,
    ...(tiers.length === 0 ? {} : { tiers }),
    json: args.includes("--json"),
    list: args.includes("--list"),
    out: (text) => void (stdout += text),
    err: (text) => void (stderr += text),
  });
  return { code, stdout, stderr };
}

/** Runs the command-line entry point, capturing the stderr a usage error is written to. */
function cli(root: string, args: readonly string[]): { code: number; stderr: string } {
  let stderr = "";
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((text: string) => {
    stderr += text;
    return true;
  }) as typeof process.stderr.write;
  try {
    return { code: runCli(args, root), stderr };
  } finally {
    process.stderr.write = original;
  }
}

const UNIT = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("unit ok", () => { assert.equal(1, 1); });\n';
const SKIPPED = 'import { test } from "node:test";\ntest("unit skipped", { skip: true }, () => {});\n';
const CONTRACT = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("contract ok", () => { assert.ok(true); });\n';
const PACKAGE_OK = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("package ok", () => { assert.ok(true); });\n';
const PACKAGE_FAIL = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\ntest("package fails", () => { assert.equal(1, 2); });\n';

test("a clean run names all three tiers, sorts the tests into them, and writes a passing report", () => {
  const dir = scratch({
    "test/unit-a.test.ts": UNIT,
    "test/unit-b.test.ts": SKIPPED,
    "test/thing-contract.test.ts": CONTRACT,
    "test/verified-change/pkg.test.ts": PACKAGE_OK,
  });
  try {
    const { code, stdout } = run(dir);
    assert.equal(code, 0, stdout);
    const report = parseTestSuiteReport(JSON.parse(readFileSync(join(dir, TEST_SUITES_PATH), "utf8"))).report!;
    assert.ok(report, "the written report parses");
    assert.deepEqual(report.suites.map((suite) => suite.id), ["unit", "contract", "package"]);
    assert.deepEqual(
      report.suites.map((suite) => [suite.status, suite.tests, suite.passed, suite.failed]),
      [
        ["ok", 2, 1, 0],
        ["ok", 1, 1, 0],
        ["ok", 1, 1, 0],
      ],
    );
    assert.equal(report.suites[0]!.skipped, 1, "the skipped test is counted, not dropped");
    assert.deepEqual(report.failures, [], "a passing run names no failure");
    assert.equal(reportFailed(report), false);
    // The human summary names each tier, so the split is visible at a glance.
    const summary = formatTestSuiteReport(report);
    for (const id of ["unit", "contract", "package"]) assert.match(summary, new RegExp(`^${id}\\s+ok`, "m"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failing package test fails the run, marks its tier, and records its code and position", () => {
  const dir = scratch({
    "test/unit-a.test.ts": UNIT,
    "test/verified-change/pkg.test.ts": PACKAGE_FAIL,
  });
  try {
    const { code } = run(dir);
    assert.equal(code, 1, "a failing tier exits 1");
    const report = parseTestSuiteReport(JSON.parse(readFileSync(join(dir, TEST_SUITES_PATH), "utf8"))).report!;
    assert.equal(reportFailed(report), true);
    const pkg = report.suites.find((suite) => suite.id === "package")!;
    assert.equal(pkg.status, "failed");
    assert.equal(pkg.failed, 1);
    assert.equal(pkg.passed, 0);
    const unit = report.suites.find((suite) => suite.id === "unit")!;
    assert.equal(unit.status, "ok", "the unit tier still ran and passed");
    const [failure] = report.failures;
    assert.equal(failure?.suite, "package");
    assert.equal(failure?.code, "test-suite.failed");
    assert.equal(failure?.file, "test/verified-change/pkg.test.ts");
    assert.equal(typeof failure?.line, "number", "the failure carries the line the runner recorded");
    assert.match(failure?.message ?? "", /package fails/, "the message names the test");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("naming one tier runs only that tier, and a tier that is not real is a usage error", () => {
  const dir = scratch({
    "test/unit-a.test.ts": UNIT,
    "test/thing-contract.test.ts": CONTRACT,
    "test/verified-change/pkg.test.ts": PACKAGE_FAIL,
  });
  try {
    const contractOnly = run(dir, ["contract"]);
    assert.equal(contractOnly.code, 0, contractOnly.stdout);
    const report = parseTestSuiteReport(JSON.parse(readFileSync(join(dir, TEST_SUITES_PATH), "utf8"))).report!;
    assert.equal(report.suites.find((suite) => suite.id === "contract")!.tests, 1, "the selected tier ran");
    assert.equal(report.suites.find((suite) => suite.id === "package")!.tests, 0, "an unselected tier runs nothing");
    assert.equal(report.suites.find((suite) => suite.id === "package")!.status, "ok", "an unrun tier is not failed");

    const unknown = cli(dir, ["smoke"]);
    assert.equal(unknown.code, 2, "an unknown tier is a usage error");
    assert.match(unknown.stderr, /unknown tier: smoke/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the --list mode names every test file's tier, and --json prints only the report", () => {
  const dir = scratch({
    "test/unit-a.test.ts": UNIT,
    "test/thing-contract.test.ts": CONTRACT,
    "test/verified-change/pkg.test.ts": PACKAGE_OK,
  });
  try {
    const listed = run(dir, ["--list"]);
    assert.equal(listed.code, 0);
    assert.match(listed.stdout, /^unit {2}test\/unit-a\.test\.ts$/m);
    assert.match(listed.stdout, /^contract {2}test\/thing-contract\.test\.ts$/m);
    assert.match(listed.stdout, /^package {2}test\/verified-change\/pkg\.test\.ts$/m);

    const json = run(dir, ["--json"]);
    assert.equal(json.code, 0);
    const report = JSON.parse(json.stdout) as { version: number; suites: unknown[] };
    assert.equal(report.version, 1, "the --json mode prints the report alone");
    assert.equal(report.suites.length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("two runs of the same scratch package write the same report apart from the measured milliseconds", () => {
  const dir = scratch({
    "test/unit-a.test.ts": UNIT,
    "test/thing-contract.test.ts": CONTRACT,
    "test/verified-change/pkg.test.ts": PACKAGE_OK,
  });
  try {
    assert.equal(run(dir).code, 0);
    const first = readFileSync(join(dir, TEST_SUITES_PATH), "utf8");
    assert.equal(run(dir).code, 0);
    const second = readFileSync(join(dir, TEST_SUITES_PATH), "utf8");
    const withoutMs = (text: string): string => text.replace(/"ms": \d+/g, '"ms": 0');
    assert.equal(withoutMs(second), withoutMs(first), "the tiers, counts, and failures are deterministic");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
