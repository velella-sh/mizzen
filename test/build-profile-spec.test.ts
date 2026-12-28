/**
 * The Real-Profile Optimization contract, checked against the fixtures the implementation and the installed case read.
 * A clean report names the eight stages in order and the outputs by name; a cache hit ran only config. The invalid
 * fixtures pin one positioned problem for every shape this version refuses, and the corpus reader points each problem
 * at the value's own line. The comparison names every stage, output, and total over its ceiling at that ceiling's line,
 * an output without a ceiling, a ceiling without an output, a different page count, and a cache hit.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { BUILD_PROFILE_VERSION } from "../src/contracts/version.ts";
import type { BuildProfileReport, ProfileCorpus } from "../src/contracts/build-profile.ts";
import {
  buildProfileReport,
  compareProfileReport,
  parseBuildProfileReport,
  readProfileCorpus,
  serializeBuildProfileReport,
} from "../src/pipeline/profile.ts";
import { BUILD_STAGE_ORDER } from "../src/pipeline/stages.ts";
import { testFixture } from "./support/paths.ts";

const DIR = testFixture("verified-change", "build-profile");

interface ExpectedReport {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly codes?: readonly string[];
  readonly paths?: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly stages: readonly string[];
  readonly site: string;
  readonly pages: number;
  readonly budgets: ProfileCorpus["budgets"];
  readonly reports: readonly ExpectedReport[];
  readonly corpus: {
    readonly valid: string;
    readonly invalid: { readonly input: string; readonly codes: readonly string[]; readonly paths: readonly string[]; readonly positions: readonly (readonly [number, number] | null)[] };
  };
};

/** Reads one checked-in fixture, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

/** A deep copy of a fixture object, so a test can bend one value. */
function copy(name: string): Record<string, any> {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as Record<string, any>;
}

test("the fixture set pins the version, the stage order, and the recorded corpus", () => {
  assert.equal(EXPECTED.version, BUILD_PROFILE_VERSION);
  assert.deepEqual(EXPECTED.stages, [...BUILD_STAGE_ORDER]);
  assert.deepEqual(EXPECTED.reports.map((entry) => entry.id), ["clean", "cached", "invalid"]);
  assert.equal(EXPECTED.site, "fixtures/docs-site");
  assert.deepEqual(Object.keys(EXPECTED.budgets.stages).sort(), [...BUILD_STAGE_ORDER].sort());
});

test("the published schemas accept the valid fixtures and refuse the invalid ones", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const reportSchema = JSON.parse(readFileSync(new URL("../schema/build-profile.schema.json", import.meta.url), "utf8")) as object;
  const corpusSchema = JSON.parse(readFileSync(new URL("../schema/profile-corpus.schema.json", import.meta.url), "utf8")) as object;
  const validateReport = new Ajv2020({ strict: true, allErrors: true }).compile(reportSchema);
  const validateCorpus = new Ajv2020({ strict: true, allErrors: true }).compile(corpusSchema);

  for (const entry of EXPECTED.reports.filter((candidate) => candidate.report)) {
    assert.equal(validateReport(fixture(entry.input)), true, `${entry.input}: ${JSON.stringify(validateReport.errors)}`);
  }
  assert.equal(validateReport(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
  assert.equal(validateCorpus(fixture(EXPECTED.corpus.valid)), true, JSON.stringify(validateCorpus.errors));
  assert.equal(validateCorpus(fixture(EXPECTED.corpus.invalid.input)), false, "the schema refuses the invalid corpus");
});

test("each valid report parses to exactly the document it records", () => {
  for (const entry of EXPECTED.reports.filter((candidate) => candidate.report)) {
    const input = fixture(entry.input);
    const parsed = parseBuildProfileReport(input);
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as BuildProfileReport;
    assert.deepEqual(report.stages.map((stage) => stage.id), [...BUILD_STAGE_ORDER], `${entry.input}: every stage, in order`);
    assert.deepEqual(report.outputs.map((output) => output.name), [...report.outputs.map((output) => output.name)].sort(), `${entry.input}: outputs ascend by name`);
    assert.ok(report.bottlenecks.length <= 3, `${entry.input}: at most three bottlenecks`);
    const sizes = report.bottlenecks.map((bottleneck) => bottleneck.ms);
    assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a), `${entry.input}: bottlenecks descend`);
    // The writer's document is the fixture's document, and writing it twice gives the same bytes.
    const text = serializeBuildProfileReport(report);
    assert.deepEqual(JSON.parse(text), input, `${entry.input}: the writer preserves the document`);
    assert.equal(serializeBuildProfileReport(parseBuildProfileReport(JSON.parse(text)).report!), text, `${entry.input}: writing is stable`);
  }
});

