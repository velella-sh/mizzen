/**
 * `acc-0213-external-compatibility-lab` on the installed tarball (#2247): the case records the tarball's SHA-256,
 * installs it into a clean project, and runs the epic's public entry point — `mizzen compat` over the external
 * consumer compatibility input — twice from the installed binary. The conformance report and compatibility matrix must
 * exit `0` for a complete input and be byte-identical across both runs, an incompatible consumer must exit `1` naming
 * its stable code and source position, and the evidence the case records — the test identifier, the commit, and the
 * tarball SHA-256 — is read from the run, not printed by the CLI, so a release can cite it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptExternalCompatibilityLab } from "../../scripts/acceptance/external-compatibility-lab.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

test("acc-0213-external-compatibility-lab: the installed tarball passes the compatibility lab twice and is deterministic", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-external-compatibility-"));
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

    // The scenario's own temporary folders live outside `project`, so the binary is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptExternalCompatibilityLab({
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
    assert.match(detail, /tested against two Mizzen versions twice with identical bytes; an incompatible release and an unusable input each failed/u);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0213-external-compatibility-lab", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0213-external-compatibility-lab");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
    process.stderr.write(`\nacc-0213-external-compatibility-lab: commit ${evidence.commit}, tarball ${evidence.tarballSha256}\n`);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
