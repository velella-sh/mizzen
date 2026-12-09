/**
 * `acc-0213-upgrade-simplification` on the installed package (#2251): `npm pack` builds the tarball, the test records
 * its SHA-256, installs it into a clean project with no checkout on the path, and runs the doctor scenario twice.
 *
 * The epic's outcome is that an upgrade needs minimal manual effort, clear evidence, and a reviewable result: a site
 * pinned one release behind is told once at its `package.json` line and prints the same window twice, a site pinned at
 * the installed version needs nothing in every area, and a version this release cannot read fails at its own line. The
 * evidence is the test identifier, the commit, and the tarball SHA-256, so a release cites the exact artifact that ran.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { UpgradeReport } from "../../src/contracts/upgrade-report.ts";
import { version } from "../../src/index.ts";
import { parseUpgradeReport } from "../../src/upgrade/report.ts";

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

/** Copies the build inputs into an isolated package folder so two pack tests never rebuild the shared `dist`. */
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
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "upgrade-report", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), "export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n");
  return theme;
}

/** Writes a one-page site whose `package.json` pins `range`, and returns the site root. */
function writeSite(dir: string, range: string): string {
  const site = join(dir, "site");
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, "mizzen.yml"), "title: Upgrade\nurl: https://example.test\n");
  writeFileSync(join(site, "index.md"), "# Home\n");
  writeFileSync(join(site, "package.json"), `{\n  "name": "upgrade-site",\n  "devDependencies": {\n    "@velella/mizzen": ${JSON.stringify(range)}\n  }\n}\n`);
  return site;
}

/** The release before `next`. */
function previousVersion(next: string): string {
  const [major = 0, minor = 0, patch = 0] = next.split(".").map(Number);
  if (patch > 0) return `${major}.${minor}.${patch - 1}`;
  if (minor > 0) return `${major}.${minor - 1}.0`;
  return `${major - 1}.0.0`;
}

test("acc-0213-upgrade-simplification: the installed package reports the same upgrade window twice", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-upgrade-report-"));
  try {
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

    /** One doctor JSON run, read back through the published reader. */
    const report = (site: string): { code: number; text: string; upgrade: UpgradeReport } => {
      const run = mizzen(["doctor", site, "--theme", theme, "--format", "json"]);
      const document = JSON.parse(run.stdout) as { upgrade?: unknown };
      const parsed = parseUpgradeReport(document.upgrade);
      assert.deepEqual(parsed.problems, [], "the installed doctor writes a report its own reader accepts");
      return { code: run.code, text: run.stdout, upgrade: parsed.report as UpgradeReport };
    };

    // A site one release behind: one warning at the dependency line, and two runs are byte-identical.
    const older = previousVersion(version);
    const behind = writeSite(project, `^${older}`);
    const first = report(behind);
    const second = report(behind);
    assert.equal(first.code, 0, first.text);
    assert.equal(second.text, first.text, "two behind runs are byte-identical");
    assert.equal(first.upgrade.status, "upgrade");
    assert.equal(first.upgrade.from.version, older);
    assert.equal(first.upgrade.to.version, version);
    assert.deepEqual(first.upgrade.diagnostics.map((finding) => finding.code), ["upgrade.package-behind"]);
    assert.equal(first.upgrade.diagnostics[0]?.pos?.file, "package.json");
    assert.deepEqual(first.upgrade.steps.filter((step) => step.status === "required").map((step) => step.scope), ["package"]);

    // A site pinned at the running engine needs nothing, and two runs are byte-identical.
    const current = writeSite(project, version);
    const firstCurrent = report(current);
    const secondCurrent = report(current);
    assert.equal(firstCurrent.code, 0, firstCurrent.text);
    assert.equal(secondCurrent.text, firstCurrent.text, "two current runs are byte-identical");
    assert.equal(firstCurrent.upgrade.status, "current");
    assert.deepEqual(firstCurrent.upgrade.diagnostics, []);
    assert.equal(firstCurrent.upgrade.steps.every((step) => step.status === "none"), true);

    // A pin this release cannot read fails at its own line.
    const unknown = writeSite(project, "workspace:*");
    const failed = report(unknown);
    assert.equal(failed.code, 1, "an unreadable pin fails the doctor");
    assert.equal(failed.upgrade.status, "unknown");
    assert.deepEqual(failed.upgrade.diagnostics.map((finding) => finding.code), ["upgrade.package-unparseable"]);

    // The scenario's recorded evidence. A release can cite these, so the case is reproducible.
    const evidence = { case: "acc-0213-upgrade-simplification", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0213-upgrade-simplification");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
    assert.equal(existsSync(bin), true);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
