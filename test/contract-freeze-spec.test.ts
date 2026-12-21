/**
 * The Contract Freeze contract, checked against the fixtures the implementation, the CLI, and the installed case all
 * read. The checked-in freeze parses to exactly its bytes and equals the list built from the version constants; the
 * published schema accepts it and refuses the invalid document; every refusal the reader can report is exercised with
 * its code and position; and the check passes an addition or a theme minor bump while refusing each unannounced
 * removal or version change with the baseline entry that broke the promise.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { ContractEntry, ContractFreeze } from "../src/contracts/contract-freeze.ts";
import {
  checkContractFreeze,
  contractEntriesOf,
  contractFreezeOf,
  contractSchemaDocument,
  parseContractFreeze,
  serializeContractFreeze,
} from "../src/contract/freeze.ts";

const DIR = new URL("./fixtures/verified-change/contract-freeze/", import.meta.url);

function read(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, DIR), "utf8")) as unknown;
}

const VALID = read("contract-0.2.13.json");
const INVALID = read("contract-invalid.json");

function parsed(): ContractFreeze {
  const result = parseContractFreeze(VALID);
  assert.deepEqual(result.problems, []);
  assert.ok(result.freeze !== undefined);
  return result.freeze;
}

function entry(freeze: ContractFreeze, surface: string, id: string): ContractEntry {
  const found = freeze.entries.find((candidate) => candidate.surface === surface && candidate.id === id);
  assert.ok(found !== undefined, `${surface}:${id} is frozen`);
  return found;
}

/** The baseline with one entry replaced, keeping every other entry. */
function withEntry(freeze: ContractFreeze, key: readonly [string, string], patch: Partial<ContractEntry>): ContractFreeze {
  return { ...freeze, entries: freeze.entries.map((candidate) => (`${candidate.surface}:${candidate.id}` === key.join(":") ? { ...candidate, ...patch } : candidate)) };
}

/** The baseline with one entry removed. */
function withoutEntry(freeze: ContractFreeze, key: readonly [string, string]): ContractFreeze {
  return { ...freeze, entries: freeze.entries.filter((candidate) => `${candidate.surface}:${candidate.id}` !== key.join(":")) };
}

test("the checked-in freeze parses to its bytes and equals the list built from the version constants", () => {
  const freeze = parsed();
  assert.equal(freeze.package, "0.2.13");
  assert.equal(freeze.entries.length, 7);
  assert.equal(serializeContractFreeze(freeze), readFileSync(new URL("contract-0.2.13.json", DIR), "utf8"));
  assert.deepEqual(freeze, contractFreezeOf("0.2.13"));
  assert.deepEqual(freeze.entries, contractEntriesOf());
});

test("the published schema accepts the valid freeze and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = readFileSync(new URL("../schema/contract-freeze.schema.json", import.meta.url), "utf8");
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(JSON.parse(schema) as object);
  assert.equal(validate(VALID), true, JSON.stringify(validate.errors));
  assert.equal(validate(INVALID), false);
});

test("the invalid fixture gives one positioned problem for every shape version 1 refuses", () => {
  const result = parseContractFreeze(INVALID);
  assert.equal(result.freeze, undefined);
  assert.deepEqual(
    result.problems.map((problem) => [problem.path, problem.code]),
    [
      ["/entries/0/id", "contract.id"],
      ["/entries/0/removeIn", "contract.remove-in"],
      ["/entries/0/state", "contract.state"],
      ["/entries/0/surface", "contract.surface"],
      ["/entries/0/version", "contract.entry-version"],
      ["/extra", "contract.unknown-key"],
      ["/package", "contract.package"],
      ["/version", "contract.version"],
    ],
  );
});

test("a duplicate identity and a deprecated entry without removeIn are refused", () => {
  const duplicate = { ...parsed(), entries: [...parsed().entries, entry(parsed(), "api", "snapshot")] };
  assert.deepEqual(
    parseContractFreeze(duplicate).problems.map((problem) => [problem.path, problem.code]),
    [["/entries/7", "contract.duplicate-entry"]],
  );
  const deprecated = withEntry(parsed(), ["api", "snapshot"], { state: "deprecated" });
  assert.deepEqual(
    parseContractFreeze(deprecated).problems.map((problem) => [problem.path, problem.code]),
    [["/entries/0/removeIn", "contract.remove-in"]],
  );
});

