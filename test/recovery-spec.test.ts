/**
 * The Recovery Without State Loss contract, checked against the fixtures the implementation and the installed case
 * read. A clean pass names no action, a recovered pass names one action per hazard and where each moved byte lives, and
 * a failed pass names a stable code and a position. The valid reports and the receipt are also validated against the
 * published JSON schemas, so a schema the package ships and the reader a consumer calls agree. The invalid fixtures pin
 * one positioned problem for every shape this release refuses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { RecoveryReceipt, RecoveryReport } from "../src/contracts/recovery.ts";
import { RECOVERY_RECEIPT_VERSION, RECOVERY_VERSION } from "../src/contracts/version.ts";
import {
  parseRecoveryReceipt,
  parseRecoveryReport,
  RECOVERY_HAZARDS,
  recoveryPasses,
  recoveryReceiptText,
  recoveryReportText,
  recoveryText,
} from "../src/recovery/report.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/recovery/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly outcome: string;
  readonly actions: number;
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly hazards: readonly string[];
  readonly cases: readonly ExpectedCase[];
  readonly receipt: {
    readonly ok: string;
    readonly invalid: string;
    readonly invalidCodes: readonly string[];
    readonly invalidPaths: readonly string[];
  };
};

/** Reads one checked-in document as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

/** Compiles one published schema. */
function schema(name: string): ReturnType<Ajv2020Class["compile"]> {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  return new Ajv2020({ strict: true, allErrors: true }).compile(
    JSON.parse(readFileSync(new URL(`../schema/${name}`, import.meta.url), "utf8")) as object,
  );
}

test("the fixture set pins the report and receipt versions and the hazard order", () => {
  assert.equal(EXPECTED.version, RECOVERY_VERSION);
  assert.deepEqual(EXPECTED.hazards, [...RECOVERY_HAZARDS]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["clean", "recovered", "failed", "invalid"]);
});

test("the published schemas accept the valid fixtures and refuse the invalid ones", () => {
  const report = schema("recovery.schema.json");
  const receipt = schema("recovery-receipt.schema.json");
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.id !== "invalid")) {
    const value = fixture(entry.input);
    assert.equal(report(value), true, `${entry.input}: ${JSON.stringify(report.errors)}`);
  }
  assert.equal(report(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
  assert.equal(receipt(fixture(EXPECTED.receipt.ok)), true, JSON.stringify(receipt.errors));
  assert.equal(receipt(fixture(EXPECTED.receipt.invalid)), false, "the schema refuses the invalid receipt");
});

test("each valid report parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.id !== "invalid")) {
    const parsed = parseRecoveryReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as RecoveryReport;
    assert.equal(report.outcome, entry.outcome);
    assert.equal(report.actions.length, entry.actions);
    assert.equal(recoveryPasses(report), entry.outcome !== "failed");
    for (const action of report.actions) {
      assert.equal(action.id, `${action.hazard}:${action.path}`);
      if (action.status === "recovered") assert.equal(typeof action.quarantine, "string");
      else assert.equal(action.quarantine, undefined);
    }
  }
});

test("a report serializes to the bytes its fixture holds, so the CLI writes what this test reads", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.id !== "invalid")) {
    const report = parseRecoveryReport(fixture(entry.input)).report as RecoveryReport;
    assert.equal(recoveryReportText(report), readFileSync(join(DIR, entry.input), "utf8"), `${entry.input} is canonical`);
  }
  const receipt = parseRecoveryReceipt(fixture(EXPECTED.receipt.ok)).receipt as RecoveryReceipt;
  assert.equal(recoveryReceiptText(receipt), readFileSync(join(DIR, EXPECTED.receipt.ok), "utf8"), "the receipt is canonical");
});

test("the invalid report gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseRecoveryReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid") as ExpectedCase & {
    readonly codes: readonly string[];
    readonly paths: readonly string[];
  };
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the invalid receipt gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseRecoveryReceipt(fixture(EXPECTED.receipt.invalid));
  assert.equal(parsed.receipt, undefined);
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.receipt.invalidCodes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.receipt.invalidPaths);
});

