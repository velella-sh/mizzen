/**
 * `acc-0214-final-security-review` on the installed tarball (#2259): the package is compiled and packed in a scratch
 * copy, the tarball's SHA-256 is recorded, and it is installed into a clean project with no checkout on the path. Both
 * public entry points the epic names are then exercised from the installed package, twice each: `mizzen doctor` runs
 * the security review over a clean site and a leaking one, and `npm audit` plus `npm pack --dry-run` measure the
 * dependency set and published files the installed package carries. Every pair must agree, the audit must stay inside
 * the zero-advisory budget, and the evidence the case records - the test identifier, the commit, and the tarball
 * SHA-256 - is read from the run so a release can cite it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const CASE = "acc-0214-final-security-review";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** One installed CLI run: its exit code and both streams. */
interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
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

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "final-security-review", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), "export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n");
  return theme;
}

/** Writes a site into `dir/name`; a `leak` site renders a live-looking credential into a public page. */
function writeSite(dir: string, name: string, leak: boolean): string {
  const site = join(dir, name);
  const files: Record<string, string> = {
    "mizzen.yml": "title: Security\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n\n# Home\n\nPublic.\n\n:::private\nPRIVATE-CANARY-0214\n:::\n",
  };
  if (leak) files["leak.md"] = `---\ntitle: Leak\n---\n\nnpm_${"d".repeat(36)}\n`;
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

test(`${CASE}: doctor and npm audit run twice from the installed tarball`, () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-final-security-review-"));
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
    mkdirSync(project);
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const installed = join(project, "node_modules", "@velella", "mizzen");
    const bin = join(installed, "bin", "mizzen.js");
    const theme = writeTheme(project);

    /** Runs the installed binary; never the checkout. */
    const run = (args: readonly string[]): Run => {
      try {
        const stdout = execFileSync(process.execPath, [bin, ...args], { cwd: project, encoding: "utf8", stdio: "pipe" });
        return { code: 0, stdout, stderr: "" };
      } catch (error) {
        const failed = error as { status?: number; stdout?: string; stderr?: string };
        return { code: failed.status ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
      }
    };
    /** Runs `npm` in the installed package or the project and returns its stdout. */
    const npm = (args: readonly string[], cwd: string): string =>
      execFileSync("npm", args, { cwd, encoding: "utf8", stdio: "pipe", shell: process.platform === "win32", timeout: 300_000 });

    // The security report entry point: a clean site passes twice with byte-identical output...
    const clean = writeSite(project, "clean", false);
    const cleanOne = run(["doctor", clean, "--theme", theme, "--format", "json"]);
    const cleanTwo = run(["doctor", clean, "--theme", theme, "--format", "json"]);
    assert.equal(cleanOne.code, 0, cleanOne.stdout + cleanOne.stderr);
    assert.equal(cleanOne.stdout, cleanTwo.stdout, "two clean doctor runs print the same bytes");
    assert.equal(cleanOne.stdout.includes("security-review."), false, "a clean site reports no security finding");

    // ...and a site whose public page carries a credential fails deterministically at the same stable code.
    const leak = writeSite(project, "leak", true);
    const leakOne = run(["doctor", leak, "--theme", theme, "--format", "json"]);
    const leakTwo = run(["doctor", leak, "--theme", theme, "--format", "json"]);
    assert.equal(leakOne.code, 1, leakOne.stderr);
    assert.match(leakOne.stdout, /security-review\.no-credential/);
    assert.equal(leakOne.stdout, leakTwo.stdout, "two failing doctor runs print the same bytes");
    assert.equal(leakOne.stdout.includes("PRIVATE-CANARY-0214"), false, "the private block never reaches the report");

    // The npm audit entry point: the installed tree carries no advisory, twice measured the same.
    const auditCounts = (): Record<string, number> => {
      const audit = JSON.parse(npm(["audit", "--json"], project)) as { metadata?: { vulnerabilities?: Record<string, number> } };
      return audit.metadata?.vulnerabilities ?? {};
    };
    const auditOne = auditCounts();
    const auditTwo = auditCounts();
    assert.deepEqual(auditOne, auditTwo, "two audit runs count the same advisories");
    assert.equal(auditOne["total"] ?? 0, 0, "the installed tree carries no advisory");

    // The published set: what npm packs from the installed package, twice, with the required entries and no test file.
    const packedFiles = (): string[] => {
      const [packed] = JSON.parse(npm(["pack", "--dry-run", "--json", "--ignore-scripts"], installed)) as { files: { path: string }[] }[];
      return packed!.files.map((file) => file.path).sort();
    };
    const filesOne = packedFiles();
    assert.deepEqual(filesOne, packedFiles(), "two pack runs publish the same files");
    assert.equal(filesOne.some((file) => /^(?:test|fixtures|coverage|\.github)\//.test(file)), false, "no test or fixture file is published");
    for (const entry of ["bin/mizzen.js", "schema/security-review.schema.json", "dist/index.js"]) {
      assert.ok(filesOne.includes(entry), `${entry} is published`);
    }

    // The evidence a release cites, read from the run, not printed by a tool.
    const evidence = { case: CASE, commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-final-security-review");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
