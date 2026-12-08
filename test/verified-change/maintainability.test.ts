/**
 * `acc-0212-maintainability` on the installed tarball (#2190): the package is compiled and packed in a scratch copy, never
 * the checkout's shared `dist` another test may be rebuilding, so the case records the tarball's SHA-256, installs it into a
 * clean project with no checkout on the path, and runs the epic's public entry point — the shipped `dist/gates/run.js` —
 * against scenario trees that each break one rule. Both runs over a clean tree write byte-identical reports, and each
 * failing tree exits 1 with the stable code and the source line the epic names, so the result is deterministic and the
 * evidence proves the gates from the artifact a consumer installs.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptMaintainability } from "../../scripts/acceptance/maintainability.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const CASE = "acc-0212-maintainability";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/**
 * Copies the build inputs into an isolated package folder. `npm pack` runs `prepack` there, so two pack tests in one test
 * shard never rebuild or remove the shared `dist` at the same time.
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

test(`${CASE}: the installed package decides the four gates from a tree and its budget, twice, deterministically`, () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-maintainability-"));
  try {
    // Build the tarball from an isolated copy, so this case never reads the checkout's shared `dist`.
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
    const runner = join(project, "node_modules", "@velella", "mizzen", "dist", "gates", "run.js");
    assert.ok(readFileSync(runner, "utf8").length > 0, "the installed package ships the runner");

    // The scenario's own folders live outside `project`, so the runner is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptMaintainability({
      dir,
      run: (root, args) => {
        const result = spawnSync(process.execPath, [runner, ...args], {
          cwd: root,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 120_000,
        });
        return { status: result.status ?? 2, stdout: result.stdout, stderr: result.stderr };
      },
    });
    assert.match(detail, /four gates on the installed runner/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: CASE, commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0212-maintainability");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
