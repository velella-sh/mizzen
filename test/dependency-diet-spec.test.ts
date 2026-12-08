/**
 * The Dependency and Package Footprint contract (#2151), checked against the fixtures the implementation and the installed
 * case read. A clean footprint names an empty audit and the package's real published groups; a footprint that carries the
 * DOMPurify advisory reads without a problem and is then refused by the committed budget, so the epic's own vulnerability
 * is a fixture rather than a story. The invalid footprint pins one positioned problem for every shape version 1 refuses,
 * and the valid ones are also validated against the published JSON schema, so a schema the package ships and a reader it
 * checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { DEPENDENCY_FOOTPRINT_VERSION } from "../src/contracts/version.ts";
import type { DependencyFootprintBudget, DependencyFootprintReport } from "../src/contracts/footprint.ts";
import {
  FOOTPRINT_BUCKETS,
  FOOTPRINT_SEVERITIES,
  checkDependencyFootprint,
  readDependencyFootprint,
  readDependencyFootprintBudget,
} from "../src/runtime/footprint.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/dependency-diet/", import.meta.url));
const BUDGET = fileURLToPath(new URL("../footprint/budget.json", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly counts: Record<string, number> | null;
  readonly advisories: readonly string[];
  readonly files: number | null;
  readonly bytes: number | null;
  readonly unpackedBytes: number | null;
  readonly codes: readonly string[];
  readonly paths: readonly string[];
  readonly findings: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly groups: readonly string[];
  readonly cases: readonly ExpectedCase[];
  readonly check: Record<string, readonly { readonly code: string; readonly path: string }[]>;
  readonly budgetInvalid: { readonly codes: readonly string[]; readonly paths: readonly string[] };
  readonly overBudget: readonly { readonly code: string; readonly path: string }[];
};

/** Reads one checked-in JSON fixture, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

/** The committed budget, read through the same reader the gate uses. */
function committedBudget(): DependencyFootprintBudget {
  const result = readDependencyFootprintBudget(JSON.parse(readFileSync(BUDGET, "utf8")));
  assert.deepEqual(result.problems, [], `the committed budget reads: ${JSON.stringify(result.problems)}`);
  assert.ok(result.budget);
  return result.budget;
}

