/**
 * The Existing Importer Efficiency contract (`0213-import-efficiency`, #2232–#2235): version 1 of
 * `schema/import-efficiency.schema.json`, its reader, and the checked-in valid and invalid reports.
 *
 * The fixtures are the contract in examples: a clean report measures one import's pages, parses, splits, reads, and
 * temporary files beside what one parse per page and the byte cache saved; an unknown key is refused at its own path
 * instead of guessed; the invalid document pins every shape this version refuses — the version, the strings, and the
 * counts. The valid fixture is also validated against the published JSON schema, so the schema the package ships and the
 * reader agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { IMPORT_EFFICIENCY_VERSION } from "../src/contracts/version.ts";
import type { ImportEfficiencyReport } from "../src/contracts/import-efficiency.ts";
import { importEfficiencyJson, importEfficiencyReport, importEfficiencyText } from "../src/import/efficiency.ts";
import type { ImportOverhead } from "../src/import/analyze.ts";
import { readImportEfficiencyReport } from "../src/runtime/import-efficiency.ts";

const DIR = new URL("./fixtures/verified-change/import-efficiency/", import.meta.url);

/** Reads one checked-in report or expectation as JSON, keeping the shape a reader sees. */
function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(new URL(name, DIR), "utf8")) as T;
}

interface Expected {
  readonly version: number;
  readonly ok: string;
  readonly unknownKey: { readonly input: string; readonly codes: readonly string[]; readonly paths: readonly string[] };
  readonly invalid: { readonly input: string; readonly codes: readonly string[]; readonly paths: readonly string[] };
}

const EXPECTED = fixture<Expected>("expected.json");

test("the contract pins version 1", () => {
  assert.equal(IMPORT_EFFICIENCY_VERSION, 1);
  assert.equal(EXPECTED.version, 1);
});

test("the published schema accepts the valid report and refuses both invalid ones", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/import-efficiency.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema) as ValidateFunction;

  assert.equal(validate(fixture("report-ok.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(fixture("report-unknown-key.json")), false, "the schema refuses an unknown key");
  assert.equal(validate(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
});

test("the valid report parses to every count, and the reads add up", () => {
  const parsed = readImportEfficiencyReport(fixture("report-ok.json"));
  assert.deepEqual(parsed.problems, []);
  const report = parsed.report as ImportEfficiencyReport;
  assert.equal(report.version, 1);
  assert.equal(report.importer, "docusaurus");
  assert.equal(report.counts.pages, 12);
  assert.equal(report.counts.frontMatterParses, report.counts.pages, "the stage splits each page's front matter once");
  assert.equal(report.counts.reads, report.counts.diskReads + report.counts.cacheReads);
  assert.equal(report.savings.readsSaved, report.counts.cacheReads, "a saved read is a cached read");
});

test("the reader refuses an unknown key at its own path", () => {
  const parsed = readImportEfficiencyReport(fixture("report-unknown-key.json"));
  assert.equal(parsed.report, undefined);
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.unknownKey.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.unknownKey.paths);
});

test("the reader names every invalid value at its path and keeps no report", () => {
  const parsed = readImportEfficiencyReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined);
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.invalid.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.invalid.paths);
});

test("a report with an internally inconsistent read count is refused", () => {
  const value = fixture<Record<string, any>>("report-ok.json");
  value.counts.cacheReads = 1;
  const parsed = readImportEfficiencyReport(value);
  assert.equal(parsed.report, undefined);
  assert.deepEqual(parsed.problems.map((problem) => [problem.path, problem.code]), [["/counts/reads", "import-efficiency.reads"]]);
});

test("a report that claims more saved reads than it cached is refused", () => {
  const value = fixture<Record<string, any>>("report-ok.json");
  value.savings.readsSaved = value.counts.cacheReads + 1;
  const parsed = readImportEfficiencyReport(value);
  assert.equal(parsed.report, undefined);
  assert.deepEqual(parsed.problems.map((problem) => [problem.path, problem.code]), [["/savings/readsSaved", "import-efficiency.readsSaved"]]);
});

test("the builder writes the counts it was given and the serializer is canonical", () => {
  const overhead: ImportOverhead = {
    pages: 4,
    markdownParses: 4,
    frontMatterParses: 4,
    reads: 9,
    diskReads: 6,
    cacheReads: 3,
    temporaryFiles: 0,
  };
  const report = importEfficiencyReport("sphinx", "docs", overhead);
  assert.equal(report.version, 1);
  assert.deepEqual(report.counts, {
    pages: 4,
    markdownParses: 4,
    frontMatterParses: 4,
    reads: 9,
    diskReads: 6,
    cacheReads: 3,
    temporaryFiles: 0,
  });
  assert.equal(report.savings.parsesSaved, 4, "two parses per page saved against one parse per page");
  assert.equal(report.savings.readsSaved, 3, "each cached read is a read the old pipeline took from disk again");

  const text = importEfficiencyJson(report);
  assert.ok(text.endsWith("\n"), "the serialized report ends with one line feed");
  assert.equal(text, importEfficiencyJson(readImportEfficiencyReport(JSON.parse(text)).report as ImportEfficiencyReport));
  assert.match(importEfficiencyText(report), /^sphinx import of docs: 4 pages, 4 Markdown parses, 4 front-matter splits, 9 source reads \(6 from disk, 3 cached\), 0 temporary files; saved 4 parses and 3 reads\n$/);
});

test("no parse can be lost below zero on a page that is parsed twice for its blocks", () => {
  // An `.mdx` page is parsed once by the stage and again for its block declarations; the saving stays non-negative.
  const report = importEfficiencyReport("mdx", "docs", {
    pages: 1,
    markdownParses: 2,
    frontMatterParses: 1,
    reads: 1,
    diskReads: 1,
    cacheReads: 0,
    temporaryFiles: 0,
  });
  assert.equal(report.savings.parsesSaved, 0);
});
