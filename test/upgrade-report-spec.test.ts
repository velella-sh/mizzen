/**
 * The Low-Touch Upgrades contract (`0213-upgrade-simplification`, #2249): the fixtures the implementation, the doctor
 * check, and the installed case read. A current site needs nothing in every area; a site one release behind has one
 * `required` package step and one `upgrade.package-behind` warning at the dependency line, while every other area stays
 * `none`. The invalid fixture pins one positioned problem for every shape this version refuses, and the valid reports
 * are also validated against the published JSON schema, so the schema the package ships and the reader agree.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { UpgradeReport } from "../src/contracts/upgrade-report.ts";
import { UPGRADE_REPORT_VERSION } from "../src/contracts/version.ts";
import {
  buildUpgradeReport,
  compareUpgradeVersions,
  parseUpgradeReport,
  readUpgradeReport,
  serializeUpgradeReport,
  UPGRADE_SCOPES,
  upgradeReport,
  versionParts,
} from "../src/upgrade/report.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/upgrade-report/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly status: string;
  readonly required: readonly string[];
  readonly diagnostics: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly scopes: readonly string[];
  readonly cases: readonly ExpectedCase[];
  readonly invalid: { readonly input: string; readonly codes: readonly string[]; readonly paths: readonly string[] };
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

/** A temporary site folder holding `files`. */
function tree(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "upgrade-report-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("the fixture set pins the contract version and the six scopes", () => {
  assert.equal(EXPECTED.version, UPGRADE_REPORT_VERSION);
  assert.deepEqual(EXPECTED.scopes, [...UPGRADE_SCOPES]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["current", "behind"]);
});

test("the published schema accepts the valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/upgrade-report.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  for (const entry of EXPECTED.cases) {
    assert.equal(validate(fixture(entry.input)), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture(EXPECTED.invalid.input)), false, "the schema refuses the invalid report");
});

