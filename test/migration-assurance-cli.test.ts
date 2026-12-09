/**
 * The two public entry points the epic names, exercised through the CLI (#2183): `mizzen diff --assurance` writes the
 * record for two built folders and exits 1 when the change is not lossless, and `mizzen import --assurance` writes the
 * record for a migration and exits 1 when a page cannot be carried. Every case checks the record the command leaves on
 * disk through the published reader, so the report a user keeps is the one the contract describes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { MigrationAssurance } from "../src/contracts/migration-assurance.ts";
import { readMigrationAssurance } from "../src/migration/assurance.ts";

const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));

/** One CLI run: its exit code and both streams. */
interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function run(args: readonly string[], cwd: string): Run {
  try {
    const result = execFileSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", stdio: "pipe" });
    return { code: 0, stdout: result, stderr: "" };
  } catch (err) {
    const failed = err as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

/** Writes a minimal theme and returns its folder. */
function writeTheme(root: string): string {
  const theme = join(root, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "assurance", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** Writes a three-page site and returns its folder. */
function writeSite(root: string): string {
  const site = join(root, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Assurance\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
    "guide/b.md": "---\ntitle: B\n---\n# B\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** The record a command wrote, through the published reader. */
function recordOf(file: string): MigrationAssurance {
  const parsed = readMigrationAssurance(JSON.parse(readFileSync(file, "utf8")));
  assert.deepEqual(parsed.problems, [], `${file} read cleanly`);
  return parsed.assurance as MigrationAssurance;
}

/** A status map keyed by category, for a compact assertion. */
function statuses(record: MigrationAssurance): Record<string, string> {
  return Object.fromEntries(record.categories.map((category) => [category.category, category.status]));
}

test("mizzen diff --assurance records a lossless pair and exits 0", () => {
  const root = mkdtempSync(join(tmpdir(), "assurance-diff-"));
  try {
    const theme = writeTheme(root);
    const site = writeSite(root);
    const out = join(root, "out");
    assert.equal(run(["build", site, "--out", out, "--theme", theme], root).code, 0);
    const copy = join(root, "out-copy");
    execFileSync("cp", ["-R", out, copy]);

    const report = join(root, "assurance.json");
    const result = run(["diff", out, copy, "--assurance", report], root);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Migration assurance \(diff\): lossless\./);
    const record = recordOf(report);
    assert.equal(record.source, "diff");
    assert.equal(record.passed, true);
    assert.deepEqual(statuses(record), { urls: "preserved", content: "preserved", order: "preserved", rollback: "preserved" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen diff --assurance fails on a lost page and a changed body, and names both", () => {
  const root = mkdtempSync(join(tmpdir(), "assurance-diff-"));
  try {
    const theme = writeTheme(root);
    const site = writeSite(root);
    const out = join(root, "before");
    assert.equal(run(["build", site, "--out", out, "--theme", theme], root).code, 0);

    rmSync(join(site, "guide/b.md"));
    writeFileSync(join(site, "guide/a.md"), "---\ntitle: A\n---\n# A changed\n");
    const after = join(root, "after");
    assert.equal(run(["build", site, "--out", after, "--theme", theme], root).code, 0);

    const report = join(root, "assurance.json");
    const result = run(["diff", out, after, "--assurance", report], root);
    assert.equal(result.code, 1, "a lossy change fails the command");
    assert.match(result.stderr, /not lossless/);
    const record = recordOf(report);
    assert.equal(record.passed, false);
    assert.equal(statuses(record).urls, "lost");
    assert.equal(statuses(record).content, "lost");
    const codes = record.findings.map((finding) => finding.code);
    assert.ok(codes.includes("assurance.url-lost"), codes.join(", "));
    assert.ok(codes.includes("assurance.content-changed"), codes.join(", "));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen diff --assurance refuses to overwrite a record and refuses --base", () => {
  const root = mkdtempSync(join(tmpdir(), "assurance-diff-"));
  try {
    const theme = writeTheme(root);
    const site = writeSite(root);
    const out = join(root, "out");
    assert.equal(run(["build", site, "--out", out, "--theme", theme], root).code, 0);
    const report = join(root, "assurance.json");
    assert.equal(run(["diff", out, out, "--assurance", report], root).code, 0);
    const second = run(["diff", out, out, "--assurance", report], root);
    assert.equal(second.code, 2, "a record is written once");

    const withBase = run(["diff", site, "--base", "HEAD", "--assurance", report], root);
    assert.equal(withBase.code, 2);
    assert.match(withBase.stderr, /not valid with --base/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen import --assurance records a lossless migration", () => {
  const root = mkdtempSync(join(tmpdir(), "assurance-import-"));
  try {
    const source = join(root, "source");
    mkdirSync(join(source, "docs"), { recursive: true });
    writeFileSync(join(source, "mkdocs.yml"), "site_name: Legacy\n");
    writeFileSync(join(source, "docs", "index.md"), "# Home\n\nBody.\n");
    writeFileSync(join(source, "docs", "guide.md"), "# Guide\n\nText.\n");

    const report = join(root, "assurance.json");
    const result = run(["import", "mkdocs", source, "--assurance", report], root);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Migration assurance \(import\): lossless\./);
    const record = recordOf(report);
    assert.equal(record.source, "import");
    assert.equal(record.passed, true);
    assert.ok(record.after.urls.includes("/guide/"), "the generated project answers at the source's address");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen import --assurance fails when a page is carried only approximately", () => {
  const root = mkdtempSync(join(tmpdir(), "assurance-import-"));
  try {
    const source = join(root, "source");
    mkdirSync(join(source, "docs"), { recursive: true });
    writeFileSync(join(source, "mkdocs.yml"), "site_name: Legacy\n");
    // A link to a page the source does not have is a manual item, so the page is approximate, not full.
    writeFileSync(join(source, "docs", "index.md"), "# Home\n\nSee [missing](missing.md).\n");
    const report = join(root, "assurance.json");
    const result = run(["import", "mkdocs", source, "--assurance", report], root);
    assert.equal(result.code, 1, "an approximate page fails the migration");
    assert.match(result.stderr, /assurance\.content-changed/);
    const record = recordOf(report);
    assert.equal(record.passed, false);
    assert.equal(record.categories.find((category) => category.category === "content")!.status, "changed");
    assert.deepEqual(
      record.categories.find((category) => category.category === "urls")!.status,
      "preserved",
      "the address is kept; only the content fidelity changed",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen import refuses --assurance with --corpus", () => {
  const root = mkdtempSync(join(tmpdir(), "assurance-import-"));
  try {
    const result = run(["import", "--corpus", join(root, "nosuch.json"), "--assurance", join(root, "a.json")], root);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /not valid with --corpus/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
