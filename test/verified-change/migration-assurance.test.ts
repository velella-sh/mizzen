/**
 * `acc-0212-migration-assurance-3` on the installed package (#2184): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the acceptance scenario twice.
 *
 * The epic's outcome is that an upgrade and a site migration are lossless and deterministic: `mizzen diff --assurance`
 * over two builds of one site writes the same lossless record both times, and `mizzen import --assurance` over one
 * mkdocs project writes the same lossless record both times. The evidence is the test identifier, the commit, and the
 * tarball SHA-256, so a release can cite the exact artifact that passed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { MigrationAssurance } from "../../src/contracts/migration-assurance.ts";
import { readMigrationAssurance } from "../../src/migration/assurance.ts";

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
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "migration-assurance", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** Writes a three-page site into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  mkdirSync(join(site, "guide"), { recursive: true });
  writeFileSync(join(site, "mizzen.yml"), "title: Migration Assurance\nurl: https://example.net\n");
  writeFileSync(join(site, "index.md"), "---\ntitle: Home\n---\n# Home\n");
  writeFileSync(join(site, "guide/start.md"), "---\ntitle: Start\n---\n# Start\n");
  writeFileSync(join(site, "guide/next.md"), "---\ntitle: Next\n---\n# Next\n");
  return site;
}

/** Writes a small mkdocs project into `dir/source` and returns its path. */
function writeSource(dir: string): string {
  const source = join(dir, "source");
  mkdirSync(join(source, "docs"), { recursive: true });
  writeFileSync(join(source, "mkdocs.yml"), "site_name: Legacy Docs\n");
  writeFileSync(join(source, "docs", "index.md"), "# Home\n\nBody.\n");
  writeFileSync(join(source, "docs", "guide.md"), "# Guide\n\nText.\n");
  return source;
}

/** Reads a written record through the published reader. */
function recordOf(file: string): MigrationAssurance {
  assert.ok(existsSync(file), `${file} was written`);
  const parsed = readMigrationAssurance(JSON.parse(readFileSync(file, "utf8")));
  assert.deepEqual(parsed.problems, [], `${file} read cleanly`);
  return parsed.assurance as MigrationAssurance;
}

test("acc-0212-migration-assurance-3: the installed package records lossless upgrades and migrations twice", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-migration-assurance-"));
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
    const source = writeSource(project);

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

    const build = (out: string) => {
      const result = mizzen(["build", site, "--out", out, "--theme", theme]);
      assert.equal(result.code, 0, result.stderr || result.stdout);
    };

    // Run the scenario twice: each run rebuilds both sides, writes its records, and reads them back.
    const run = (label: string): { diff: MigrationAssurance; imp: MigrationAssurance; texts: [string, string] } => {
      build(`${label}-before`);
      build(`${label}-after`);
      const diffFile = join(project, `${label}-diff.json`);
      const diff = mizzen(["diff", join(project, `${label}-before`), join(project, `${label}-after`), "--assurance", diffFile]);
      assert.equal(diff.code, 0, diff.stderr || diff.stdout);
      const importFile = join(project, `${label}-import.json`);
      const imported = mizzen(["import", "mkdocs", source, "--assurance", importFile]);
      assert.equal(imported.code, 0, imported.stderr || imported.stdout);
      return {
        diff: recordOf(diffFile),
        imp: recordOf(importFile),
        texts: [readFileSync(diffFile, "utf8"), readFileSync(importFile, "utf8")],
      };
    };

    const first = run("one");
    const second = run("two");

    // The upgrade of a site that did not change is lossless, both times.
    assert.equal(first.diff.passed, true, first.diff.findings.map((finding) => finding.code).join(", "));
    assert.equal(second.diff.passed, true);
    assert.equal(first.diff.source, "diff");
    for (const category of first.diff.categories) assert.equal(category.status, "preserved", category.category);

    // The migration places every page at the address it answered at, both times.
    assert.equal(first.imp.passed, true, first.imp.findings.map((finding) => finding.code).join(", "));
    assert.equal(second.imp.passed, true);
    assert.equal(first.imp.source, "import");
    assert.ok(first.imp.after.urls.includes("/guide/"), "the generated project answers at the source's address");

    // Determinism: the two runs write identical bytes.
    assert.equal(second.texts[0], first.texts[0], "two diff records are byte-identical");
    assert.equal(second.texts[1], first.texts[1], "two import records are byte-identical");

    // A page the site no longer publishes is a lost address, so the same comparison fails.
    rmSync(join(site, "guide/next.md"));
    build("lossy-after");
    const lossyFile = join(project, "lossy.json");
    const lossy = mizzen(["diff", join(project, "one-before"), join(project, "lossy-after"), "--assurance", lossyFile]);
    assert.equal(lossy.code, 1, "a lost page fails the comparison");
    assert.equal(recordOf(lossyFile).passed, false);

    // The scenario's recorded evidence. A release can cite these, so the case is reproducible.
    const evidence = { case: "acc-0212-migration-assurance-3", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0212-migration-assurance-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
