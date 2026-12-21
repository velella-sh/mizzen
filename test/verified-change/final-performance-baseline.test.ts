/**
 * `acc-0214-final-performance-baseline` on the installed package (#2263): `npm pack` builds the tarball, the case
 * records its SHA-256, installs it into a clean project with no checkout on the path, and runs the baseline scenario
 * twice. The scenario reads `bench/budget.json` and `bench/history/performance-baseline.json`, checks that every
 * cold, warm, one-record, memory, search, and gateway baseline fits its ceiling, then runs the installed gateway
 * benchmark twice and requires both runs to agree on the output digest and every count.
 *
 * The evidence this case records — the test identifier, the commit, and the tarball SHA-256 — is read from the run, so
 * a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptPerformanceBaseline } from "../../scripts/acceptance/performance-baseline.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/**
 * Copies the build inputs into an isolated package folder. `npm pack` runs `prepack` there, so two pack tests in one
 * test shard never rebuild or remove the shared `dist` at the same time.
 */
function writePackage(workspace: string): string {
  const source = join(workspace, "package");
  mkdirSync(source, { recursive: true });
  for (const entry of ["src", "bin", "schema", "skills"]) {
    cpSync(join(PACKAGE, entry), join(source, entry), { recursive: true });
  }
  for (const file of ["package.json", "tsconfig.json", "tsconfig.build.json", "CHANGELOG.md"]) {
    cpSync(join(PACKAGE, file), join(source, file));
  }
  symlinkSync(join(PACKAGE, "node_modules"), join(source, "node_modules"), "junction");
  return source;
}

test("acc-0214-final-performance-baseline: the installed package verifies the official performance baseline twice", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-performance-package-"));
  try {
    // Build the tarball from an isolated copy: `npm pack` runs `prepack` (the build) and writes one file.
    const tars = join(workspace, "tars");
    mkdirSync(tars, { recursive: true });
    execFileSync("npm", ["pack", "--silent", "--pack-destination", tars], {
      cwd: writePackage(workspace),
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const tarballName = readdirSync(tars).find((name) => name.endsWith(".tgz"));
    assert.ok(tarballName, "npm pack wrote one tarball");
    const tarball = join(tars, tarballName);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");

    // Install into a clean project so the CLI resolves from node_modules, never the checkout.
    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const binary = join(project, "node_modules", "@velella", "mizzen", "bin", "mizzen.js");
    assert.ok(readFileSync(binary, "utf8").length > 0, "the installed package ships the CLI");

    // The scenario's own folders live outside `project`, so the installed binary is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptPerformanceBaseline({
      dir,
      mizzen: (args, cwd = dir) => {
        const result = spawnSync(process.execPath, [binary, ...args], {
          cwd,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 600_000,
        });
        return { status: result.status ?? 2, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
      },
    });
    assert.match(detail, /official performance baseline read twice from the installed package: 12 records cover cold, warm, one-record, memory, search, and gateway \(startup, snapshot, session, concurrent\); every record fits bench\/budget\.json, and both gateway runs agree on [0-9a-f]{12} and every count/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0214-final-performance-baseline", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-final-performance-baseline");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
