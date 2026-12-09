/**
 * `acc-0213-real-profile-optimization` on the installed tarball (#2219): the package is compiled and packed in a scratch
 * copy — never the checkout's shared `dist` another test may be rebuilding — so the case records the tarball's SHA-256,
 * installs it into a clean project with no checkout on the path, and runs the epic's public entry point, `mizzen build
 * --diagnose`, twice from the installed binary. Both cold runs publish byte-identical files and write a version 1
 * profile with the same eight stages and the same shape, a committed ceiling passes twice with identical output, a
 * ceiling the build cannot meet is named at the corpus line, and an unknown field is refused. The evidence the case
 * records — the test identifier, the commit, and the tarball SHA-256 — is read from the run, not printed by the CLI.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptRealProfileOptimization } from "../../scripts/acceptance/real-profile-optimization.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const CASE = "acc-0213-real-profile-optimization";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** Copies the build inputs into an isolated package folder, so two pack tests in one shard never rebuild the same dist. */
function writePackage(workspace: string): string {
  const source = join(workspace, "package");
  mkdirSync(source, { recursive: true });
  for (const entry of ["src", "bin", "schema", "skills"]) cpSync(join(PACKAGE, entry), join(source, entry), { recursive: true });
  for (const file of ["package.json", "tsconfig.json", "tsconfig.build.json", "CHANGELOG.md"]) cpSync(join(PACKAGE, file), join(source, file));
  symlinkSync(join(PACKAGE, "node_modules"), join(source, "node_modules"), "junction");
  return source;
}

test(`${CASE}: mizzen build --diagnose writes the profile twice from the installed tarball`, () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-real-profile-"));
  try {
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

    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const bin = join(project, "node_modules", "@velella", "mizzen", "bin", "mizzen.js");
    // The installed package ships the two contracts the case reads.
    for (const schema of ["build-profile", "profile-corpus"]) {
      assert.equal(existsSync(join(project, "node_modules", "@velella", "mizzen", "schema", `${schema}.schema.json`)), true, `the tarball ships ${schema}.schema.json`);
    }

    /** Runs the installed binary; never the checkout. */
    const mizzen = (args: readonly string[], cwd = project) => {
      const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8", stdio: "pipe" });
      return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
    };

    const dir = join(workspace, "case");
    mkdirSync(dir, { recursive: true });
    const detail = acceptRealProfileOptimization({ dir, mizzen });
    assert.match(detail, /two cold runs publish identical bytes/);
    assert.match(detail, /a tight ceiling is named at its line/);

    const evidence = { case: CASE, commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0213-real-profile-optimization");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
