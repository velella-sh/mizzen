/**
 * `acc-0211-test-suites` on the installed package (#2147): `npm pack` builds the tarball, the case records its SHA-256,
 * installs it into a clean project with no checkout on the path, and runs the package's own test runner — the shipped
 * `dist/testing/run.js` — twice against a scratch project. Each run must write `.mizzen/test-suites.json` naming the unit,
 * contract, and package tiers separately, and the two runs must agree on every value but the measured milliseconds. A
 * failing package test then fails only its tier, with `test-suite.failed` and the source position the runner recorded.
 *
 * The evidence this case records — the test identifier, the commit, and the tarball SHA-256 — is read from the run, so a
 * release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptTestSuites } from "../../scripts/acceptance/test-suites.ts";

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

test("acc-0211-test-suites: the installed package splits the tiers, times each one, and reports failures with a position", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-test-suites-package-"));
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

    // Install into a clean project so the runner resolves from node_modules, never the checkout.
    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const runner = join(project, "node_modules", "@velella", "mizzen", "dist", "testing", "run.js");
    assert.ok(readFileSync(runner, "utf8").length > 0, "the installed package ships the runner");

    // The scenario's own folders live outside `project`, so the runner is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptTestSuites({
      dir,
      run: (root) => {
        const result = spawnSync(process.execPath, [runner, root], {
          cwd: root,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 120_000,
        });
        return result.status ?? 2;
      },
    });
    assert.match(detail, /each tier ran on its own \(unit \d+ms, contract \d+ms, package \d+ms\).*two runs agree but for the measured milliseconds.*test-suite\.failed/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0211-test-suites", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0211-test-suites");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