test("each valid report parses to exactly the window it records", () => {
  for (const entry of EXPECTED.cases) {
    const parsed = parseUpgradeReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as UpgradeReport;
    assert.equal(report.status, entry.status, `${entry.input}: status`);
    assert.deepEqual(report.steps.map((step) => step.scope), [...UPGRADE_SCOPES], `${entry.input}: one step per scope`);
    assert.deepEqual(report.steps.filter((step) => step.status === "required").map((step) => step.scope), entry.required, `${entry.input}: required`);
    assert.deepEqual(report.diagnostics.map((finding) => finding.code), entry.diagnostics, `${entry.input}: diagnostics`);
    for (const step of report.steps) assert.notEqual(step.detail.trim(), "", `${entry.input}: ${step.scope} says what to do`);
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseUpgradeReport(fixture(EXPECTED.invalid.input));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.invalid.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.invalid.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("a valid report serializes to the same bytes its fixture holds", () => {
  for (const entry of EXPECTED.cases) {
    const report = parseUpgradeReport(fixture(entry.input)).report as UpgradeReport;
    const text = readFileSync(join(DIR, entry.input), "utf8");
    assert.equal(serializeUpgradeReport(report), text, `${entry.input} is already canonical`);
    assert.equal(text.endsWith("\n"), true, `${entry.input} ends with one line feed`);
  }
});

test("the builder names the window, one step per scope, and the finding its comparison deserves", () => {
  const pos = { file: "package.json", line: 12, column: 23, endLine: 12, endColumn: 30 };
  const current = buildUpgradeReport({ from: "0.2.13", to: "0.2.13", pos });
  assert.equal(current.status, "current");
  assert.deepEqual(current.diagnostics, []);
  assert.equal(current.steps.every((step) => step.status === "none"), true);

  const behind = buildUpgradeReport({ from: "0.2.12", to: "0.2.13", pos });
  assert.equal(behind.status, "upgrade");
  assert.deepEqual(behind.diagnostics.map((finding) => finding.code), ["upgrade.package-behind"]);
  assert.equal(behind.diagnostics[0]?.severity, "warning");
  assert.deepEqual(behind.diagnostics[0]?.pos, pos);

  const ahead = buildUpgradeReport({ from: "0.2.14", to: "0.2.13", pos });
  assert.equal(ahead.status, "upgrade");
  assert.deepEqual(ahead.diagnostics.map((finding) => finding.code), ["upgrade.package-ahead"]);
  assert.match(ahead.steps[0]!.detail, /newer than the running engine/);
});

test("version ranges parse the prefixes npm writes, and anything else is refused instead of guessed", () => {
  assert.deepEqual(versionParts("^0.2.12"), [0, 2, 12]);
  assert.deepEqual(versionParts("~0.2.12"), [0, 2, 12]);
  assert.deepEqual(versionParts(">=0.2.12"), [0, 2, 12]);
  assert.deepEqual(versionParts("v0.2.12"), [0, 2, 12]);
  assert.equal(versionParts("latest"), undefined);
  assert.equal(versionParts("workspace:*"), undefined);
  assert.equal(versionParts("0.2"), undefined);
  assert.equal(compareUpgradeVersions("0.2.12", "0.2.13"), -1);
  assert.equal(compareUpgradeVersions("0.2.13", "0.2.13"), 0);
  assert.equal(compareUpgradeVersions("0.3.0", "0.2.13"), 1);
});

test("a site that pins nothing gets an unknown report with no finding, and its JSON stays plain", async () => {
  const empty = tree({ "mizzen.yml": "title: Demo\n" });
  const other = tree({ "package.json": '{"name":"site"}\n' });
  try {
    for (const root of [empty, other]) {
      const report = await upgradeReport({ root, to: "0.2.13" });
      assert.equal(report.status, "unknown");
      assert.equal(report.from.source, "none");
      assert.deepEqual(report.diagnostics, []);
      assert.equal(report.steps[0]?.status, "optional", "a site is told how to make its upgrade reviewable");
    }
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("a declared range becomes a report at the dependency's own line", async () => {
  const root = tree({
    "package.json": '{\n  "name": "site",\n  "devDependencies": {\n    "@velella/mizzen": "^0.2.12"\n  }\n}\n',
  });
  try {
    const report = await upgradeReport({ root, to: "0.2.13" });
    assert.equal(report.status, "upgrade");
    assert.equal(report.from.version, "0.2.12");
    assert.equal(report.from.source, "package.json");
    assert.equal(report.from.pos?.file, "package.json");
    assert.equal(report.from.pos?.line, 4);
    assert.equal(report.diagnostics.length, 1);
    assert.equal(report.diagnostics[0]?.code, "upgrade.package-behind");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a declaration this release cannot read is refused at its line", async () => {
  const range = tree({ "package.json": '{\n  "devDependencies": {\n    "@velella/mizzen": "latest"\n  }\n}\n' });
  const object = tree({ "package.json": '{\n  "dependencies": {\n    "@velella/mizzen": {"version": "0.2.12"}\n  }\n}\n' });
  try {
    for (const root of [range, object]) {
      const report = await upgradeReport({ root, to: "0.2.13" });
      assert.equal(report.status, "unknown");
      assert.deepEqual(report.diagnostics.map((finding) => finding.code), ["upgrade.package-unparseable"]);
      assert.equal(report.diagnostics[0]?.severity, "error");
      assert.equal(report.steps[0]?.status, "required");
      assert.deepEqual(parseUpgradeReport(JSON.parse(serializeUpgradeReport(report))).problems, [], "the report reads back");
    }
  } finally {
    rmSync(range, { recursive: true, force: true });
    rmSync(object, { recursive: true, force: true });
  }
});

test("the reader refuses an unknown version, key, duplicate step, missing step, and a status that disagrees", () => {
  const valid = JSON.parse(readFileSync(join(DIR, "report-behind.json"), "utf8")) as Record<string, unknown>;
  const bend = (change: (value: Record<string, unknown>) => void): readonly string[] => {
    const value = structuredClone(valid);
    change(value);
    return parseUpgradeReport(value).problems.map((problem) => problem.code);
  };

  assert.deepEqual(bend((value) => { value["version"] = 2; }), ["upgrade-report.version"]);
  assert.deepEqual(bend((value) => { value["surprise"] = true; }), ["upgrade-report.unknown-key"]);
  assert.deepEqual(bend((value) => { (value["steps"] as unknown[]).pop(); }), ["upgrade-report.missing-step"]);
  assert.ok(bend((value) => { (value["steps"] as unknown[])[5] = structuredClone((value["steps"] as unknown[])[0]); }).includes("upgrade-report.duplicate-step"));
  assert.deepEqual(bend((value) => { value["status"] = "current"; }), ["upgrade-report.status"]);
  assert.deepEqual(bend((value) => { value["status"] = "unknown"; }), [
    "upgrade-report.status",
  ]);
  assert.deepEqual(parseUpgradeReport(null).problems.map((problem) => problem.code), ["upgrade-report.type"]);
  assert.equal(parseUpgradeReport([]).problems[0]?.path, "");
});

test("reading a written report names an unreadable or non-JSON file", async () => {
  const root = mkdtempSync(join(tmpdir(), "upgrade-report-read-"));
  try {
    const notJson = join(root, "report.json");
    writeFileSync(notJson, "not json\n");
    assert.deepEqual((await readUpgradeReport(join(root, "missing.json"))).problems.map((problem) => problem.code), ["upgrade-report.unreadable"]);
    assert.deepEqual((await readUpgradeReport(notJson)).problems.map((problem) => problem.code), ["upgrade-report.json"]);
    const written = join(root, "valid.json");
    writeFileSync(written, serializeUpgradeReport(buildUpgradeReport({ from: "0.2.12", to: "0.2.13" })));
    assert.deepEqual((await readUpgradeReport(written)).problems, []);
    assert.equal(existsSync(written), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
