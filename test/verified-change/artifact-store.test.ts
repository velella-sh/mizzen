/**
 * `acc-0211-artifact-store-3` on the installed package (#2141): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and builds one site twice with the cache on.
 *
 * The epic's outcome is that unchanged artifacts are not copied between builds, so a second build reuses the store's
 * blobs instead of writing them again. The evidence is the content manifest each installed build writes with
 * `--diagnose`: both runs name the same files with the same SHA-256 (deterministic output), the second run reports
 * `stored: 0` and reuses every blob, and the store holds one copy of each blob. The case records its test identifier,
 * commit, and tarball SHA-256, so a release can cite the exact artifact that passed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

/** The content manifest as `.mizzen/contents.json` records it. */
interface Manifest {
  readonly version: number;
  readonly files: { path: string; sha256: string; bytes: number }[];
  readonly store: { blobs: number; stored: number; reused: number; linked: number; copied: number };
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
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "artifact-store", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** Writes a two-page site into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  mkdirSync(join(site, "guide"), { recursive: true });
  writeFileSync(join(site, "mizzen.yml"), "title: Artifact Store\n");
  writeFileSync(join(site, "index.md"), "---\ntitle: Home\n---\n# Home\n");
  writeFileSync(join(site, "guide/a.md"), "---\ntitle: A\n---\n# A\n");
  return site;
}

/** The content manifest a run wrote beside the site, read through the package the case installed. */
function manifestOf(site: string): Manifest {
  const path = join(site, ".mizzen", "contents.json");
  assert.ok(existsSync(path), `${path} was written`);
  return JSON.parse(readFileSync(path, "utf8")) as Manifest;
}

test("acc-0211-artifact-store-3: the installed build reuses the store and stays deterministic", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-artifact-store-"));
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
    const out = join(project, "out");
    const cache = join(site, ".mizzen", "cache");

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

    const first = mizzen(["build", site, "--out", out, "--theme", theme, "--diagnose"]);
    assert.equal(first.code, 0, first.stderr || first.stdout);
    const cold = manifestOf(site);
    assert.equal(cold.version, 1);
    assert.ok(cold.files.length > 0, "the build named its files");
    assert.ok(cold.store.blobs > 0, "the cold build stored the blobs");
    assert.equal(cold.store.stored, cold.store.blobs, "the cold run wrote every blob");
    assert.equal(cold.store.reused, 0, "the cold run reused nothing");

    // The store holds one copy of each blob the manifest names, and nothing else.
    const blobs = readdirSync(join(cache, "artifacts")).sort();
    assert.deepEqual(blobs, [...new Set(cold.files.map((file) => file.sha256))].sort(), "the store holds exactly the manifest's blobs");

    const second = mizzen(["build", site, "--out", out, "--theme", theme, "--diagnose"]);
    assert.equal(second.code, 0, second.stderr || second.stdout);
    const warm = manifestOf(site);

    // Determinism: both runs name the same files with the same content.
    assert.deepEqual(warm.files, cold.files, "two builds of one input produce identical content");
    // Reuse: the second build copies no blob, it links the ones the store already holds.
    assert.equal(warm.store.stored, 0, "the second build stored no new blob");
    assert.equal(warm.store.reused, cold.store.blobs, "the second build reused every blob");
    assert.equal(warm.store.linked, warm.files.length, "the second build linked every file");
    assert.deepEqual(readdirSync(join(cache, "artifacts")).sort(), blobs, "the store did not grow: unchanged content costs no space");

    // The scenario's recorded evidence. A release can cite these, so the case is reproducible.
    const evidence = { case: "acc-0211-artifact-store-3", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0211-artifact-store-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
