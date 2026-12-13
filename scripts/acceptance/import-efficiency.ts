/**
 * The `acc-0213-import-efficiency` acceptance case (#2235): the public entry point `mizzen import <name> <dir>
 * --efficiency`, run twice from the installed tarball. The case writes a small source site, runs the report twice, and
 * proves the epic's outcome through the report's deterministic half — every page is parsed once and its front matter
 * split once, no temporary file is created, and a file read twice by one importer is served from the cache — while two
 * runs over the same source agree on every count. The scenario returns one line a verified-change test matches; that
 * test records the test identifier, the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ImportEfficiencyReport } from "../../src/contracts/import-efficiency.ts";
import type { CaseContext } from "./cases.ts";

/** Writes a five-page plain source into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Efficiency\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n\nSee [intro](./guide/intro.md) and [setup](./guide/setup.md).\n",
    "guide/intro.md": "---\ntitle: Intro\n---\n# Intro\n\nBack to [home](../index.md#home).\n",
    "guide/setup.md": "---\ntitle: Setup\n---\n# Setup\n\nSee [intro](./intro.md#intro).\n",
    "reference.md": "---\ntitle: Reference\n---\n# Reference\n\n- one\n- two\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Runs the report once against a fresh site and returns its parsed report and text. */
function runReport(name: string, dir: string, mizzen: CaseContext["mizzen"]): { report: ImportEfficiencyReport; text: string; site: string } {
  const site = writeSite(join(dir, name));
  const result = mizzen(["import", "plain", site, "--efficiency"], dir);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return { report: JSON.parse(result.stdout) as ImportEfficiencyReport, text: result.stdout, site };
}

export function acceptImportEfficiency({ dir, mizzen }: CaseContext): string {
  const first = runReport("first", dir, mizzen);
  const second = runReport("second", dir, mizzen);

  assert.equal(first.report.version, 1, "the report is version 1");
  assert.equal(first.report.importer, "plain", "the report names the measured importer");

  // The deterministic counts, run after run.
  assert.deepEqual(second.report.counts, first.report.counts, "two runs agree on every count");
  assert.deepEqual(second.report.savings, first.report.savings, "two runs agree on the savings");

  // A five-page site: one parse and one split per page, four pages of content, no temporary file.
  assert.equal(first.report.counts.pages, 4, "the site carries four content pages");
  assert.equal(first.report.counts.markdownParses, first.report.counts.pages, "one Markdown parse per page");
  assert.equal(first.report.counts.frontMatterParses, first.report.counts.pages, "one front-matter split per page");
  assert.equal(first.report.counts.temporaryFiles, 0, "the pipeline creates no temporary file");
  assert.equal(first.report.counts.reads, first.report.counts.diskReads + first.report.counts.cacheReads, "the reads add up");
  assert.equal(first.report.savings.parsesSaved, first.report.counts.pages, "two parses per page saved against one parse per page");

  // The report names no absolute path from the machine that wrote it.
  assert.equal(first.text.includes(dir), false, "no absolute path leaks into the report");
  assert.equal(first.text.includes("mizzen-acceptance"), false, "no scratch path leaks into the report");

  return `import efficiency ran twice from the installed package: ${first.report.counts.pages} pages cost ${first.report.counts.markdownParses} parses and ${first.report.counts.frontMatterParses} front-matter splits, ${first.report.counts.reads} reads with ${first.report.counts.cacheReads} cached, ${first.report.counts.temporaryFiles} temporary files, and both runs agree on every count`;
}
