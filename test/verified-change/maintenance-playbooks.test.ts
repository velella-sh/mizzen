/**
 * `acc-0214-maintenance-playbooks` on the installed package (#2279): the package is compiled and packed in a scratch
 * copy, the tarball's SHA-256 is recorded, and it is installed into a clean project with no checkout on the path. The
 * five playbooks under `docs/recipes/playbooks/` then pass their version 1 contract with the repository's own commands
 * and scripts, `CONTRIBUTING.md` links each one, and every `mizzen` command a page names answers `--help` in the
 * installed binary. The whole scenario runs twice and must print the same bytes both times.
 *
 * The evidence this case records - the test identifier, the commit, and the tarball SHA-256 - is read from the run, not
 * printed by the CLI, so a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptMaintenancePlaybooks } from "../../scripts/acceptance/maintenance-playbooks.ts";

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

test("acc-0214-maintenance-playbooks: the installed tarball checks the five playbooks twice", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-maintenance-playbooks-"));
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

    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptMaintenancePlaybooks({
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
    assert.match(detail, /maintenance playbooks: 5 pages checked, \d+ mizzen commands resolve from the installed package, twice the same bytes/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0214-maintenance-playbooks", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-maintenance-playbooks");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
