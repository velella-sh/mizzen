// acc-0212-independent-conformance-1: the independent producer and consumer re-derive the envelope and bundle
// contracts from spec — canonical JSON, SHA-256, sorted ids, policy and reference rules — and agree with the engine on
// every checked-in fixture, valid and invalid. The fixtures the manifest names are checked in and sorted by id.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ChangeConformanceManifest } from "../src/contracts/verification.ts";
import { produceChangeEnvelope } from "../src/producer/index.ts";
import { verifyPortableKnowledgeBundle } from "../src/knowledge/bundle.ts";
import {
  independentCanonicalJson,
  independentConsumeBundleWrapper,
  independentProduceEnvelope,
} from "../src/verification/independent.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/independent-conformance/", import.meta.url));

/** Reads one checked-in fixture. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

/** The `{ path, code }` pairs a result reports, in order. */
function pairs(result: { readonly problems: readonly { readonly path: string; readonly code: string }[] }): { path: string; code: string }[] {
  return result.problems.map(({ path, code }) => ({ path, code }));
}

test("#2179 the independent canonical JSON sorts keys and omits undefined, matching the engine's bytes", () => {
  assert.equal(independentCanonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
  assert.equal(independentCanonicalJson({ a: undefined, b: "x" }), '{"b":"x"}');
  assert.equal(independentCanonicalJson("x"), '"x"');
  assert.equal(independentCanonicalJson([1, 2]), "[1,2]");
});

test("#2179 the independent producer derives the same envelope id as the engine for a valid input", () => {
  const input = fixture<unknown>("producer-valid.json");
  const engine = produceChangeEnvelope(input as never);
  const independent = independentProduceEnvelope(input);
  assert.deepEqual(pairs(engine), []);
  assert.deepEqual(independent.problems, []);
  assert.ok(engine.envelope !== undefined);
  assert.equal(independent.id, engine.envelope.id, "the derived envelope id agrees");
});

test("#2179 the independent producer refuses the invalid input with the engine's code", () => {
  const input = fixture<unknown>("producer-invalid.json");
  const engine = produceChangeEnvelope(input as never);
  const independent = independentProduceEnvelope(input);
  assert.equal(independent.id, undefined);
  assert.deepEqual(pairs(independent), pairs(engine));
  assert.deepEqual(independent.problems.map((problem) => problem.code), ["change-envelope.evidence-unknown"]);
  assert.equal(independent.problems[0]?.path, "/acceptance/0/evidence");
});

test("#2179 the independent producer refuses an unknown key at its JSON Pointer", () => {
  const input = fixture<Record<string, unknown>>("producer-valid.json");
  const refused = independentProduceEnvelope({ ...input, extra: true });
  assert.equal(refused.id, undefined);
  assert.deepEqual(pairs(refused), [{ path: "/extra", code: "change-envelope.unknown-key" }]);
});

test("#2179 the independent consumer verifies a valid bundle and derives its id", () => {
  const wrapper = fixture<{ document: unknown; files: Record<string, string> }>("consumer-valid.json");
  const independent = independentConsumeBundleWrapper(wrapper);
  assert.deepEqual(independent.problems, []);
  assert.equal(independent.id, (wrapper.document as { id: string }).id);
  assert.ok(independent.bundle !== undefined);
});

test("#2179 the independent consumer and the engine refuse a tampered, restricted, and wrong-version bundle alike", () => {
  for (const name of ["consumer-tampered.json", "consumer-restricted.json", "consumer-version-mismatch.json"]) {
    const wrapper = fixture<{ document: unknown; files: Record<string, string> }>(name);
    const files = new Map(Object.entries(wrapper.files));
    const independent = independentConsumeBundleWrapper(wrapper);
    const engine = verifyPortableKnowledgeBundle(wrapper.document, files);
    assert.deepEqual(
      independent.problems.map((problem) => problem.code).sort(),
      engine.problems.map((problem) => problem.code).sort(),
      `${name}: the independent consumer and the engine report the same codes`,
    );
    assert.deepEqual(
      independent.problems.map((problem) => problem.path).sort(),
      engine.problems.map((problem) => problem.path).sort(),
      `${name}: the independent consumer and the engine position every problem the same way`,
    );
  }
});

test("#2179 the restricted bundle verifies with a non-public policy and only restricted entries", () => {
  const wrapper = fixture<{ document: unknown; files: Record<string, string> }>("consumer-restricted.json");
  const independent = independentConsumeBundleWrapper(wrapper);
  assert.deepEqual(independent.problems, []);
  assert.ok(independent.bundle !== undefined);
  assert.equal(independent.bundle.policy.public, false);
  assert.ok(independent.bundle.entries.every((entry) => entry.visibility === "restricted"));
});

test("#2179 the checked-in manifest is version 1, sorted by id, and names only present fixtures", () => {
  const manifest = fixture<ChangeConformanceManifest>("independent-conformance.json");
  assert.equal(manifest.version, 1);
  const ids = manifest.cases.map((entry) => entry.id);
  assert.deepEqual(ids, [...ids].sort(), "cases are sorted by id");
  assert.equal(new Set(ids).size, ids.length, "case ids are unique");
  assert.deepEqual(ids, [
    "consumer-restricted",
    "consumer-tampered",
    "consumer-valid",
    "consumer-version-mismatch",
    "producer-invalid",
    "producer-valid",
  ]);
  for (const entry of manifest.cases) {
    assert.ok(fixture<unknown>(entry.fixture) !== undefined, `${entry.fixture} is checked in`);
    assert.ok(["producer", "consumer"].includes(entry.kind), `${entry.id} runs an independent check`);
  }
  const expected = fixture<{ version: number; passed: boolean; cases: readonly { readonly id: string; readonly status: string }[] }>("expected.json");
  assert.equal(expected.version, 1);
  assert.equal(expected.passed, true);
  assert.deepEqual(expected.cases.map((entry) => entry.id), ids);
  for (const entry of expected.cases) assert.equal(entry.status, "passed");
});
