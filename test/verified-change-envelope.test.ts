import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChangeEnvelope } from "../src/verified-change/envelope.ts";

function validBase(): Record<string, unknown> {
  return {
    version: 1,
    source: {
      repository: { id: "repo", commit: "a".repeat(40), build: "b".repeat(64) },
      path: "docs/index.md",
      span: { file: "docs/index.md", line: 1, column: 1, endLine: 1, endColumn: 1 },
    },
    base: { files: { "docs/index.md": "1".repeat(64) } },
    target: { files: { "docs/index.md": "2".repeat(64) } },
    scope: { pages: ["/"], blocks: [], symbols: [], records: [], files: ["docs/index.md"] },
    evidence: [{ id: "ev-1", ref: "test/index.test.ts", snapshot: "3".repeat(64) }],
    acceptance: [{ id: "acc-1", statement: "Builds", check: "npm test", evidence: ["ev-1"] }],
  };
}

test("parseChangeEnvelope reports AJV schema errors with stable codes and pointers", () => {
  const missingBase = validBase();
  delete missingBase.base;
  assert.ok(parseChangeEnvelope(missingBase).problems.some((p) => p.code === "change-envelope.missing-base" && p.path === "/base"));

  const missingTarget = validBase();
  delete missingTarget.target;
  assert.ok(parseChangeEnvelope(missingTarget).problems.some((p) => p.code === "change-envelope.missing-target" && p.path === "/target"));

  const missingScope = validBase();
  delete missingScope.scope;
  assert.ok(parseChangeEnvelope(missingScope).problems.some((p) => p.code === "change-envelope.missing" && p.path === "/scope"));

  const unknownKey = { ...validBase(), extraField: true };
  assert.ok(parseChangeEnvelope(unknownKey).problems.some((p) => p.code === "change-envelope.unknown-key" && p.path === "/extraField"));

  const wrongType = { ...validBase(), evidence: "not-an-array" };
  assert.ok(parseChangeEnvelope(wrongType).problems.some((p) => p.code === "change-envelope.type" && p.path === "/evidence"));

  const wrongConst = { ...validBase(), version: 2 };
  assert.ok(parseChangeEnvelope(wrongConst).problems.some((p) => p.code === "change-envelope.version"));

  const badScopePattern = validBase();
  (badScopePattern.scope as Record<string, unknown>).pages = ["   "];
  assert.ok(parseChangeEnvelope(badScopePattern).problems.some((p) => p.code === "change-envelope.invalid-scope"));

  const badSourcePattern = validBase();
  (badSourcePattern.source as Record<string, unknown>).path = "";
  assert.ok(parseChangeEnvelope(badSourcePattern).problems.some((p) => p.code === "change-envelope.invalid-source"));

  const badEvidencePattern = validBase();
  (badEvidencePattern.evidence as Record<string, unknown>[])[0]!.id = "";
  assert.ok(parseChangeEnvelope(badEvidencePattern).problems.some((p) => p.code === "change-envelope.invalid-evidence"));

  const badAcceptancePattern = validBase();
  (badAcceptancePattern.acceptance as Record<string, unknown>[])[0]!.id = "";
  assert.ok(parseChangeEnvelope(badAcceptancePattern).problems.some((p) => p.code === "change-envelope.invalid-acceptance"));

  const badPropName = validBase();
  (badPropName.base as Record<string, unknown>).files = { "": "1".repeat(64) };
  assert.ok(parseChangeEnvelope(badPropName).problems.some((p) => p.code === "change-envelope.invalid-snapshot"));

  const badMin = validBase();
  ((badMin.source as Record<string, unknown>).span as Record<string, unknown>).line = 0;
  assert.ok(parseChangeEnvelope(badMin).problems.some((p) => p.code === "change-envelope.range"));

  const emptyAcc = { ...validBase(), acceptance: [] };
  assert.ok(parseChangeEnvelope(emptyAcc).problems.some((p) => p.code === "change-envelope.empty"));
});

test("parseChangeEnvelope validates semantic source, snapshot, scope, evidence, and acceptance rules", () => {
  const escapingSource = validBase();
  (escapingSource.source as Record<string, unknown>).path = "../secret.md";
  assert.ok(parseChangeEnvelope(escapingSource).problems.some((p) => p.code === "change-envelope.invalid-source" && p.path === "/source/path"));

  const escapingSnap = validBase();
  (escapingSnap.base as Record<string, unknown>).files = { "a/../b~c/d": "1".repeat(64) };
  assert.ok(parseChangeEnvelope(escapingSnap).problems.some((p) => p.code === "change-envelope.invalid-snapshot" && p.path === "/base/files/a~1..~1b~0c~1d"));

  const wrongSnapId = validBase();
  (wrongSnapId.base as Record<string, unknown>).id = "f".repeat(64);
  assert.ok(parseChangeEnvelope(wrongSnapId).problems.some((p) => p.code === "change-envelope.snapshot-id" && p.path === "/base/id"));

  const dupScope = validBase();
  (dupScope.scope as Record<string, unknown>).pages = ["/", "/"];
  (dupScope.scope as Record<string, unknown>).files = [];
  const dupProblems = parseChangeEnvelope(dupScope).problems;
  assert.ok(dupProblems.some((p) => p.code === "change-envelope.invalid-scope" && p.path === "/scope/pages/1"));

  const emptyScope = validBase();
  emptyScope.scope = { pages: [], blocks: [], symbols: [], records: [], files: [] };
  assert.ok(parseChangeEnvelope(emptyScope).problems.some((p) => p.code === "change-envelope.invalid-scope" && p.path === "/scope"));

  const dupAcc = validBase();
  dupAcc.acceptance = [
    { id: "acc-1", statement: "A", check: "a", evidence: ["ev-1"] },
    { id: "acc-1", statement: "B", check: "b", evidence: ["missing-ev"] },
  ];
  assert.ok(parseChangeEnvelope(dupAcc).problems.some((p) => p.code === "change-envelope.duplicate-id" && p.path === "/acceptance/1/id"));

  const dupEvidence = validBase();
  dupEvidence.evidence = [
    { id: "ev-1", ref: "a.test.ts", snapshot: "3".repeat(64) },
    { id: "ev-1", ref: "b.test.ts", snapshot: "3".repeat(64) },
  ];
  assert.ok(parseChangeEnvelope(dupEvidence).problems.some((p) => p.code === "change-envelope.duplicate-id" && p.path === "/evidence/1/id"));

  const unknownEv = validBase();
  (unknownEv.acceptance as Record<string, unknown>[])[0]!.evidence = ["missing-ev"];
  assert.ok(parseChangeEnvelope(unknownEv).problems.some((p) => p.code === "change-envelope.evidence-unknown" && p.path === "/acceptance/0/evidence"));
});
