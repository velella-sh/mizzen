/**
 * The Dependency and Package Footprint from its public entry points (#2152): `npm pack --dry-run` is measured on a small
 * generated package, rolled into the versioned report, and gated against the committed budget. The same package packs to
 * the same footprint twice, so the report is deterministic; an audit that carries the DOMPurify advisory is refused by
 * the budget with the stable codes the contract names; and a saved report checks without measuring again.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { DependencyFootprintReport } from "../src/contracts/footprint.ts";
import { checkDependencyFootprint, footprintFromNpm, readDependencyFootprint, readDependencyFootprintBudget } from "../src/runtime/footprint.ts";
import { run } from "../scripts/footprint.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/verified-change/dependency-diet/", import.meta.url));
const BUDGET = fileURLToPath(new URL("../footprint/budget.json", import.meta.url));

/** Writes a tiny publishable package under `dir` and returns its path. */
function packageDir(dir: string): string {
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "footprint-fixture", version: "1.0.0", files: ["bin", "dist", "schema", "CHANGELOG.md"] }),
    "CHANGELOG.md": "# Changelog\n",
    "bin/mizzen.js": "#!/usr/bin/env node\n",
    "dist/index.js": "export const value = 1;\n",
    "schema/config.schema.json": "{}\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** Runs `npm pack --dry-run --json --ignore-scripts` in `dir` and returns the parsed document. */
function packDryRun(dir: string): unknown {
  const result = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: dir,
    encoding: "utf8",
    shell: process.platform === "win32",
    timeout: 120_000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout) as unknown;
}

/** The committed budget, read the way the gate reads it. */
function budget() {
  const parsed = readDependencyFootprintBudget(JSON.parse(readFileSync(BUDGET, "utf8")));
  assert.deepEqual(parsed.problems, []);
  return parsed.budget!;
}

/** A fixture read as JSON. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE, name), "utf8"));
}

test("npm pack --dry-run rolls into a deterministic footprint with one row per published entry", () => {
  const dir = mkdtempSync(join(tmpdir(), "footprint-pack-"));
  try {
    packageDir(dir);
    const first = footprintFromNpm(fixture("npm-audit-clean.json"), packDryRun(dir));
    const second = footprintFromNpm(fixture("npm-audit-clean.json"), packDryRun(dir));
    assert.deepEqual(first.problems, [], JSON.stringify(first.problems));
    const report = first.report as DependencyFootprintReport;
    assert.deepEqual(report.pack.groups.map((group) => group.path), ["(root)", "bin", "dist", "schema"]);
    assert.equal(report.pack.files, 5, "package.json, CHANGELOG.md, bin, dist, schema");
    assert.deepEqual(report.audit.counts, { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 });
    assert.equal(JSON.stringify(report), JSON.stringify(second.report), "two packs of the same package give the same report");

    // The clean package is within the committed budget.
    assert.deepEqual(checkDependencyFootprint(report, budget()).findings, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an audit that carries the DOMPurify advisory is refused by the committed budget", () => {
  const dir = mkdtempSync(join(tmpdir(), "footprint-pack-"));
  try {
    packageDir(dir);
    const parsed = footprintFromNpm(fixture("npm-audit-advisory.json"), packDryRun(dir));
    const report = parsed.report as DependencyFootprintReport;
    assert.equal(report.audit.advisories.length, 1);
    assert.equal(report.audit.advisories[0]!.name, "dompurify");
    assert.deepEqual(report.audit.advisories[0]!.via, ["mermaid"]);
    const findings = checkDependencyFootprint(report, budget()).findings;
    assert.deepEqual(
      findings.map(({ code, path }) => ({ code, path })),
      [
        { code: "footprint.audit-count", path: "audit.counts.high" },
        { code: "footprint.audit-count", path: "audit.counts.total" },
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the gate passes a clean package and fails an advisory one with the budget's codes", () => {
  const dir = mkdtempSync(join(tmpdir(), "footprint-gate-"));
  try {
    packageDir(dir);
    const packFile = join(dir, "pack.json");
    writeFileSync(packFile, JSON.stringify(packDryRun(dir)));

    const passing: string[] = [];
    const errors: string[] = [];
    const ok = run(["--pack", packFile, "--audit", join(FIXTURE, "npm-audit-clean.json"), "--check", BUDGET], (line) => passing.push(line), (line) => errors.push(line));
    assert.equal(ok, 0, errors.join("\n"));
    assert.ok(passing.some((line) => /ok footprint 0 finding/.test(line)));

    const failing: string[] = [];
    const failErrors: string[] = [];
    const fail = run(["--pack", packFile, "--audit", join(FIXTURE, "npm-audit-advisory.json"), "--check", BUDGET, "--json"], (line) => failing.push(line), (line) => failErrors.push(line));
    assert.equal(fail, 1);
    assert.ok(failErrors.some((line) => /footprint\.audit-count audit\.counts\.high/.test(line)));
    // `--json` prints the report, which still reads as the contract.
    const printed = JSON.parse(failing.join("\n")) as unknown;
    assert.deepEqual(readDependencyFootprint(printed).problems, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the npm documents roll in even when a value is missing", () => {
  // An empty or foreign document is zero advisories and zero files, not a crash.
  const empty = footprintFromNpm(null, null).report as DependencyFootprintReport;
  assert.deepEqual(empty.audit.counts, { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 });
  assert.deepEqual(empty.audit.advisories, []);
  assert.equal(empty.pack.files, 0);
  assert.deepEqual(empty.pack.groups, []);

  // An advisory missing its fields still reads; a `via` listing a non-string keeps only the names, and a direct flag is honoured.
  const audit = footprintFromNpm(
    { vulnerabilities: { pkg: { name: "pkg", severity: "weird", range: "< 1", via: ["a", 1, "b"], isDirect: true }, other: "nope" }, metadata: { vulnerabilities: { high: -1, total: 2 } } },
    [{ files: [{ path: "docs/x.md", size: 4 }, { path: "package.json" }, { bad: true }], size: 10, unpackedSize: 20 }],
  ).report as DependencyFootprintReport;
  assert.equal(audit.audit.advisories[0]!.name, "pkg");
  assert.equal(audit.audit.advisories[0]!.severity, "info", "an unknown severity falls back to information");
  assert.deepEqual(audit.audit.advisories[0]!.via, ["a", "b"]);
  assert.equal(audit.audit.advisories[0]!.direct, true);
  assert.deepEqual(audit.audit.counts, { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 2 });
  assert.deepEqual(audit.pack.groups, [{ path: "(root)", files: 1, bytes: 0 }, { path: "docs", files: 1, bytes: 4 }]);

  // A document the mapper cannot make valid is refused through the same reader, with a positioned problem.
  const refused = footprintFromNpm({ vulnerabilities: { pkg: { severity: "weird" } } }, []);
  assert.equal(refused.report, undefined);
  assert.ok(refused.problems.some((problem) => problem.code === "footprint.advisory"));
});

test("the gate checks a saved report without measuring again", () => {
  const lines: string[] = [];
  const errors: string[] = [];
  const status = run(["--report", join(FIXTURE, "footprint-clean.json"), "--check", BUDGET], (line) => lines.push(line), (line) => errors.push(line));
  assert.equal(status, 0, errors.join("\n"));
  assert.ok(lines.some((line) => /pack: 1862 files/.test(line)));

  const missing: string[] = [];
  const bad = run(["--report", join(FIXTURE, "footprint-invalid.json")], () => {}, (line) => missing.push(line));
  assert.equal(bad, 1);
  assert.ok(missing.some((line) => /not a footprint/.test(line)));
});
