/**
 * `acc-0214-determinism-certification` on the installed package (#2275): `npm pack` builds the tarball, the test
 * records its SHA-256, installs it into a clean project with no checkout on the path, and runs the determinism
 * scenario twice. The scenario certifies the checked-in environment matrix through `mizzen reproduce --certify`,
 * diverges on a changed output file, and keeps the refusal of a self-inconsistent record stable.
 *
 * The evidence this case records - the test identifier, the commit, and the tarball SHA-256 - is read from the run, so a
 * release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptDeterminismCertification } from "../../scripts/acceptance/determinism-certification.ts";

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

test("acc-0214-determinism-certification: the installed package certifies the environment matrix twice", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-determinism-package-"));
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
    const root = join(project, "node_modules", "@velella", "mizzen");
    const binary = join(root, "bin", "mizzen.js");
    assert.ok(readFileSync(binary, "utf8").length > 0, "the installed package ships the CLI");

    // The scenario's own folders live outside `project`, so the installed binary is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const mizzen = (args: readonly string[], cwd = dir): { status: number; stdout: string; stderr: string } => {
      const result = spawnSync(process.execPath, [binary, ...args], {
        cwd,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
        timeout: 600_000,
      });
      return { status: result.status ?? 2, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
    };
    const first = acceptDeterminismCertification({ dir, mizzen });
    const second = acceptDeterminismCertification({ dir, mizzen });
    assert.equal(second, first, "the installed scenario is deterministic");
    assert.match(first, /^determinism certified from the installed package: 3 environment cells read twice/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0214-determinism-certification", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-determinism-certification");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
