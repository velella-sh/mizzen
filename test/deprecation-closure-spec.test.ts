/**
 * The Deprecation Closure contract (#2268), checked against the fixtures the implementation and the installed case
 * read. The 0.2.14 record parses to exactly its bytes and closes against the checked-in stability snapshot and the
 * upgrade guide; the published schema accepts the valid ledgers and refuses the invalid one; every refusal the reader
 * and the check can report is exercised with its code and position; and the release scope names the three children.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { DeprecationLedger } from "../src/contracts/deprecation.ts";
import type { StabilityEntry, StabilitySnapshot } from "../src/contracts/stability.ts";
import { closeDeprecations, parseDeprecationLedger, serializeDeprecationLedger } from "../src/stability/closure.ts";
import { parseStabilitySnapshot } from "../src/stability/index.ts";

const DIR = new URL("./fixtures/verified-change/deprecation-closure/", import.meta.url);
const BASELINE = new URL("./fixtures/verified-change/contract-freeze/stability-0.2.13.json", import.meta.url);
const GUIDE = readFileSync(new URL("../docs/upgrade-0.2.14.md", import.meta.url), "utf8");

function read(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, DIR), "utf8")) as unknown;
}

function text(name: string): string {
  return readFileSync(new URL(name, DIR), "utf8");
}

function parsed(name: string): DeprecationLedger {
  const result = parseDeprecationLedger(read(name));
  assert.deepEqual(result.problems, []);
  assert.ok(result.ledger !== undefined);
  return result.ledger;
}

function snapshot(name: string): StabilitySnapshot {
  const result = parseStabilitySnapshot(read(name));
  assert.deepEqual(result.problems, []);
  assert.ok(result.snapshot !== undefined);
  return result.snapshot;
}

/** The release baseline the 0.2.14 record closes against. */
function baseline(): StabilitySnapshot {
  const result = parseStabilitySnapshot(JSON.parse(readFileSync(BASELINE, "utf8")) as unknown);
  assert.deepEqual(result.problems, []);
  assert.ok(result.snapshot !== undefined);
  return result.snapshot;
}

/** One snapshot entry replaced, keeping every other entry. */
function withEntry(snap: StabilitySnapshot, id: string, patch: Partial<StabilityEntry>): StabilitySnapshot {
  return { ...snap, entries: snap.entries.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)) };
}

/** One snapshot entry removed. */
function withoutEntry(snap: StabilitySnapshot, id: string): StabilitySnapshot {
  return { ...snap, entries: snap.entries.filter((entry) => entry.id !== id) };
}

/** A pair of [path, code] for each problem, the form every reader test compares. */
function positions(problems: readonly { path: string; code: string }[]): [string, string][] {
  return problems.map((problem) => [problem.path, problem.code]);
}

test("the 0.2.14 record parses to its bytes and closes against the release snapshot and guide", () => {
  const ledger = parsed("ledger-0.2.14.json");
  assert.equal(ledger.package, "0.2.14");
  assert.deepEqual(ledger.entries, []);
  assert.equal(serializeDeprecationLedger(ledger), text("ledger-0.2.14.json"));

  const baselineSnapshot = baseline();
  assert.deepEqual(baselineSnapshot.entries.filter((entry) => entry.state === "deprecated"), [], "the 0.2.13 baseline deprecates nothing");
  const report = closeDeprecations(ledger, baselineSnapshot, GUIDE);
  assert.equal(report.passed, true);
  assert.deepEqual(report.closures, []);
  assert.deepEqual(report.problems, []);
  assert.equal(report.package, "0.2.14");
  assert.deepEqual(closeDeprecations(ledger, baselineSnapshot, GUIDE), report, "the same input gives the same report");
});