test("the invalid report gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseBuildProfileReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.reports.find((candidate) => candidate.id === "invalid")!;
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the optional workers object is additive, validates in the schema, and refuses malformed timings", () => {
  const base = copy("report-clean.json");
  base.workers = { count: 2, spawnMs: 1, transferMs: 2, initMs: 3, renderWaitMs: 4 };
  const parsed = parseBuildProfileReport(base);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.report?.workers, base.workers);
  assert.equal(serializeBuildProfileReport(parsed.report!), `${JSON.stringify(base, null, 2)}\n`, "the writer preserves workers");
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/build-profile.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  assert.equal(validate(base), true, JSON.stringify(validate.errors));

  const badCount = copy("report-clean.json");
  badCount.workers = { ...base.workers, count: 0 };
  assert.ok(parseBuildProfileReport(badCount).problems.some((problem) => problem.code === "build-profile.workers" && problem.path === "/workers/count"));
  const badTime = copy("report-clean.json");
  badTime.workers = { ...base.workers, renderWaitMs: -1 };
  assert.ok(parseBuildProfileReport(badTime).problems.some((problem) => problem.code === "build-profile.workers" && problem.path === "/workers/renderWaitMs"));
  const unknown = copy("report-clean.json");
  unknown.workers = { ...base.workers, extra: 1 };
  assert.ok(parseBuildProfileReport(unknown).problems.some((problem) => problem.code === "build-profile.unknown-key" && problem.path === "/workers/extra"));
  assert.equal(validate(unknown), false, "the schema refuses an unknown workers field");
});

test("the reader refuses a duplicate stage, a missing stage, and a bad bottleneck", () => {
  const duplicate = copy("report-clean.json");
  duplicate["stages"][2]["id"] = "config";
  assert.ok(parseBuildProfileReport(duplicate).problems.some((problem) => problem.code === "build-profile.stage" && problem.path === "/stages"));

  const missing = copy("report-clean.json");
  missing["stages"].pop();
  assert.ok(parseBuildProfileReport(missing).problems.some((problem) => problem.code === "build-profile.stage" && problem.path === "/stages"));

  const kind = copy("report-clean.json");
  kind["bottlenecks"][0]["kind"] = "phase";
  assert.ok(parseBuildProfileReport(kind).problems.some((problem) => problem.code === "build-profile.bottleneck" && problem.path === "/bottlenecks/0/kind"));

  const share = copy("report-clean.json");
  share["bottlenecks"][0]["share"] = 2;
  assert.ok(parseBuildProfileReport(share).problems.some((problem) => problem.code === "build-profile.bottleneck" && problem.path === "/bottlenecks/0/share"));

  const zero = copy("report-clean.json");
  zero["bottlenecks"] = [];
  assert.deepEqual(parseBuildProfileReport(zero).problems, [], "a build that measured no time names no bottleneck");

  const four = copy("report-clean.json");
  four["bottlenecks"] = [...four["bottlenecks"], { kind: "stage", id: "outputs", ms: 1, share: 0.001 }];
  assert.ok(parseBuildProfileReport(four).problems.some((problem) => problem.code === "build-profile.bottleneck" && problem.path === "/bottlenecks"));

  const duplicateOutput = copy("report-clean.json");
  duplicateOutput["outputs"] = [{ name: "api", ms: 1 }, { name: "api", ms: 2 }];
  assert.ok(parseBuildProfileReport(duplicateOutput).problems.some((problem) => problem.code === "build-profile.unsorted" && problem.path === "/outputs"));

  assert.deepEqual(parseBuildProfileReport(null).problems.map((problem) => problem.code), ["build-profile.type"]);
  assert.equal(parseBuildProfileReport([]).problems[0]!.path, "");
});

