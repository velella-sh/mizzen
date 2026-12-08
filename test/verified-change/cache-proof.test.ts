/**
 * `acc-0211-cache-proof` on the installed tarball (#2144): the package is compiled and packed in a scratch copy — never
 * the checkout's shared `dist` another test may be rebuilding (#2115) — so the case records the tarball's SHA-256,
 * installs it into a clean project with no checkout on the path, and runs the epic's public entry point, `mizzen
 * reproduce --cache-proof`, twice from the installed binary. Both runs prove the same thing and write byte-identical
 * reports: every hazard restores the reference bytes or is a clean miss, none publishes bytes that differ from the
 * build, and the scenario is deterministic. The evidence the case records — the test identifier, the commit, and the
 * tarball SHA-256 — is read from the run, not printed by the CLI, so a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptCacheProof } from "../../scripts/acceptance/cache-proof.ts";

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

test("acc-0211-cache-proof: the installed tarball proves the cache restores the reference bytes under every hazard", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-cache-proof-"));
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
      timeout: 300_000,
    });
    const [packed] = JSON.parse(
      execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", workspace], {
        cwd: scratch,
        encoding: "utf8",
        shell: process.platform === "win32",
        maxBuffer: 8 * 1024 * 1024,
      }),
    ) as { filename: string }[];
    assert.ok(packed, "npm pack returned a tarball");
    const tarball = join(workspace, packed.filename);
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
    const detail = acceptCacheProof({
      dir,
      mizzen: (args, cwd) => {
        const result = spawnSync(process.execPath, [bin, ...args], {
          cwd: cwd ?? dir,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 180_000,
        });
        return { status: result.status ?? 2, stdout: result.stdout, stderr: result.stderr };
      },
    });
    assert.match(detail, /cache proof ran 9 hazards: [45] restored.*0 failed, and two runs write the same bytes/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0211-cache-proof", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0211-cache-proof");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
