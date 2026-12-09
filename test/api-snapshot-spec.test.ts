/**
 * The API Stability and Deprecation contract, checked against the fixtures the implementation, the CLI, and the
 * installed case all read. A valid snapshot parses to exactly its checked-in bytes; the compatible candidate reports
 * exactly its checked-in deprecation and addition and passes; the breaking, early, changed-signature, and
 * missing-replacement candidates each fail with the code and position the contract names; and the invalid document
 * gives one positioned problem for every shape this version refuses. The published schema accepts the valid documents
 * and refuses the invalid one, so the bytes the package ships and the reader the fixtures check agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { ApiReport, ApiSnapshot } from "../src/contracts/api-snapshot.ts";
import type { StabilitySnapshot } from "../src/contracts/stability.ts";
import { API_SNAPSHOT_VERSION } from "../src/contracts/version.ts";
import {
  API_SNAPSHOT_ORDER,
  checkApiCompatibility,
  formatApiReport,
  parseApiSnapshot,
  serializeApiSnapshot,
} from "../src/api/snapshot.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/api-snapshot/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly snapshot: boolean;
  readonly report: boolean;
  readonly passed?: boolean;
  readonly changes?: readonly (readonly [string, string, string])[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly surfaces: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in document as JSON, keeping the shape a reader sees. */
function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

/** A fixture that must parse to a snapshot. */
function snapshotOf(name: string): ApiSnapshot {
  const parsed = parseApiSnapshot(fixture(name));
  assert.deepEqual(parsed.problems, [], `${name} parses`);
  assert.ok(parsed.snapshot !== undefined, `${name} names a snapshot`);
  return parsed.snapshot;
}

/** The baseline stability snapshot every report is joined with. */
function stability(): StabilitySnapshot {
  return fixture("stability-0.2.11.json") as StabilitySnapshot;
}

test("the fixture set pins the version and the surface order this release writes", () => {
  assert.equal(EXPECTED.version, API_SNAPSHOT_VERSION);
  assert.deepEqual(EXPECTED.surfaces, [...API_SNAPSHOT_ORDER]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), [
    "compatible",
    "announced",
    "breaking",
    "early",
    "changed",
    "missing-replacement",
    "invalid",
  ]);
});

test("the published schema accepts every valid snapshot and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/api-snapshot.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.snapshot)) {
    assert.equal(validate(fixture(entry.input)), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  // The schema validates the document as JSON; the reader refuses it, but a duplicate id is a list invariant the schema
  // cannot express, so it validates the file as an array of well-formed entries.
  assert.equal(validate(fixture("snapshot-invalid.json")), false, "the schema refuses a malformed entry");
});

test("each valid snapshot parses to exactly the entries it records, and serializes to its own bytes", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.snapshot)) {
    const snapshot = snapshotOf(entry.input);
    assert.equal(snapshot.version, 1);
    assert.deepEqual(
      snapshot.entries.map((item) => `${item.surface}:${item.id}`),
      snapshot.entries.map((item) => `${item.surface}:${item.id}`).slice().sort((a, b) => {
        const rank = (key: string) => API_SNAPSHOT_ORDER.indexOf(key.split(":")[0] as ApiSnapshot["entries"][number]["surface"]);
        return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
      }),
      `${entry.input}: entry order`,
    );
    const text = readFileSync(join(DIR, entry.input), "utf8");
    assert.equal(serializeApiSnapshot(snapshot), text, `${entry.input} is already canonical`);
    assert.equal(text.endsWith("\n"), true, `${entry.input} ends with one line feed`);
  }
});

test("the compatible candidate reports exactly its checked-in deprecation and addition, twice", () => {
  const baseline = snapshotOf("baseline-0.2.11.json");
  const candidate = snapshotOf("candidate-compatible.json");
  const report = checkApiCompatibility(baseline, candidate, stability());
  assert.deepEqual(report, fixture<ApiReport>("expected-compatible.json"));
  assert.deepEqual(checkApiCompatibility(baseline, candidate, stability()), report);
  assert.equal(report.passed, true);
  assert.deepEqual(report.problems, []);
  assert.deepEqual(
    report.changes.map((change) => [change.surface, change.id, change.change]),
    [["sdk", "producer:readKnowledgeSnapshot", "added"], ["sdk", "producer:readLegacySnapshot", "removed"]],
  );
});

test("a removal or a changed signature passes only when the baseline announced it at its removal version", () => {
  const baseline = snapshotOf("baseline-0.2.11.json");
  const expected = new Map(EXPECTED.cases.map((entry) => [entry.id, entry]));
  for (const id of ["announced", "breaking", "early", "changed", "missing-replacement"]) {
    const entry = expected.get(id)!;
    const report = checkApiCompatibility(baseline, snapshotOf(entry.input), stability());
    assert.equal(report.passed, entry.passed, `${id}: passed`);
    assert.deepEqual(report.problems.map((problem) => problem.code), entry.codes, `${id}: codes`);
    assert.deepEqual(report.problems.map((problem) => problem.path), entry.paths, `${id}: paths`);
    assert.deepEqual(
      report.changes.map((change) => [change.surface, change.id, change.change]),
      entry.changes,
      `${id}: changes`,
    );
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseApiSnapshot(fixture("snapshot-invalid.json"));
  assert.equal(parsed.snapshot, undefined, "a shape problem stops the snapshot");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the reader refuses a value that is not an object, a snapshot that names no entries, and a duplicate identity", () => {
  assert.deepEqual(parseApiSnapshot(null).problems.map((problem) => problem.code), ["api.type"]);
  assert.equal(parseApiSnapshot([]).problems[0]!.path, "");
  const notAList = { version: 1, package: "0.2.11", entries: "nope" };
  const problems = parseApiSnapshot(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["api.type"]);
  assert.equal(problems[0]!.path, "/entries");

  // A duplicate identity is refused only on an otherwise valid document, at the second occurrence.
  const duplicate = {
    version: 1,
    package: "0.2.11",
    entries: [
      { surface: "cli", id: "build", kind: "command" },
      { surface: "cli", id: "build", kind: "command" },
    ],
  };
  assert.deepEqual(parseApiSnapshot(duplicate).problems.map((problem) => [problem.path, problem.code]), [["/entries/1", "api.duplicate-entry"]]);
});

test("the text form names the verdict and every change the report holds", () => {
  const report = checkApiCompatibility(snapshotOf("baseline-0.2.11.json"), snapshotOf("candidate-breaking.json"), stability());
  const text = formatApiReport(report);
  assert.match(text, /api: 1 breaking change \(0\.2\.11 → 0\.3\.0\)/);
  assert.match(text, /api: 0 added, 1 removed, 0 changed/);
  assert.match(text, /removed: cli:doctor \(breaking\)/);
  assert.match(text, /api\.unannounced-breaking at \/entries\/2/);
});