test("the committed profile corpora include write, file, and byte ceilings, and the large site records 10k+ pages", () => {
  for (const name of ["docs-site", "rtl-site", "large-site"]) {
    const file = new URL(`../profile/${name}.json`, import.meta.url);
    const read = readProfileCorpus(readFileSync(file, "utf8"), file.pathname);
    assert.deepEqual(read.problems, [], `${name} parses`);
    const corpus = read.corpus as ProfileCorpus;
    assert.notEqual(corpus.budgets.writeMs, undefined, `${name} budgets writeMs`);
    assert.notEqual(corpus.budgets.files, undefined, `${name} budgets files`);
    assert.notEqual(corpus.budgets.bytes, undefined, `${name} budgets bytes`);
    assert.notEqual(corpus.budgets.outputFiles, undefined, `${name} budgets per-output files`);
    assert.notEqual(corpus.budgets.outputBytes, undefined, `${name} budgets per-output bytes`);
    if (name === "large-site") {
      assert.ok(corpus.pages >= 10_000, "the large-site corpus records 10,000+ pages");
      assert.match(corpus.site, /10000/);
      assert.ok(Object.keys(corpus.budgets.outputs).includes("search"));
    }
  }
});

test("the additive corpus budgets refuse malformed values and empty output names", () => {
  const base = copy("corpus-valid.json");
  const bad = {
    ...base,
    budgets: {
      ...base["budgets"],
      writeMs: -1,
      files: 1.5,
      bytes: "many",
      outputFiles: [],
      outputBytes: { related: -1, "": 2 },
    },
  };
  const read = readProfileCorpus(`${JSON.stringify(bad, null, 2)}\n`, "bad.json");
  assert.equal(read.corpus, undefined);
  const paths = read.problems.map((problem) => problem.path);
  for (const path of ["/budgets/writeMs", "/budgets/files", "/budgets/bytes", "/budgets/outputFiles", "/budgets/outputBytes/related"]) {
    assert.ok(paths.includes(path), `the finding names ${path}`);
  }
  assert.ok(read.problems.every((problem) => problem.code === "profile-corpus.budget"));
});

test("the valid corpus reads to the recorded site, page count, and every ceiling", () => {
  const file = join(DIR, EXPECTED.corpus.valid);
  const read = readProfileCorpus(readFileSync(file, "utf8"), file);
  assert.deepEqual(read.problems, []);
  const corpus = read.corpus as ProfileCorpus;
  assert.equal(corpus.site, EXPECTED.site);
  assert.equal(corpus.pages, EXPECTED.pages);
  assert.deepEqual(corpus.budgets, EXPECTED.budgets);
  assert.equal(read.posOf("/pages")?.line, 5, "a problem points at the value's own line");
});

test("the invalid corpus is refused with the exact code, path, and position of each value", () => {
  const file = join(DIR, EXPECTED.corpus.invalid.input);
  const read = readProfileCorpus(readFileSync(file, "utf8"), file);
  assert.equal(read.corpus, undefined, "a shape problem stops the corpus");
  assert.deepEqual(read.problems.map((problem) => problem.code), EXPECTED.corpus.invalid.codes);
  assert.deepEqual(read.problems.map((problem) => problem.path), EXPECTED.corpus.invalid.paths);
  const positions = read.problems.map((problem) => (problem.pos === undefined ? null : [problem.pos.line, problem.pos.column]));
  assert.deepEqual(positions, EXPECTED.corpus.invalid.positions);

  // A JSON file that is not well formed is refused where it stopped, and so is a repeated key.
  const broken = readProfileCorpus("{\n  \"version\": 1,\n  \"version\": 1\n}", "corpus.json");
  assert.deepEqual(broken.problems.map((problem) => problem.code), ["profile-corpus.json"]);
  assert.equal(broken.problems[0]!.pos?.line, 3);
});

/** A report that fits the valid corpus exactly: every stage and output within its ceiling, and 598 pages. */
function within(): BuildProfileReport {
  const corpus = EXPECTED;
  return {
    version: 1,
    cached: false,
    totalMs: 900,
    writeMs: 40,
    stages: BUILD_STAGE_ORDER.map((id) => ({ id, ms: Math.min(10, corpus.budgets.stages[id]) })),
    substages: [
      { id: "model-build", ms: 4 },
      { id: "drift", ms: 1 },
      { id: "trust", ms: 1 },
      { id: "tools", ms: 1 },
      { id: "render-settings", ms: 1 },
      { id: "social", ms: 1 },
      { id: "other", ms: 1 },
    ],
    outputs: [
      { name: "drift-report", ms: 100, files: 10, bytes: 1_000_000 },
      { name: "related", ms: 50, files: 5, bytes: 500_000 },
    ],
    bottlenecks: [],
    files: 100,
    bytes: 2_000_000,
    largestOutputs: [
      { name: "drift-report", files: 10, bytes: 1_000_000 },
      { name: "related", files: 5, bytes: 500_000 },
    ],
    counts: { pages: corpus.pages, renderedPages: corpus.pages, cachedPages: 0 },
  };
}

