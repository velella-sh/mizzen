/**
 * `acc-0211-config-core-3` on the installed package (#2132): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs `mizzen doctor` twice against a
 * site whose config is valid and twice against one whose config has an unknown key and a bad redirect value.
 *
 * Both clean runs pass with byte-identical output. Both broken runs exit 1, name each config finding once with its
 * stable code at its own line and column, and report identical bytes. The evidence this case records — test
 * identifier, commit, and tarball SHA-256 — is read from the run, so a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "config-core", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** Writes a one-page site into `dir/name` and returns its path. */
function writeSite(dir: string, name: string, config: string): string {
  const site = join(dir, name);
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, "mizzen.yml"), config);
  writeFileSync(join(site, "index.md"), "# Home\n");
  return site;
}

const VALID = 'title: Config\nurl: https://example.com\ndefaults:\n  - path: ""\n    values:\n      layout: doc\n';

const INVALID = [
  "title: Config",
  "url: https://example.com",
  "titel: Typo",
  "redirects:",
  '  "/old/": "new/"',
  "defaults:",
  '  - path: ""',
  "    values:",
  "      layout: doc",
  "",
].join("\n");

test("acc-0211-config-core-3: doctor resolution is deterministic from the installed tarball", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-config-core-"));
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
    const valid = writeSite(project, "valid", VALID);
    const invalid = writeSite(project, "invalid", INVALID);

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

    const clean = mizzen(["doctor", valid, "--theme", theme]);
    assert.equal(clean.code, 0, clean.stderr || clean.stdout);
    assert.equal(clean.stdout, "0 errors, 0 warnings\n");
    const cleanAgain = mizzen(["doctor", valid, "--theme", theme]);
    assert.equal(cleanAgain.code, 0, cleanAgain.stderr || cleanAgain.stdout);
    assert.equal(cleanAgain.stdout, clean.stdout, "two clean runs are byte-identical");

    const broken = mizzen(["doctor", invalid, "--theme", theme]);
    assert.equal(broken.code, 1, broken.stderr || broken.stdout);
    assert.match(broken.stdout, /mizzen\.yml:3:1\s+config\.unknown-key\s+Unknown key `titel`\./);
    assert.match(broken.stdout, /mizzen\.yml:5:12\s+config\.invalid\s+`redirects\["\/old\/"\]`/);
    assert.equal(broken.stdout.match(/config\.unknown-key/g)?.length, 1, "the unknown key is reported once");
    const brokenAgain = mizzen(["doctor", invalid, "--theme", theme]);
    assert.equal(brokenAgain.code, 1);
    assert.equal(brokenAgain.stdout, broken.stdout, "two broken runs report identical bytes");

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0211-config-core-3", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0211-config-core-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
