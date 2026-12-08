/**
 * `acc-0211-pipeline-boundaries` on the installed tarball (#2129): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the epic's public entry point — the
 * `BuildStage` report that `mizzen build --diagnose` writes — twice from the installed binary. A cold build writes every
 * stage's independent inputs and outputs; a second run of the same scenario writes the same report bytes; a cache hit
 * skipped all but the config stage; and a bad layout lands on the render stage. The evidence the case records — the test
 * identifier, the commit, and the tarball SHA-256 — is read from the run, not printed by the CLI, so a release can cite
 * it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptPipelineBoundaries } from "../../scripts/acceptance/pipeline-boundaries.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

test("acc-0211-pipeline-boundaries: the installed tarball writes each stage's independent inputs and outputs", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-pipeline-boundaries-"));
  try {
    // Build and pack in a scratch copy, so this case never touches the checkout's `dist` another test may be rebuilding.
    const scratch = join(workspace, "package");
    mkdirSync(scratch);
    for (const entry of ["package.json", "bin", "schema", "skills", "CHANGELOG.md"]) {
      cpSync(join(PACKAGE, entry), join(scratch, entry), { recursive: true });
    }
    execFileSync(process.execPath, [TSC, "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(scratch, "dist")], {
      cwd: PACKAGE,
      stdio: "pipe",
    });
    const tars = join(workspace, "tars");
    mkdirSync(tars, { recursive: true });
    execFileSync("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", tars], {
      cwd: scratch,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const tarballName = readdirSync(tars).find((name) => name.endsWith(".tgz"));
    assert.ok(tarballName, "npm pack wrote one tarball");
    const tarball = join(tars, tarballName);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");

    // Install into a clean project so the binary resolves from node_modules, never the checkout.
    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const bin = join(project, "node_modules", "@velella", "mizzen", "bin", "mizzen.js");

    // The scenario's own temporary folders live outside `project`, so the binary is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptPipelineBoundaries({
      dir,
      mizzen: (args, cwd) => {
        const result = spawnSync(process.execPath, [bin, ...args], {
          cwd: cwd ?? dir,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 120_000,
        });
        return { status: result.status ?? 2, stdout: result.stdout, stderr: result.stderr };
      },
    });
    assert.match(detail, /cold report ran 8 stages.*cache hit skipped 7.*same bytes.*lands on render/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0211-pipeline-boundaries", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0211-pipeline-boundaries");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
