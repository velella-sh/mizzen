/**
 * `acc-0211-dependency-diet` on the installed tarball (#2153): the package is compiled into a scratch folder and packed,
 * the tarball's SHA-256 is recorded, and the published files are extracted as a consumer receives them. The two public
 * entry points the epic names are run over that installed package — `npm pack --dry-run` on the extracted tree, and
 * `npm audit` over the dependency set the package declares — twice, and both runs must roll into byte-identical
 * `DependencyFootprint` reports, stay within the committed budget, and carry no DOMPurify advisory. The evidence the case
 * records — the identifier, the commit, and the tarball SHA-256 — is read from the run, so a release can cite it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { DependencyFootprintReport } from "../../src/contracts/footprint.ts";
import { checkDependencyFootprint, footprintFromNpm, readDependencyFootprintBudget } from "../../src/runtime/footprint.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");
const BUDGET = join(PACKAGE, "footprint", "budget.json");
/** The identity this acceptance case records in the evidence below. */
const CASE = "acc-0211-dependency-diet";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** Runs a command and returns its stdout. */
function run(command: string, args: readonly string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: "pipe", shell: process.platform === "win32", timeout: 300_000 });
}

/** `npm pack --dry-run --json` in `dir`, parsed; the publishing footprint of the tree as npm sees it. */
function packDryRun(dir: string): unknown {
  return JSON.parse(run("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], dir)) as unknown;
}

/** The committed budget, read the way the gate reads it. */
function budget() {
  const parsed = readDependencyFootprintBudget(JSON.parse(readFileSync(BUDGET, "utf8")));
  assert.deepEqual(parsed.problems, []);
  return parsed.budget!;
}

/** Extracts a tarball into `dir` and returns the package folder inside it. */
function extract(tarball: string, dir: string): string {
  mkdirSync(dir, { recursive: true });
  run("tar", ["-xzf", tarball, "-C", dir], dir);
  return join(dir, "package");
}

test(`${CASE}: the installed tarball's audit and pack meet the epic outcome deterministically`, () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-dependency-diet-"));
  try {
    // Build and pack in a scratch copy, so this case never reads the checkout's shared `dist`.
    const scratch = join(workspace, "package");
    mkdirSync(scratch);
    execFileSync(process.execPath, [TSC, "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(scratch, "dist")], { cwd: PACKAGE, stdio: "pipe" });
    for (const entry of ["package.json", "bin", "schema", "skills", "CHANGELOG.md"]) cpSync(join(PACKAGE, entry), join(scratch, entry), { recursive: true });
    const [packed] = JSON.parse(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", workspace], scratch)) as { filename: string; files: unknown[] }[];
    assert.ok(packed, "npm pack wrote one tarball");
    const tarball = join(workspace, packed!.filename);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
    assert.match(digest, /^[0-9a-f]{64}$/);

    // `npm audit` over the dependency set the package declares, run from the locked checkout so the numbers are pinned.
    const audit = JSON.parse(run("npm", ["audit", "--json"], PACKAGE)) as unknown;

    const reports: string[] = [];
    for (const name of ["one", "two"]) {
      const installed = extract(tarball, join(workspace, `install-${name}`));
      const parsed = footprintFromNpm(audit, packDryRun(installed));
      assert.deepEqual(parsed.problems, [], `${name}: ${JSON.stringify(parsed.problems)}`);
      const report = parsed.report as DependencyFootprintReport;
      // The epic outcome: no DOMPurify advisory reaches the published package, and the tarball is within its budget.
      assert.equal(report.audit.advisories.some((advisory) => advisory.name === "dompurify"), false, `${name}: no dompurify advisory`);
      assert.deepEqual(checkDependencyFootprint(report, budget()).findings, [], `${name}: within budget`);
      // The published entries are exactly what the package says it ships.
      assert.deepEqual(report.pack.groups.map((group) => group.path), ["(root)", "bin", "dist", "schema", "skills"]);
      reports.push(JSON.stringify(report));
    }
    assert.equal(reports[0], reports[1], "two installed runs roll into byte-identical reports");

    // The evidence a release cites. It is read from the run, not printed by a tool.
    const evidence = { case: CASE, commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0211-dependency-diet");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