/** The valid corpus with positions, for the comparison's own line references. */
function corpusRead() {
  const file = join(DIR, EXPECTED.corpus.valid);
  const read = readProfileCorpus(readFileSync(file, "utf8"), file);
  assert.ok(read.corpus);
  return read;
}

test("a build within every ceiling compares clean", () => {
  const { corpus, posOf } = corpusRead();
  assert.deepEqual(compareProfileReport(within(), corpus!, posOf), []);
});

test("a stage, an output, or the total over its ceiling is a regression at the ceiling's own line", () => {
  const { corpus, posOf } = corpusRead();
  const stage = within();
  const slow = { ...stage, stages: stage.stages.map((entry) => (entry.id === "render" ? { ...entry, ms: 99_999 } : entry)) };
  const stageProblems = compareProfileReport(slow, corpus!, posOf);
  assert.deepEqual(stageProblems.map((problem) => problem.code), ["profile.regressed"]);
  assert.equal(stageProblems[0]!.path, "/budgets/stages/render");
  assert.equal(stageProblems[0]!.pos?.line, 15, "the finding points at the render ceiling");

  const output = within();
  const slowOutput = { ...output, outputs: [{ name: "related", ms: 99_999 }] };
  const outputProblems = compareProfileReport(slowOutput, corpus!, posOf);
  assert.ok(outputProblems.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/outputs/related"));

  const total = { ...within(), totalMs: 99_999 };
  const totalProblems = compareProfileReport(total, corpus!, posOf);
  assert.ok(totalProblems.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/totalMs"));
});

test("write time, total bytes, and per-output sizes are gated when the corpus records them", () => {
  const { corpus, posOf } = corpusRead();
  const slowWrite = compareProfileReport({ ...within(), writeMs: 600 }, corpus!, posOf);
  assert.ok(slowWrite.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/writeMs"));
  const big = compareProfileReport({ ...within(), files: 201, bytes: 4_000_001 }, corpus!, posOf);
  assert.ok(big.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/files"));
  assert.ok(big.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/bytes"));
  const hugeOutput = within().outputs.map((output) => (output.name === "related" ? { ...output, files: 11, bytes: 1_000_001 } : output));
  const outputProblems = compareProfileReport({ ...within(), outputs: hugeOutput }, corpus!, posOf);
  assert.ok(outputProblems.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/outputFiles/related"));
  assert.ok(outputProblems.some((problem) => problem.code === "profile.regressed" && problem.path === "/budgets/outputBytes/related"));
  const extra = compareProfileReport({ ...within(), outputs: [] }, corpus!, posOf);
  assert.ok(extra.some((problem) => problem.code === "profile-corpus.missing-output" && problem.path === "/budgets/outputFiles/drift-report"));
});

test("an unrecorded output is left alone, while a ceiling without an output and a different page count are found", () => {
  const { corpus, posOf } = corpusRead();
  const extra = within();
  // A corpus records the costs it cares about; an output it does not name is not a failure.
  assert.deepEqual(compareProfileReport({ ...extra, outputs: [...extra.outputs, { name: "search", ms: 1 }] }, corpus!, posOf), []);

  const missing = compareProfileReport({ ...extra, outputs: [{ name: "related", ms: 1 }] }, corpus!, posOf);
  assert.ok(missing.some((problem) => problem.code === "profile-corpus.missing-output" && problem.path === "/budgets/outputs/drift-report"));

  const pages = compareProfileReport({ ...extra, counts: { pages: 1, renderedPages: 1, cachedPages: 0 } }, corpus!, posOf);
  assert.ok(pages.some((problem) => problem.code === "profile.pages" && problem.path === "/pages"));
  assert.equal(pages.find((problem) => problem.code === "profile.pages")?.pos?.line, 5);
});

test("a cache hit measured no stage, so it is refused instead of reporting every output missing", () => {
  const { corpus } = corpusRead();
  const cached = { ...within(), cached: true, outputs: [], counts: { pages: 0, renderedPages: 0, cachedPages: 0 } };
  const problems = compareProfileReport(cached, corpus!);
  assert.deepEqual(problems.map((problem) => problem.code), ["profile.cached"]);
});

test("the builder names the three largest costs and leaves a zero-cost entry out", () => {
  const report = buildProfileReport({
    cached: false,
    totalMs: 100,
    writeMs: 5,
    stageMs: {
      config: 1,
      discover: 1,
      "front-matter": 1,
      markdown: 20,
      html: 1,
      model: 1,
      render: 60,
      outputs: 10,
    },
    substageMs: { "model-build": 1, drift: 0, trust: 0, tools: 0, "render-settings": 0, social: 0, other: 0 },
    outputMs: [
      { name: "search", ms: 7, files: 2, bytes: 100 },
      { name: "related", ms: 0, files: 1, bytes: 50 },
    ],
    pages: 3,
    renderedPages: 3,
    cachedPages: 0,
    files: 4,
    bytes: 200,
  });
  assert.deepEqual(report.bottlenecks.map((entry) => entry.id), ["render", "markdown", "outputs"]);
  assert.deepEqual(report.outputs.map((output) => output.name), ["related", "search"], "outputs ascend by name");
  assert.equal(report.outputs[0]!.files, 1);
  assert.equal(report.outputs[0]!.bytes, 50);
  assert.deepEqual(report.largestOutputs?.map((entry) => entry.name), ["search", "related"]);
  assert.equal(report.files, 4);
  assert.equal(report.bytes, 200);
  assert.deepEqual(report.substages?.map((entry) => entry.id), ["model-build", "drift", "trust", "tools", "render-settings", "social", "other"]);
  assert.equal(report.bottlenecks[0]!.share, 0.6);
  assert.equal(report.counts.pages, 3);
});

test("the report reader accepts older version 1 reports without the additive fields and refuses malformed new ones", () => {
  const old = copy("report-clean.json");
  delete old["substages"];
  delete old["files"];
  delete old["bytes"];
  delete old["largestOutputs"];
  for (const output of old["outputs"]) {
    delete output["files"];
    delete output["bytes"];
  }
  assert.deepEqual(parseBuildProfileReport(old).problems, [], "an older report still parses");

  const badSubstage = copy("report-clean.json");
  badSubstage["substages"][0]["id"] = "nope";
  assert.ok(parseBuildProfileReport(badSubstage).problems.some((problem) => problem.code === "build-profile.substage"));
  const badOutput = copy("report-clean.json");
  badOutput["outputs"][0]["files"] = -1;
  assert.ok(parseBuildProfileReport(badOutput).problems.some((problem) => problem.code === "build-profile.output" && problem.path === "/outputs/0/files"));
  const badLargest = copy("report-clean.json");
  badLargest["largestOutputs"][0]["bytes"] = 1.5;
  assert.ok(parseBuildProfileReport(badLargest).problems.some((problem) => problem.code === "build-profile.output" && problem.path === "/largestOutputs/0/bytes"));
  const unsortedLargest = copy("report-clean.json");
  unsortedLargest["largestOutputs"] = [
    { name: "small", files: 1, bytes: 1 },
    { name: "big", files: 1, bytes: 100 },
  ];
  assert.ok(parseBuildProfileReport(unsortedLargest).problems.some((problem) => problem.code === "build-profile.unsorted" && problem.path === "/largestOutputs"));
  const duplicateLargest = copy("report-clean.json");
  duplicateLargest["largestOutputs"] = [
    { name: "same", files: 1, bytes: 100 },
    { name: "same", files: 1, bytes: 50 },
  ];
  assert.ok(parseBuildProfileReport(duplicateLargest).problems.some((problem) => problem.code === "build-profile.unsorted" && problem.path === "/largestOutputs"));
  const tooMany = copy("report-clean.json");
  tooMany["largestOutputs"] = [...tooMany["largestOutputs"], { name: "a", files: 1, bytes: 1 }, { name: "b", files: 1, bytes: 1 }];
  assert.ok(parseBuildProfileReport(tooMany).problems.some((problem) => problem.code === "build-profile.output" && problem.path === "/largestOutputs"));
  const shortSubstages = copy("report-clean.json");
  shortSubstages["substages"].pop();
  assert.ok(parseBuildProfileReport(shortSubstages).problems.some((problem) => problem.code === "build-profile.substage" && problem.path === "/substages"));
});
