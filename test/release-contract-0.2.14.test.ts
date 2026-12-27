/**
 * The 0.2.14 Public Contract Freeze (#2264), checked from the repository: the release scope names its three children
 * as shipped, the checked-in API snapshot and stability baseline parse clean and agree with each other, the checked-in
 * freeze equals the list built from the version constants and passes its own check, and `mizzen agent schema` lists
 * both public entry points with the fields their documents promise.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ApiSnapshot } from "../src/contracts/api-snapshot.ts";
import type { StabilitySnapshot } from "../src/contracts/stability.ts";
import { checkApiCompatibility, parseApiSnapshot } from "../src/api/snapshot.ts";
import { checkContractFreeze, contractFreezeOf, parseContractFreeze } from "../src/contract/freeze.ts";
import { parseStabilitySnapshot } from "../src/stability/index.ts";
import { version } from "../src/index.ts";
import { commandSchema, schemaNames, unknownSchema } from "../src/agent-cli/schema.ts";

function read(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../test/fixtures/verified-change/contract-freeze/${name}`, import.meta.url), "utf8")) as unknown;
}

test("the release scope names the three contract-freeze children as shipped", () => {
  const scope = JSON.parse(readFileSync(new URL("../release/scope.json", import.meta.url), "utf8")) as {
    features: readonly { id: string; status: string; release: string; epic: number; issue?: number; test?: string; case?: string }[];
  };
  const features = scope.features.filter((feature) => feature.epic === 2264);
  assert.deepEqual(
    features.map((feature) => [feature.id, feature.issue, feature.release, feature.status]),
    [
      ["contract-freeze-1", 2265, "0.2.14", "shipped"],
      ["contract-freeze-2", 2266, "0.2.14", "shipped"],
      ["contract-freeze-3", 2267, "0.2.14", "shipped"],
    ],
  );
  for (const feature of features) assert.ok(feature.test !== undefined || feature.case !== undefined, `${feature.id} names its test`);
});

test("the checked-in API snapshot and stability baseline parse clean and agree", () => {
  const snapshot = parseApiSnapshot(read("api-snapshot-0.2.13.json"));
  assert.deepEqual(snapshot.problems, []);
  assert.ok(snapshot.snapshot !== undefined);
  const stability = parseStabilitySnapshot(read("stability-0.2.13.json"));
  assert.deepEqual(stability.problems, []);
  assert.ok(stability.snapshot !== undefined);
  assert.equal(snapshot.snapshot.package, "0.2.13");
  assert.equal(stability.snapshot.package, "0.2.13");

  const report = checkApiCompatibility(snapshot.snapshot, snapshot.snapshot, stability.snapshot);
  assert.equal(report.passed, true);
  assert.deepEqual(report.changes, []);
  const identities = new Set((snapshot.snapshot as ApiSnapshot).entries.map((entry) => `${entry.surface}:${entry.id}`));
  assert.equal(identities.size, snapshot.snapshot.entries.length, "one entry per identity");
  for (const entry of (stability.snapshot as StabilitySnapshot).entries) {
    assert.ok(identities.has(`${entry.surface}:${entry.id}`), `${entry.surface}:${entry.id} is a public identity`);
  }
});

test("the checked-in freeze equals this release's contracts and passes its own check", () => {
  const result = parseContractFreeze(read("contract-0.2.13.json"));
  assert.deepEqual(result.problems, []);
  assert.ok(result.freeze !== undefined);
  const current = contractFreezeOf(version);
  assert.deepEqual(result.freeze.entries, current.entries);
  const report = checkContractFreeze(result.freeze, current);
  assert.equal(report.passed, true);
  assert.deepEqual(report.changes, []);
  assert.deepEqual(report.problems, []);
});

test("agent schema lists both public entry points and refuses an unknown name by position", () => {
  assert.ok(schemaNames().includes("cli"));
  assert.ok(schemaNames().includes("contract"));
  const contract = commandSchema("contract");
  assert.ok(contract !== undefined);
  assert.deepEqual((contract.output as { required: readonly string[] }).required, ["version", "ok", "command", "package", "contracts", "policy"]);
  assert.deepEqual(unknownSchema("nope").map((problem) => [problem.path, problem.code]), [["/name", "agent.schema-unknown"]]);
});
