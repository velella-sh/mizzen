// acc-0212-independent-conformance-2: the conformance runner executes the independent `producer` and `consumer` kinds,
// sorts cases by id, copies no fixture content, and reports a missing fixture, an unknown kind, a malformed fixture,
// and a wrong outcome as failures. A case whose independent check and engine disagree fails with
// `change-conformance.disagreement`, so "agreeing with itself" cannot pass.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ChangeConformanceManifest } from "../src/contracts/verification.ts";
import {
  conformanceCommand,
  disagreementOf,
  formatChangeConformanceJson,
  formatChangeConformanceMarkdown,
  parseChangeConformanceManifest,
  runChangeConformance,
} from "../src/verification/conformance.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/independent-conformance/", import.meta.url));

/** Reads one checked-in fixture as text. */
function text(name: string): string {
  return readFileSync(join(DIR, name), "utf8");
}

/** Reads the checked-in manifest through its parser. */
function manifest(): ChangeConformanceManifest {
  const parsed = parseChangeConformanceManifest(JSON.parse(text("independent-conformance.json")) as unknown);
  assert.deepEqual(parsed.problems, []);
  assert.ok(parsed.manifest !== undefined);
  return parsed.manifest;
}

/** Every fixture the manifest names, keyed by its path. */
function fixtures(value: ChangeConformanceManifest): Map<string, string> {
  return new Map(value.cases.map((entry) => [entry.fixture, text(entry.fixture)]));
}

/** A capture sink for the command's two streams. */
function capture(): { readonly out: string[]; readonly errors: string[]; readonly io: { write: (text: string) => void; error: (message: string) => void } } {
  const out: string[] = [];
  const errors: string[] = [];
  return { out, errors, io: { write: (value) => out.push(value), error: (value) => errors.push(value) } };
}

test("#2180 the checked-in independent manifest passes every case in id order", () => {
  const report = runChangeConformance(manifest(), fixtures(manifest()));
  assert.equal(report.version, 1);
  assert.equal(report.passed, true);
  assert.deepEqual(report.cases.map((entry) => entry.id), [
    "consumer-restricted",
    "consumer-tampered",
    "consumer-valid",
    "consumer-version-mismatch",
    "producer-invalid",
    "producer-valid",
  ]);
  assert.ok(report.cases.every((entry) => entry.status === "passed"));
  assert.equal(report.cases.find((entry) => entry.id === "producer-valid")?.codes.length, 0);
  assert.deepEqual(report.cases.find((entry) => entry.id === "consumer-tampered")?.codes, ["knowledge-bundle.content-mismatch"]);
});

test("#2180 the report names both independent kinds and copies no fixture content", () => {
  const report = runChangeConformance(manifest(), fixtures(manifest()));
  const kinds = new Set(report.cases.map((entry) => entry.kind));
  assert.deepEqual([...kinds].sort(), ["consumer", "producer"]);
  const json = formatChangeConformanceJson(report);
  assert.ok(json.endsWith("\n") && !json.endsWith("\n\n"));
  assert.equal(json.includes("<!doctype html>"), false, "restricted entry bytes stay out of the report");
  const markdown = formatChangeConformanceMarkdown(report);
  for (const entry of report.cases) assert.ok(markdown.includes(`| ${entry.id} |`), `${entry.id} has a row`);
  assert.match(markdown, /Result: pass/u);
});

test("#2180 a producer case fails when its declared expectation does not hold", () => {
  const value: ChangeConformanceManifest = {
    version: 1,
    cases: [{ id: "wrong", kind: "producer", expectation: "valid", fixture: "producer-invalid.json" }],
  };
  const report = runChangeConformance(value, new Map([["producer-invalid.json", text("producer-invalid.json")]]));
  assert.equal(report.passed, false);
  assert.equal(report.cases[0]?.status, "failed");
  assert.equal(report.cases[0]?.problems.at(-1)?.code, "change-conformance.mismatch");
});

