/**
 * The Lossless Upgrades and Migrations acceptance scenario (#2184): exercise both public entry points through the
 * installed binary and record a lossless-upgrade verdict for each.
 *
 * `mizzen diff --assurance` compares two builds of one site and must call an unchanged pair lossless; `mizzen import
 * --assurance` records a migration of a small mkdocs project and must call it lossless too. A record is written once,
 * so the case checks the bytes of each before moving on, and a lost page is proved to fail the same comparison. This is
 * the scenario a release runs twice (see `test/verified-change/migration-assurance.test.ts`), so it must be
 * deterministic: every step builds, compares, and reads the same bytes on every run.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MigrationAssurance } from "../../src/contracts/migration-assurance.ts";
import { readMigrationAssurance } from "../../src/migration/assurance.ts";
import type { CaseContext } from "./cases.ts";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a three-page site into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Migration Assurance\nurl: https://example.net\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/start.md": "---\ntitle: Start\n---\n# Start\n",
    "guide/next.md": "---\ntitle: Next\n---\n# Next\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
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

export function acceptMigrationAssurance({ dir, mizzen }: CaseContext): string {
  const theme = writeMinimalTheme(dir);
  const site = writeSite(dir);
  const build = (root: string, out: string) => {
    const result = mizzen(["build", root, "--out", out, "--theme", theme], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };

  // Two builds of one site are the same site: an upgrade that changes nothing must be called lossless.
  build(site, "before");
  build(site, "after");
  const diffReport = join(dir, "diff-assurance.json");
  const diff = mizzen(["diff", join(dir, "before"), join(dir, "after"), "--assurance", diffReport], dir);
  assert.equal(diff.status, 0, diff.stderr || diff.stdout);
  const diffRecord = recordOf(diffReport);
  assert.equal(diffRecord.passed, true, diffRecord.findings.map((finding) => finding.code).join(", "));
  assert.equal(diffRecord.source, "diff");
  assert.equal(diffRecord.categories.length, 4);
  for (const category of diffRecord.categories) assert.equal(category.status, "preserved", category.category);

  // A page dropped from the site is a lost address, so the same comparison fails and names it.
  const reduced = join(dir, "reduced");
  mkdirSync(reduced, { recursive: true });
  writeFileSync(join(reduced, "mizzen.yml"), "title: Migration Assurance\nurl: https://example.net\n");
  writeFileSync(join(reduced, "index.md"), "---\ntitle: Home\n---\n# Home\n");
  mkdirSync(join(reduced, "guide"), { recursive: true });
  writeFileSync(join(reduced, "guide", "start.md"), "---\ntitle: Start\n---\n# Start\n");
  const reducedOut = join(dir, "reduced-out");
  build(reduced, reducedOut);
  const lossyReport = join(dir, "lossy-assurance.json");
  const lossy = mizzen(["diff", join(dir, "before"), reducedOut, "--assurance", lossyReport], dir);
  assert.equal(lossy.status, 1, "a lost page fails the comparison");
  assert.ok(recordOf(lossyReport).passed === false, "the record says the change is not lossless");

  // A migration must place every content page at the address it answered at.
  const source = writeSource(dir);
  const importReport = join(dir, "import-assurance.json");
  const imported = mizzen(["import", "mkdocs", source, "--assurance", importReport], dir);
  assert.equal(imported.status, 0, imported.stderr || imported.stdout);
  const importRecord = recordOf(importReport);
  assert.equal(importRecord.passed, true, importRecord.findings.map((finding) => finding.code).join(", "));
  assert.equal(importRecord.source, "import");
  assert.ok(importRecord.after.urls.includes("/guide/"), "the generated project answers at the source's address");

  return `diff lossless (${diffRecord.after.fingerprint.slice(0, 12)}), a lost page exits 1, import lossless (${importRecord.after.fingerprint.slice(0, 12)})`;
}
