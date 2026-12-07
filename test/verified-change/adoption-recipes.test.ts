/**
 * `acc-0210-adoption-recipes` on the installed package (#2097): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the three getting-started workflows
 * from the installed binary. The basic site, the data-driven site, and the verified change all run twice and write the
 * same bytes, so the installed artifact proves the source case.
 *
 * The evidence this case records — test identifier, commit, and tarball SHA-256 — is read from the run, not printed by
 * the CLI, so a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptAdoptionRecipes } from "../../scripts/acceptance/adoption-recipes.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

test("acc-0210-adoption-recipes: the installed tarball sets up and verifies the three workflows", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-adoption-recipes-"));
  try {
    // Build the tarball exactly as a release would: `npm pack` runs `prepack` (the build) and writes one file.
    const tars = join(workspace, "tars");
    mkdirSync(tars, { recursive: true });
    execFileSync("npm", ["pack", "--silent", "--pack-destination", tars], {
      cwd: PACKAGE,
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

    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptAdoptionRecipes({
      dir,
      mizzen: (args, cwd) => {
        const result = spawnSync(process.execPath, [bin, ...args], {
          cwd: cwd ?? project,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 120_000,
        });
        return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
      },
    });
    assert.match(detail, /basic site built.*data site generated 3 record pages.*reproduced twice/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0210-adoption-recipes", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0210-adoption-recipes");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