test("the reader refuses an unknown hazard, a duplicate action, and an outcome its actions do not prove", () => {
  const report = fixture("report-recovered.json") as { actions: { hazard: string }[] };
  report.actions[1]!.hazard = "time-travel";
  assert.ok(parseRecoveryReport(report).problems.some((problem) => problem.code === "recovery.action" && problem.path === "/actions/1/hazard"));

  const duplicate = fixture("report-recovered.json") as { actions: { id: string }[] };
  duplicate.actions[1]!.id = duplicate.actions[0]!.id;
  assert.ok(parseRecoveryReport(duplicate).problems.some((problem) => problem.code === "recovery.duplicate-action"));

  const clean = fixture("report-clean.json") as { outcome: string; actions: unknown[] };
  clean.actions = (fixture("report-failed.json") as { actions: unknown[] }).actions;
  assert.ok(parseRecoveryReport(clean).problems.some((problem) => problem.code === "recovery.outcome"));

  assert.deepEqual(parseRecoveryReport(null).problems.map((problem) => problem.code), ["recovery.type"]);
  assert.deepEqual(parseRecoveryReceipt([]).problems.map((problem) => problem.code), ["recovery.type"]);
});

test("the text form names the outcome and every action that did not stay clean", () => {
  assert.equal(recoveryText(parseRecoveryReport(fixture("report-clean.json")).report as RecoveryReport), "recovery: clean.\n");
  const recovered = recoveryText(parseRecoveryReport(fixture("report-recovered.json")).report as RecoveryReport);
  assert.match(recovered, /^recovery: 6 actions, 6 recovered, 0 preserved, 0 failed/m);
  assert.match(recovered, /recovered: cache-lock \.mizzen\/cache\/\.lock \(recovery\.cache-lock-abandoned\)/);
  assert.match(recovered, /receipt: \.mizzen\/recovery-receipt\.json/);
  const failed = recoveryText(parseRecoveryReport(fixture("report-failed.json")).report as RecoveryReport);
  assert.match(failed, /1 failed/);
});

test("the reader refuses every remaining shape with a positioned problem", () => {
  const report = fixture("report-recovered.json") as {
    actions: { id: string; code: string }[];
    receipt?: string;
  };
  report.actions[0]!.id = "";
  assert.ok(parseRecoveryReport(report).problems.some((problem) => problem.path === "/actions/0/id"));
  const emptyCode = fixture("report-recovered.json") as { actions: { code: string }[] };
  emptyCode.actions[0]!.code = "";
  assert.ok(parseRecoveryReport(emptyCode).problems.some((problem) => problem.path === "/actions/0/code"));
  const notList = { version: 1, outcome: "clean", actions: "none" };
  assert.deepEqual(parseRecoveryReport(notList).problems.map((problem) => problem.path), ["/actions"]);
  const badReceipt = fixture("report-recovered.json") as { receipt?: string };
  badReceipt.receipt = "../receipt.json";
  assert.ok(parseRecoveryReport(badReceipt).problems.some((problem) => problem.path === "/receipt"));

  const duplicateActions = fixture(EXPECTED.receipt.ok) as { actions: string[] };
  duplicateActions.actions = ["same", "same"];
  assert.ok(parseRecoveryReceipt(duplicateActions).problems.some((problem) => problem.path === "/actions"));
  const notMove = fixture(EXPECTED.receipt.ok) as { moves: unknown[] };
  notMove.moves = ["no"];
  assert.ok(parseRecoveryReceipt(notMove).problems.some((problem) => problem.path === "/moves/0"));
  const badTo = fixture(EXPECTED.receipt.ok) as { moves: { to: string }[] };
  badTo.moves[0]!.to = "../outside";
  assert.ok(parseRecoveryReceipt(badTo).problems.some((problem) => problem.path === "/moves/0/to"));
});

test("the receipt version this fixture pins is the version this release writes", () => {
  assert.equal(RECOVERY_RECEIPT_VERSION, 1);
  assert.equal((fixture(EXPECTED.receipt.ok) as { version: number }).version, RECOVERY_RECEIPT_VERSION);
});