test("the fixture set pins the version, the severities, and the published groups this release writes", () => {
  assert.equal(DEPENDENCY_FOOTPRINT_VERSION, 1);
  assert.equal(EXPECTED.version, DEPENDENCY_FOOTPRINT_VERSION);
  assert.deepEqual(FOOTPRINT_SEVERITIES, ["info", "low", "moderate", "high", "critical"]);
  assert.deepEqual(FOOTPRINT_BUCKETS, ["info", "low", "moderate", "high", "critical", "total"]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["clean", "advisory", "invalid"]);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/footprint.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("footprint-invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the footprint it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = readDependencyFootprint(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as DependencyFootprintReport;
    assert.equal(report.version, DEPENDENCY_FOOTPRINT_VERSION);
    assert.deepEqual(report.audit.counts, entry.counts, `${entry.input}: audit counts`);
    assert.deepEqual(
      report.audit.advisories.map((advisory) => `${advisory.name}@${advisory.severity} ${advisory.range} via ${advisory.via.join(">")}`),
      entry.advisories,
      `${entry.input}: advisories`,
    );
    assert.equal(report.pack.files, entry.files, `${entry.input}: files`);
    assert.equal(report.pack.bytes, entry.bytes, `${entry.input}: bytes`);
    assert.equal(report.pack.unpackedBytes, entry.unpackedBytes, `${entry.input}: unpackedBytes`);
    assert.deepEqual(report.pack.groups.map((group) => group.path), [...EXPECTED.groups], `${entry.input}: the published groups`);
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = readDependencyFootprint(fixture("footprint-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the committed budget reads, and the clean footprint is within it", () => {
  const budget = committedBudget();
  const report = readDependencyFootprint(fixture("footprint-clean.json")).report as DependencyFootprintReport;
  assert.deepEqual(checkDependencyFootprint(report, budget).findings, []);
});

test("a footprint that carries the DOMPurify advisory is refused by the committed budget", () => {
  const budget = committedBudget();
  const report = readDependencyFootprint(fixture("footprint-with-advisory.json")).report as DependencyFootprintReport;
  const findings = checkDependencyFootprint(report, budget).findings;
  assert.deepEqual(
    findings.map(({ code, path }) => ({ code, path })),
    EXPECTED.check["advisory"],
  );
  assert.equal(findings[0]!.severity, "error");
  assert.match(findings[0]!.message, /high advisories/);
});

test("a budget over its limits refuses the tarball's size, files, groups, and a missing entry", () => {
  const budget: DependencyFootprintBudget = {
    audit: { max: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
    pack: {
      maxFiles: 10,
      maxBytes: 100,
      maxUnpackedBytes: 200,
      required: ["bin", "schema"],
      allowed: ["bin", "dist"],
      groupMaxFiles: { dist: 1 },
    },
  };
  const report: DependencyFootprintReport = {
    version: 1,
    audit: { counts: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 }, advisories: [] },
    pack: {
      files: 20,
      bytes: 1000,
      unpackedBytes: 2000,
      groups: [
        { path: "bin", files: 1, bytes: 1 },
        { path: "dist", files: 2, bytes: 2 },
        { path: "leak", files: 3, bytes: 3 },
      ],
    },
  };
  assert.deepEqual(
    checkDependencyFootprint(report, budget).findings.map(({ code, path }) => ({ code, path })),
    EXPECTED.overBudget,
  );
});

test("an invalid budget gives one positioned problem for every shape this version refuses", () => {
  const parsed = readDependencyFootprintBudget(fixture("budget-invalid.json"));
  assert.equal(parsed.budget, undefined);
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.budgetInvalid.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.budgetInvalid.paths);
});

test("a document that is not an object is one problem on the document", () => {
  assert.deepEqual(readDependencyFootprint(null).problems.map((problem) => problem.code), ["footprint.type"]);
  assert.deepEqual(readDependencyFootprintBudget([]).problems.map((problem) => problem.code), ["footprint.type"]);
});

test("a malformed field is refused at the path it sits in", () => {
  const codes = (value: unknown) => readDependencyFootprint(value).problems.map((problem) => problem.code);
  assert.ok(codes({ version: 1, audit: "nope", pack: "nope" }).includes("footprint.audit"));
  assert.ok(codes({ version: 1, audit: "nope", pack: "nope" }).includes("footprint.pack"));
  assert.ok(codes({ version: 1, audit: { counts: "nope", advisories: "nope" }, pack: { files: 0, bytes: 0, unpackedBytes: 0, groups: "nope" } }).includes("footprint.audit"));
  assert.ok(codes({ version: 1, audit: { counts: {}, advisories: ["nope"] }, pack: { files: 0, bytes: 0, unpackedBytes: 0, groups: [] } }).includes("footprint.advisory"));
  assert.ok(codes({ version: 1, audit: { counts: {}, advisories: [] }, pack: { files: 0, bytes: 0, unpackedBytes: 0, groups: ["nope"] } }).includes("footprint.group"));

  const budgetCodes = (value: unknown) => readDependencyFootprintBudget(value).problems.map((problem) => problem.code);
  assert.ok(budgetCodes({ audit: "nope", pack: "nope" }).includes("footprint.audit-budget"));
  assert.ok(budgetCodes({ audit: { max: "nope" }, pack: "nope" }).includes("footprint.pack-budget"));
  assert.ok(
    budgetCodes({
      audit: { max: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
      pack: { maxFiles: 0, maxBytes: 0, maxUnpackedBytes: 0, required: ["dist"], allowed: ["dist"], groupMaxFiles: [] },
    }).includes("footprint.budget"),
  );
});