test("the reader refuses a document or entry that is not an object, and unlisted entry fields", () => {
  assert.deepEqual(parseContractFreeze("x").problems.map((problem) => [problem.path, problem.code]), [["", "contract.type"]]);
  assert.deepEqual(parseContractFreeze({ ...parsed(), entries: "x" }).problems.map((problem) => [problem.path, problem.code]), [["/entries", "contract.type"]]);
  assert.deepEqual(parseContractFreeze({ ...parsed(), entries: [1] }).problems.map((problem) => [problem.path, problem.code]), [["/entries/0", "contract.type"]]);
  const badEntry = { ...parsed(), entries: [{ surface: "api", id: "snapshot", version: "1", state: "active", extra: 1, replacement: "" }] };
  assert.deepEqual(
    parseContractFreeze(badEntry).problems.map((problem) => [problem.path, problem.code]),
    [
      ["/entries/0/extra", "contract.unknown-key"],
      ["/entries/0/replacement", "contract.replacement"],
    ],
  );
});

test("a deprecated entry with no removal version is never announced", () => {
  const baseline = withEntry(parsed(), ["agent", "schema"], { state: "deprecated", replacement: "agent:next" });
  const report = checkContractFreeze(baseline, { ...withoutEntry(baseline, ["agent", "schema"]), package: "9.0.0" });
  assert.equal(report.passed, false);
  assert.deepEqual(report.problems.map((problem) => problem.code), ["contract.early-removal"]);
});

test("an unchanged freeze passes with no change", () => {
  const baseline = parsed();
  const report = checkContractFreeze(baseline, baseline);
  assert.equal(report.passed, true);
  assert.deepEqual(report.changes, []);
  assert.deepEqual(report.problems, []);
});

test("an addition is compatible", () => {
  const baseline = parsed();
  const candidate: ContractFreeze = {
    ...baseline,
    entries: [...baseline.entries, { surface: "cli", id: "new-command", version: "1", state: "active" }],
  };
  const report = checkContractFreeze(baseline, candidate);
  assert.equal(report.passed, true);
  assert.deepEqual(
    report.changes.map((change) => [change.surface, change.id, change.change, change.compatible]),
    [["cli", "new-command", "added", true]],
  );
});

test("a removed active entry is refused at its baseline position", () => {
  const baseline = parsed();
  const report = checkContractFreeze(baseline, withoutEntry(baseline, ["theme", "lateen"]));
  assert.equal(report.passed, false);
  assert.deepEqual(
    report.problems.map((problem) => [problem.path, problem.code]),
    [["/entries/4", "contract.unannounced-breaking"]],
  );
  assert.equal(report.changes[0]?.compatible, false);
});

test("a deprecated entry with a replacement passes once the candidate reaches removeIn", () => {
  const baseline = withEntry(parsed(), ["theme", "lateen"], { state: "deprecated", replacement: "theme:next", removeIn: "0.3.0" });
  const early = checkContractFreeze(baseline, withoutEntry(baseline, ["theme", "lateen"]));
  assert.equal(early.passed, false);
  assert.deepEqual(early.problems.map((problem) => problem.code), ["contract.early-removal"]);

  const reached = checkContractFreeze(baseline, { ...withoutEntry(baseline, ["theme", "lateen"]), package: "0.3.0" });
  assert.equal(reached.passed, true);
  assert.deepEqual(reached.changes.map((change) => [change.change, change.compatible]), [["removed", true]]);
});

test("a deprecated entry without a replacement is refused", () => {
  const baseline = withEntry(parsed(), ["agent", "schema"], { state: "deprecated", removeIn: "0.3.0" });
  const report = checkContractFreeze(baseline, { ...withoutEntry(baseline, ["agent", "schema"]), package: "0.3.0" });
  assert.equal(report.passed, false);
  assert.deepEqual(report.problems.map((problem) => problem.code), ["contract.missing-replacement"]);
});

test("a changed version is breaking, except a theme minor bump", () => {
  const baseline = parsed();
  const api = checkContractFreeze(baseline, withEntry(baseline, ["api", "snapshot"], { version: "2" }));
  assert.equal(api.passed, false);
  assert.deepEqual(api.problems.map((problem) => [problem.path, problem.code]), [["/entries/0", "contract.unannounced-breaking"]]);

  const theme = checkContractFreeze(baseline, withEntry(baseline, ["theme", "lateen"], { version: "1.13" }));
  assert.equal(theme.passed, true);
  assert.deepEqual(theme.changes.map((change) => [change.change, change.compatible]), [["changed", true]]);

  const major = checkContractFreeze(baseline, withEntry(baseline, ["theme", "lateen"], { version: "2.0" }));
  assert.equal(major.passed, false);
});

test("the agent schema document names every frozen contract and its version", () => {
  const document = contractSchemaDocument("0.2.13") as {
    package: string;
    contracts: readonly { surface: string; id: string; version: string }[];
    policy: string;
  };
  assert.equal(document.package, "0.2.13");
  assert.deepEqual(
    document.contracts,
    contractEntriesOf().map((candidate) => ({ surface: candidate.surface, id: candidate.id, version: candidate.version })),
  );
  assert.match(document.policy, /replacement/);
});
