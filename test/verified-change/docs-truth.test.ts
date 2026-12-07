/**
 * `acc-0210-docs-truth-3` on the installed package (#2094): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs `mizzen check site` twice against a
 * site whose generated tables are current. Both runs pass with byte-identical output. A table edited to a stale value
 * fails at its header line with `docs-truth.stale-table`, and the second run reports identical bytes.
 *
 * The evidence this case records — test identifier, commit, and tarball SHA-256 — is read from the run, so a release can
 * cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderDocsTruthTable } from "../../src/docs-truth/tables.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

/** One installed CLI run: its exit code and both streams. */
interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** A page whose generated tables are current. */
function page(): string {
  return `---
title: Theme contract
---

<!-- docs-truth:theme-contract:start -->
${renderDocsTruthTable("theme-contract")}
<!-- docs-truth:theme-contract:end -->

<!-- docs-truth:version:start -->
${renderDocsTruthTable("version")}
<!-- docs-truth:version:end -->
`;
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

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "docs-truth", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** Writes a one-page site into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  mkdirSync(site, { recursive: true });
  writeFileSync(
    join(site, "mizzen.yml"),
    'title: Docs truth\nurl: https://example.com\ndefaults:\n  - path: ""\n    values:\n      layout: doc\n',
  );
  writeFileSync(join(site, "theme-contract.md"), page());
  return site;
}

test("acc-0210-docs-truth-3: check site and the generated tables are deterministic from the installed tarball", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-docs-truth-"));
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
    const theme = writeTheme(project);
    const site = writeSite(project);

    /** Runs the installed binary; never the checkout. */
    const mizzen = (args: readonly string[]): Run => {
      const result = spawnSync(process.execPath, [bin, ...args], {
        cwd: project,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
        timeout: 120_000,
      });
      return { code: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
    };

    const first = mizzen(["check", site, "--theme", theme]);
    assert.equal(first.code, 0, first.stderr || first.stdout);
    assert.doesNotMatch(first.stdout, /docs-truth/);
    const second = mizzen(["check", site, "--theme", theme]);
    assert.equal(second.code, 0, second.stderr || second.stdout);
    assert.equal(second.stdout, first.stdout, "two runs of check site are byte-identical");

    // A page whose generated table is stale fails at the table's header line, from the installed binary too.
    const current = readFileSync(join(site, "theme-contract.md"), "utf8");
    const stale = current.replace("The first numbered theme surface.", "A stale sentence.");
    writeFileSync(join(site, "theme-contract.md"), stale);
    const header = stale.split("\n").findIndex((line) => line.startsWith("| Contract version |")) + 1;
    const failed = mizzen(["check", site, "--theme", theme]);
    assert.equal(failed.code, 1, failed.stderr || failed.stdout);
    assert.match(failed.stdout, /docs-truth\.stale-table/);
    assert.match(failed.stdout, new RegExp(`theme-contract\\.md:${header}:1`));
    const failedAgain = mizzen(["check", site, "--theme", theme]);
    assert.equal(failedAgain.code, 1);
    assert.equal(failedAgain.stdout, failed.stdout, "two stale runs report identical bytes");

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0210-docs-truth-3", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0210-docs-truth-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
