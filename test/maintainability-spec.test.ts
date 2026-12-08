/**
 * The Maintainability Gates contract (#2188), checked against the fixtures the implementation and the installed case read.
 * A clean report names four passing gates and no finding; a report with findings keeps each gate's status consistent with
 * its findings and gathers them in canonical order, so a consumer never reads a failed gate as passing. The invalid report
 * and budget pin one positioned problem for every shape version 1 refuses, the valid ones are validated against the
 * published JSON schema, and the committed budget is read and shown to hold this tree, so a schema the package ships and a
 * reader it checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { MAINTAINABILITY_GATES_VERSION } from "../src/contracts/version.ts";
import type { MaintainabilityBudget, MaintainabilityReport } from "../src/contracts/gates.ts";
import {
  MAINTAINABILITY_GATE_ORDER,
  orderFindings,
  readMaintainabilityBudget,
  readMaintainabilityReport,
  reportFailed,
  reportOf,
  gateFrom,
} from "../src/runtime/gates.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/maintainability/", import.meta.url));
const BUDGET = fileURLToPath(new URL("../maintenance/budget.json", import.meta.url));
const SCHEMA = fileURLToPath(new URL("../schema/maintainability.schema.json", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly statuses: readonly string[];
  readonly findings: readonly string[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly gates: readonly string[];
  readonly cases: readonly ExpectedCase[];
  readonly budgetInvalid: { readonly codes: readonly string[]; readonly paths: readonly string[] };
};

/** Reads one checked-in JSON fixture, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

/** The committed budget, read through the same reader the gate uses. */
function committedBudget(): MaintainabilityBudget {
  const result = readMaintainabilityBudget(JSON.parse(readFileSync(BUDGET, "utf8")));
  assert.deepEqual(result.problems, [], `the committed budget reads: ${JSON.stringify(result.problems)}`);
  assert.ok(result.budget);
  return result.budget;
}

test("the fixture set pins the version and the four gates this release writes", () => {
  assert.equal(MAINTAINABILITY_GATES_VERSION, 1);
  assert.equal(EXPECTED.version, MAINTAINABILITY_GATES_VERSION);
  assert.deepEqual(MAINTAINABILITY_GATE_ORDER, ["boundary", "complexity", "coverage", "dependencies"]);
  assert.deepEqual(EXPECTED.gates, MAINTAINABILITY_GATE_ORDER);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["clean", "findings", "invalid"]);
});

test("the published schema accepts both valid reports and budgets and refuses the invalid ones", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(SCHEMA, "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    assert.equal(validate(fixture(entry.input)), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
  assert.equal(validate(fixture("budget.json")), true, `the budget fixture: ${JSON.stringify(validate.errors)}`);
  assert.equal(validate(JSON.parse(readFileSync(BUDGET, "utf8"))), true, "the schema accepts the committed budget");
  assert.equal(validate(fixture("budget-invalid.json")), false, "the schema refuses the invalid budget");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = readMaintainabilityReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as MaintainabilityReport;
    assert.equal(report.version, MAINTAINABILITY_GATES_VERSION);
    assert.deepEqual(report.gates.map((gate) => gate.id), [...MAINTAINABILITY_GATE_ORDER]);
    assert.deepEqual(report.gates.map((gate) => gate.status), entry.statuses, `${entry.input}: gate statuses`);
    assert.deepEqual(
      report.findings.map((finding) => `${finding.gate}/${finding.code}@${finding.path}${finding.line === undefined ? "" : `:${finding.line}`}`),
      entry.findings,
      `${entry.input}: gathered findings`,
    );
    // The gathered list is the gates' own findings in canonical order, and every failed gate holds a finding.
    assert.deepEqual(report.findings, orderFindings(report.gates.flatMap((gate) => gate.findings)), `${entry.input}: gathered order`);
    for (const gate of report.gates) assert.equal(gate.status === "failed", gate.findings.length > 0, `${entry.input}: ${gate.id} status agrees with its findings`);
  }
});

