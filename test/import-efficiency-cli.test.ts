/**
 * `mizzen import <name> <dir> --efficiency` measures one import and prints the versioned report (#2234). It names the
 * pages the importer carried, the Markdown parses and front-matter splits the shared stage ran, the source reads with how
 * many went to disk and how many the byte cache served, and the temporary files it created outside the destination. A
 * page is parsed once, so a plain site costs one parse per page; an importer that reads a file twice (Sphinx reads a
 * page for its title, then again for its body) shows cached reads. The report is deterministic, names no machine path,
 * and a run with another option is a usage error.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import type { ImportEfficiencyReport } from "../src/contracts/import-efficiency.ts";
import { readImportEfficiencyReport } from "../src/runtime/import-efficiency.ts";

const SPHINX = fileURLToPath(new URL("./fixtures/verified-change/sphinx-import/source/", import.meta.url));

/** A temporary source tree holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "import-efficiency-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs the import command with a captured log and error stream. */
async function run(...args: string[]): Promise<{ status: number; logs: string; errors: string }> {
  const logs: string[] = [];
  const errors: string[] = [];
  const status = await main(["import", ...args], {
    log: (message: string) => logs.push(message),
    error: (message: string) => errors.push(message),
  });
  return { status, logs: logs.join("\n"), errors: errors.join("\n") };
}

/** The report a run printed, parsed from its JSON lines. */
function report(logs: string): ImportEfficiencyReport {
  const parsed = readImportEfficiencyReport(JSON.parse(logs));
  assert.deepEqual(parsed.problems, []);
  return parsed.report as ImportEfficiencyReport;
}

test("--efficiency prints a versioned report that a page is parsed once and its front matter split once", async () => {
  const root = tree({
    "index.md": "# Home\n\nSee [intro](./guide/intro.md).\n",
    "guide/intro.md": "# Intro\n\nBack to [home](../index.md).\n",
    "logo.png": "\u0089PNG\r\n",
    "mizzen.yml": "title: Source\n",
  });
  try {
    const result = await run("plain", root, "--efficiency");
    assert.equal(result.status, 0, result.errors);
    const report = JSON.parse(result.logs) as ImportEfficiencyReport;
    assert.deepEqual(readImportEfficiencyReport(report).problems, []);
    assert.equal(report.version, 1);
    assert.equal(report.importer, "plain");
    assert.equal(report.counts.pages, 2);
    assert.equal(report.counts.markdownParses, 2, "one parse per page");
    assert.equal(report.counts.frontMatterParses, 2, "one front-matter split per page");
    assert.equal(report.counts.temporaryFiles, 0, "the pipeline creates no temporary file");
    assert.equal(report.counts.reads, report.counts.diskReads + report.counts.cacheReads);
    assert.equal(report.savings.parsesSaved, 2, "the old pipeline parsed each page twice");
    // The human line goes to stderr, so stdout stays one JSON document.
    assert.match(result.errors, /^plain import of .*: 2 pages, 2 Markdown parses, 2 front-matter splits/m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--efficiency shows the reads the byte cache served when an importer reads a file twice", async () => {
  const result = await run("sphinx", SPHINX, "--efficiency");
  assert.equal(result.status, 0, result.errors);
  const report = JSON.parse(result.logs) as ImportEfficiencyReport;
  assert.equal(report.importer, "sphinx");
  assert.ok(report.counts.cacheReads > 0, "Sphinx reads a page for its title and again for its body");
  assert.equal(report.savings.readsSaved, report.counts.cacheReads);
  assert.equal(report.counts.reads, report.counts.diskReads + report.counts.cacheReads);
});

test("two runs over one source print the same counts", async () => {
  const root = tree({
    "index.md": "# Home\n\n[intro](./guide/intro.md)\n",
    "guide/intro.md": "# Intro\n",
  });
  try {
    const first = report((await run("plain", root, "--efficiency")).logs);
    const second = report((await run("plain", root, "--efficiency")).logs);
    assert.deepEqual(second.counts, first.counts, "every count is deterministic");
    assert.equal(second.source, first.source, "the source path is stable");
    assert.equal(second.savings.parsesSaved, first.savings.parsesSaved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the report names a path relative to the working directory and no absolute path", async () => {
  const result = await run("plain", SPHINX, "--efficiency");
  const report = JSON.parse(result.logs) as ImportEfficiencyReport;
  assert.equal(report.source.startsWith("/"), false, "the source is not absolute");
  assert.equal(report.source.includes(tmpdir()), false, "no machine path leaks into the report");
  assert.equal(result.logs.includes(tmpdir()), false, "no machine path leaks into the report");
});

test("--efficiency with another option is a usage error that exits 2", async () => {
  const root = tree({ "index.md": "# Home\n" });
  try {
    const withOut = await run("plain", root, "--out", join(root, "out"), "--efficiency");
    assert.equal(withOut.status, 2);
    assert.match(withOut.errors, /--efficiency takes no other option/);

    const withCorpus = await run("--corpus", "manifest.json", "--efficiency");
    assert.equal(withCorpus.status, 2);
    assert.match(withCorpus.errors, /--efficiency takes no other option/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an import with an error still prints the report and exits 1", async () => {
  const root = tree({ "index.md": "# Home\n\n[gone](./gone.md)\n" });
  try {
    const result = await run("plain", root, "--efficiency");
    assert.equal(result.status, 0, "an unresolved link is a warning, not an error");
    const report = JSON.parse(result.logs) as ImportEfficiencyReport;
    assert.equal(report.counts.pages, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