test("#2180 the cross-check reports a disagreement when the independent result and the engine differ", () => {
  const agree = disagreementOf("producer", { id: "a", problems: [] }, { id: "a", codes: [] });
  assert.equal(agree, undefined);

  const differentId = disagreementOf("producer", { id: "a", problems: [] }, { id: "b", codes: [] });
  assert.equal(differentId?.code, "change-conformance.disagreement");
  assert.equal(differentId?.path, "");
  assert.match(differentId?.message ?? "", /independent producer and the engine disagree/u);

  const differentCodes = disagreementOf(
    "consumer",
    { problems: [{ path: "/x", code: "knowledge-bundle.digest", message: "" }] },
    { codes: [] },
  );
  assert.equal(differentCodes?.code, "change-conformance.disagreement");
  assert.match(differentCodes?.message ?? "", /knowledge-bundle\.digest/u);
});

test("#2180 a consumer case fails when its declared codes are missing", () => {
  const value: ChangeConformanceManifest = {
    version: 1,
    cases: [
      { id: "missing-code", kind: "consumer", expectation: "tampered", fixture: "consumer-tampered.json", codes: ["knowledge-bundle.digest"] },
    ],
  };
  const report = runChangeConformance(value, new Map([["consumer-tampered.json", text("consumer-tampered.json")]]));
  assert.equal(report.passed, false);
  assert.equal(report.cases[0]?.problems.at(-1)?.code, "change-conformance.mismatch");
  assert.match(report.cases[0]?.problems.at(-1)?.message ?? "", /does not report every code/u);
});

test("#2180 a malformed consumer wrapper is an invalid fixture, not a pass", () => {
  const value: ChangeConformanceManifest = {
    version: 1,
    cases: [{ id: "bad-wrapper", kind: "consumer", expectation: "valid", fixture: "bad.json" }],
  };
  const report = runChangeConformance(value, new Map([["bad.json", JSON.stringify({ files: {} })]]));
  assert.equal(report.cases[0]?.status, "failed");
  assert.equal(report.cases[0]?.problems[0]?.code, "change-conformance.invalid-fixture");
});

test("#2180 a missing fixture fails instead of passing silently", () => {
  const value = manifest();
  const without = new Map(fixtures(value));
  without.delete("producer-valid.json");
  const report = runChangeConformance(value, without);
  assert.equal(report.passed, false);
  const result = report.cases.find((entry) => entry.id === "producer-valid")!;
  assert.equal(result.status, "missing");
  assert.equal(result.problems[0]?.code, "change-conformance.missing");
});

test("#2180 an unknown kind is unexecuted and fails", () => {
  const value: ChangeConformanceManifest = {
    version: 1,
    cases: [{ id: "future", kind: "receipt", expectation: "valid", fixture: "producer-valid.json" }],
  };
  const report = runChangeConformance(value, new Map([["producer-valid.json", text("producer-valid.json")]]));
  assert.equal(report.cases[0]?.status, "unexecuted");
  assert.equal(report.cases[0]?.problems[0]?.code, "change-conformance.unexecuted");
});

test("#2180 the command prints both formats and returns 0 for the checked-in manifest", async () => {
  const json = capture();
  assert.equal(await conformanceCommand({ manifest: join(DIR, "independent-conformance.json"), format: "json" }, json.io), 0);
  assert.equal(json.errors.length, 0);
  assert.equal((JSON.parse(json.out[0]!) as { passed: boolean }).passed, true);
  const markdown = capture();
  assert.equal(await conformanceCommand({ manifest: join(DIR, "independent-conformance.json"), format: "markdown" }, markdown.io), 0);
  assert.match(markdown.out[0] ?? "", /Result: pass/u);
});

test("#2180 the command returns 1 for a failed independent case and 2 for an unusable manifest", async () => {
  const root = mkdtempSync(join(tmpdir(), "independent-conformance-command-"));
  try {
    const failing = join(root, "failing.json");
    writeFileSync(failing, JSON.stringify({ version: 1, cases: [{ id: "gone", kind: "producer", expectation: "valid", fixture: "gone.json" }] }));
    const failed = capture();
    assert.equal(await conformanceCommand({ manifest: failing, format: "json" }, failed.io), 1);
    assert.equal((JSON.parse(failed.out[0]!) as { passed: boolean }).passed, false);

    const broken = join(root, "broken.json");
    writeFileSync(broken, "not json");
    const unreadable = capture();
    assert.equal(await conformanceCommand({ manifest: broken, format: "json" }, unreadable.io), 2);
    assert.match(unreadable.errors[0] ?? "", /not valid JSON/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