test("the published schema accepts both valid ledgers and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/deprecation-ledger.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  assert.equal(validate(read("ledger-0.2.14.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(read("ledger-valid.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(read("ledger-invalid.json")), false);

  const valid = parsed("ledger-valid.json");
  const withMigration = (migration: string): unknown => ({ ...valid, entries: valid.entries.map((entry) => ({ ...entry, migration })) });
  for (const migration of ["/tmp/x.md", "../x.md", "docs/../x.md"]) {
    assert.equal(validate(withMigration(migration)), false, `the schema refuses ${migration}`);
    assert.deepEqual(positions(parseDeprecationLedger(withMigration(migration)).problems), [["/entries/0/migration", "deprecation.migration"]], `the reader refuses ${migration}`);
  }
  assert.equal(validate(withMigration("docs/upgrade-0.3.0.md")), true);
});

test("the invalid fixture gives one positioned problem for every shape version 1 refuses", () => {
  const result = parseDeprecationLedger(read("ledger-invalid.json"));
  assert.equal(result.ledger, undefined);
  assert.deepEqual(positions(result.problems), [
    ["/entries/0/extra", "deprecation.unknown-key"],
    ["/entries/0/id", "deprecation.id"],
    ["/entries/0/migration", "deprecation.migration"],
    ["/entries/0/removeIn", "deprecation.remove-in"],
    ["/entries/0/replacement", "deprecation.replacement"],
    ["/entries/0/surface", "deprecation.surface"],
    ["/entries/1/replacement", "deprecation.replacement"],
    ["/entries/2", "deprecation.type"],
    ["/extra", "deprecation.unknown-key"],
    ["/package", "deprecation.package"],
    ["/version", "deprecation.version"],
  ]);
});

test("a duplicate identity and a document or entry that is not an object are refused", () => {
  const valid = parsed("ledger-valid.json");
  const duplicate = { ...valid, entries: [...valid.entries, ...valid.entries] };
  assert.deepEqual(positions(parseDeprecationLedger(duplicate).problems), [["/entries/1", "deprecation.duplicate-entry"]]);
  assert.deepEqual(positions(parseDeprecationLedger("x").problems), [["", "deprecation.type"]]);
  assert.deepEqual(positions(parseDeprecationLedger({ ...valid, entries: "x" }).problems), [["/entries", "deprecation.type"]]);
});

test("a recorded deprecation closes when the snapshot and the guide agree", () => {
  const report = closeDeprecations(parsed("ledger-valid.json"), snapshot("stability-valid.json"), text("guide-valid.md"));
  assert.equal(report.passed, true);
  assert.deepEqual(report.problems, []);
  assert.deepEqual(
    report.closures.map(({ surface, id, replacement, removeIn, status, path }) => ({ surface, id, replacement, removeIn, status, path })),
    [{ surface: "sdk", id: "legacyReadKnowledge", replacement: "sdk:readKnowledgeSnapshot", removeIn: "0.3.0", status: "closed", path: "/entries/0" }],
  );
});

test("a deprecated entry with no record is refused at the snapshot position", () => {
  const report = closeDeprecations({ version: 1, package: "0.3.0", entries: [] }, snapshot("stability-valid.json"), text("guide-valid.md"));
  assert.equal(report.passed, false);
  assert.deepEqual(positions(report.problems), [["/entries/0", "deprecation.unrecorded"]]);
});

test("a record the snapshot does not deprecate is stale", () => {
  const active = withEntry(snapshot("stability-valid.json"), "legacyReadKnowledge", { state: "active" });
  const report = closeDeprecations(parsed("ledger-valid.json"), active, text("guide-valid.md"));
  assert.equal(report.passed, false);
  assert.deepEqual(positions(report.problems), [["/entries/0", "deprecation.stale"]]);
  assert.equal(report.closures[0]?.status, "open");
});

test("a replacement the snapshot does not publish is refused", () => {
  const report = closeDeprecations(parsed("ledger-valid.json"), withoutEntry(snapshot("stability-valid.json"), "readKnowledgeSnapshot"), text("guide-valid.md"));
  assert.equal(report.passed, false);
  assert.deepEqual(positions(report.problems), [["/entries/0/replacement", "deprecation.unknown-replacement"]]);
});

test("a guide that does not name the deprecated entry is refused", () => {
  const report = closeDeprecations(parsed("ledger-valid.json"), snapshot("stability-valid.json"), "# Upgrade\n\nNothing to do.\n");
  assert.equal(report.passed, false);
  assert.deepEqual(positions(report.problems), [["/entries/0/migration", "deprecation.missing-migration"]]);
  const longer = closeDeprecations(parsed("ledger-valid.json"), snapshot("stability-valid.json"), "`sdk:legacyReadKnowledgeV2` is the new name.\n");
  assert.deepEqual(positions(longer.problems), [["/entries/0/migration", "deprecation.missing-migration"]], "a longer identity does not name the deprecated one");
});

test("the snapshot's own replacement and removal promise must agree with the ledger", () => {
  const base = snapshot("stability-valid.json");
  const noReplacement: StabilitySnapshot = {
    ...base,
    entries: base.entries.map((entry) =>
      entry.id === "legacyReadKnowledge"
        ? { surface: entry.surface, id: entry.id, state: entry.state, ...(entry.removeIn === undefined ? {} : { removeIn: entry.removeIn }) }
        : entry,
    ),
  };
  assert.deepEqual(positions(closeDeprecations(parsed("ledger-valid.json"), noReplacement, text("guide-valid.md")).problems), [
    ["/entries/0", "deprecation.snapshot-replacement"],
  ]);
  const laterRemoval = withEntry(base, "legacyReadKnowledge", { removeIn: "0.4.0" });
  assert.deepEqual(positions(closeDeprecations(parsed("ledger-valid.json"), laterRemoval, text("guide-valid.md")).problems), [
    ["/entries/0", "deprecation.snapshot-remove-in"],
  ]);
});

test("the release scope names the three deprecation-closure children as shipped", () => {
  const scope = JSON.parse(readFileSync(new URL("../release/scope.json", import.meta.url), "utf8")) as {
    features: readonly { id: string; status: string; release: string; epic: number; issue?: number; test?: string; case?: string }[];
  };
  const features = scope.features.filter((feature) => feature.epic === 2268);
  assert.deepEqual(
    features.map((feature) => [feature.id, feature.issue, feature.release, feature.status]),
    [
      ["deprecation-closure-1", 2269, "0.2.14", "shipped"],
      ["deprecation-closure-2", 2270, "0.2.14", "shipped"],
      ["deprecation-closure-3", 2271, "0.2.14", "shipped"],
    ],
  );
  for (const feature of features) assert.ok(feature.test !== undefined || feature.case !== undefined, `${feature.id} names its test`);
});
