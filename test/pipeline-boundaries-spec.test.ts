/**
 * The Explicit Build Stage Boundaries contract, checked against the fixtures the implementation and the installed case
 * read. A complete build names all eight stages, each with its own inputs and outputs and no codes when it is clean; a
 * whole-build cache hit ran only the config stage, so every later stage is `skipped`; the invalid fixture pins one
 * positioned problem for every shape this version refuses. The valid fixtures are also validated against the published
 * JSON schema, so a schema the package ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { BUILD_STAGE_VERSION } from "../src/contracts/version.ts";
import type { BuildStageReport } from "../src/contracts/build-stage.ts";
import { BUILD_STAGE_ORDER, parseBuildStageReport, stageOfCode } from "../src/pipeline/stages.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/pipeline-boundaries/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly statuses?: readonly string[];
  readonly skipped?: readonly string[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly stages: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version and the stage order this release writes", () => {
  assert.equal(EXPECTED.version, BUILD_STAGE_VERSION);
  assert.deepEqual(EXPECTED.stages, [...BUILD_STAGE_ORDER]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["complete", "cached", "invalid"]);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/build-stages.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("stages-invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = parseBuildStageReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as BuildStageReport;
    assert.deepEqual(report.stages.map((stage) => stage.id), [...BUILD_STAGE_ORDER], `${entry.input}: every stage, in order`);
    assert.deepEqual(report.stages.map((stage) => stage.status), entry.statuses, `${entry.input}: statuses`);
    assert.deepEqual(
      report.stages.filter((stage) => stage.status === "skipped").map((stage) => stage.id),
      entry.skipped,
      `${entry.input}: skipped stages`,
    );
    // A skipped stage ran nothing, so it declares no port and no code.
    for (const stage of report.stages.filter((candidate) => candidate.status === "skipped")) {
      assert.deepEqual(stage.inputs, [], `${stage.id} declares no input when skipped`);
      assert.deepEqual(stage.outputs, [], `${stage.id} declares no output when skipped`);
      assert.deepEqual(stage.codes, [], `${stage.id} declares no code when skipped`);
    }
    // Ports are sorted by id, and every path is relative (never an absolute path).
    for (const stage of report.stages) {
      for (const side of [stage.inputs, stage.outputs]) {
        assert.deepEqual(side.map((port) => port.id), [...side.map((port) => port.id)].sort(), `${stage.id}: ports are sorted`);
        for (const port of side) assert.notEqual(port.path.startsWith("/"), true, `${stage.id}/${port.id} path is relative`);
      }
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseBuildStageReport(fixture("stages-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid report to bend one field at a time. */
function validReport(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DIR, "stages-cached.json"), "utf8")) as Record<string, unknown>;
}

test("the reader refuses an unknown stage, a duplicate stage, and a missing stage", () => {
  const unknown = validReport();
  (unknown["stages"] as { id: string }[])[1]!.id = "settings";
  assert.ok(parseBuildStageReport(unknown).problems.some((problem) => problem.code === "build-stage.stage" && problem.path === "/stages/1/id"));

  const duplicate = validReport();
  (duplicate["stages"] as { id: string }[])[1]!.id = "config";
  assert.ok(parseBuildStageReport(duplicate).problems.some((problem) => problem.code === "build-stage.duplicate-stage"));

  const missing = validReport();
  (missing["stages"] as unknown[]).pop();
  assert.ok(parseBuildStageReport(missing).problems.some((problem) => problem.code === "build-stage.missing-stage"));

  // A value that is not an object at all is one problem on the document.
  assert.deepEqual(parseBuildStageReport(null).problems.map((problem) => problem.code), ["build-stage.type"]);
  assert.equal(parseBuildStageReport([]).problems[0]!.path, "");

  // A `stages` field that is not a list is one problem at `/stages`.
  const notAList = { version: 1, stages: "nope" };
  const problems = parseBuildStageReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["build-stage.type"]);
  assert.equal(problems[0]!.path, "/stages");
});

test("a code is attributed to the stage that owns its prefix, else to the model", () => {
  assert.equal(stageOfCode("config.invalid"), "config");
  assert.equal(stageOfCode("discover.skipped"), "discover");
  assert.equal(stageOfCode("frontmatter.empty"), "front-matter");
  assert.equal(stageOfCode("markdown.bad"), "markdown");
  assert.equal(stageOfCode("mdx.unsupported"), "markdown");
  assert.equal(stageOfCode("render.unknown-layout"), "render");
  assert.equal(stageOfCode("theme.contract"), "render");
  assert.equal(stageOfCode("output.bad-path"), "outputs");
  // A finding whose prefix no stage owns belongs to the model, the stage that assembles the site.
  assert.equal(stageOfCode("page.duplicate-url"), "model");
  assert.equal(stageOfCode("link.broken"), "model");
});