test("the invalid report gives one positioned problem for every shape this version refuses", () => {
  const parsed = readMaintainabilityReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the committed budget reads, and it is this release's own shape", () => {
  const budget = committedBudget();
  assert.equal(budget.version, MAINTAINABILITY_GATES_VERSION);
  for (const layer of budget.boundary.entryLayers) assert.match(layer, /^src\/[a-z-]+$/, `${layer} is a package-relative entry layer`);
  for (const cycle of budget.boundary.allowedCycles) {
    const sorted = [...cycle].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    assert.deepEqual([...cycle], sorted, `${cycle.join(", ")} is sorted`);
  }
  assert.ok(budget.boundary.entryLayers.includes("src/cli"), "src/cli is an entry layer");
  assert.ok(budget.coverage.minLines >= 95, "the coverage floor is at least the release's 95%");
});

test("the invalid budget gives one positioned problem for every shape this version refuses", () => {
  const parsed = readMaintainabilityBudget(fixture("budget-invalid.json"));
  assert.equal(parsed.budget, undefined);
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.budgetInvalid.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.budgetInvalid.paths);
});

test("a document that is not an object is one problem on the document", () => {
  assert.deepEqual(readMaintainabilityReport(null).problems.map((problem) => problem.code), ["maintenance.type"]);
  assert.deepEqual(readMaintainabilityBudget([]).problems.map((problem) => problem.code), ["maintenance.type"]);
});

test("a malformed field is refused at the path it sits in", () => {
  const codes = (value: unknown) => readMaintainabilityReport(value).problems.map((problem) => problem.code);
  assert.ok(codes({ version: 1, gates: "nope", findings: "nope" }).includes("maintenance.report"));
  assert.ok(codes({ version: 1, gates: [1, 2, 3, 4], findings: [] }).includes("maintenance.gate"));
  assert.ok(
    codes({
      version: 1,
      gates: [
        { id: "boundary", status: "failed", findings: [{ gate: "boundary", code: "x", path: "y", line: 1.5, message: "z" }] },
        { id: "complexity", status: "ok", findings: [] },
        { id: "coverage", status: "ok", findings: [] },
        { id: "dependencies", status: "ok", findings: [] },
      ],
      findings: [{ gate: "boundary", code: "x", path: "y", line: 1.5, message: "z" }],
    }).includes("maintenance.finding"),
  );

  const budgetCodes = (value: unknown) => readMaintainabilityBudget(value).problems.map((problem) => problem.code);
  assert.ok(budgetCodes({ version: 1, boundary: "x", complexity: "x", coverage: "x", dependencies: "x" }).includes("maintenance.boundary-budget"));
  assert.ok(
    budgetCodes({ version: 1, boundary: { entryLayers: [], allowedEdges: [], allowedLeaks: [], allowedCycles: [] }, complexity: { maxLines: 0, maxDepth: 0, exceptions: {} }, coverage: { minLines: 0, minModuleLines: 0, minMeasuredLines: 0, minFileLines: 0, exceptions: {} }, dependencies: { runtime: [] } }).length === 0,
    "a minimal well-formed budget reads",
  );
});

test("a skipped gate carries no findings and keeps its status", () => {
  const report = reportOf(MAINTAINABILITY_GATE_ORDER.map((id) => gateFrom(id, [], id === "coverage")));
  assert.deepEqual(report.gates.map((gate) => gate.status), ["ok", "ok", "skipped", "ok"]);
  assert.deepEqual(report.findings, []);
  assert.equal(reportFailed(report), false);
});

test("a gate with a finding is failed and the report fails", () => {
  const finding = { gate: "complexity" as const, code: "maintenance.file-lines", path: "src/big.ts", message: "too long" };
  const report = reportOf(MAINTAINABILITY_GATE_ORDER.map((id) => gateFrom(id, [finding], false)));
  assert.equal(report.gates.find((gate) => gate.id === "complexity")!.status, "failed");
  assert.equal(reportFailed(report), true);
  assert.deepEqual(report.findings, [finding]);
});
