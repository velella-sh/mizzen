/**
 * The Deterministic Output Certification contract (epic #2272, #2273, #2274): the fixtures are certified, not
 * trusted. A record's whole-output digest is recomputed from the files it publishes, its receipt from its canonical
 * bytes, and the report id from the report without it, so the test proves the document describes itself. The
 * environment matrix is allowed to differ; a changed byte is not. Every refusal is pinned to its JSON Pointer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DETERMINISM_CERTIFICATION_VERSION } from "../src/contracts/index.ts";
import type { DeterminismCertification, DeterminismCertificationInput } from "../src/contracts/determinism.ts";
import type { ReproducibilityBuild } from "../src/contracts/reproducibility.ts";
import { canonicalJson, sha256 } from "../src/data/lock.ts";
import { buildHashOf } from "../src/outputs/build-hash.ts";
import { createDeterminismCertification, determinismCertificationJson, determinismCertificationText } from "../src/reproduce/certification.ts";
import { parseReproduce } from "../src/cli/reproduce.ts";

interface Expected {
  readonly valid: {
    readonly verdict: string;
    readonly runs: readonly string[];
    readonly axes: Record<string, readonly string[]>;
    readonly differences: number;
    readonly reason: string;
  };
  readonly diverged: {
    readonly verdict: string;
    readonly first: { readonly run: string; readonly category: string; readonly path: string };
    readonly differences: number;
    readonly reason: string;
  };
  readonly invalid: readonly (readonly [string, string])[];
}

const FIXTURES = fileURLToPath(new URL("./fixtures/verified-change/determinism-certification/", import.meta.url));
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as unknown;
const expected = fixture("expected.json") as Expected;
const runsOf = (name: string): readonly ReproducibilityBuild[] => (fixture(name) as { runs: readonly ReproducibilityBuild[] }).runs;

/** The report with a case that must produce one; a refusal is a test failure with its problems attached. */
function reportOf(runs: readonly ReproducibilityBuild[]): DeterminismCertification {
  const result = createDeterminismCertification({ version: 1, runs });
  assert.deepEqual(result.problems, []);
  assert.ok(result.certification !== undefined);
  return result.certification;
}

test("the certification contract is version 1", () => {
  assert.equal(DETERMINISM_CERTIFICATION_VERSION, 1);
  assert.equal(reportOf(runsOf("input-valid.json")).version, 1);
});

test("three environment cells certify, and every record is verified on its own", () => {
  const runs = runsOf("input-valid.json");
  const report = reportOf(runs);
  assert.equal(report.verdict, expected.valid.verdict);
  assert.equal(report.reason, expected.valid.reason);
  assert.equal(report.first, undefined);
  assert.deepEqual(report.axes, expected.valid.axes);
  assert.deepEqual(report.runs.map((run) => run.id), expected.valid.runs);
  assert.equal(report.differences.length, expected.valid.differences);
  // Only the environment and the Node version differ, and every difference is one of them.
  for (const difference of report.differences) {
    assert.ok(difference.category === "environment" || (difference.category === "tools" && difference.path === "node"), canonicalJson(difference));
  }
  // A receipt is the hash of the record it names, and the whole-output digest is the hash of the file map.
  for (const run of runs) {
    const receipt = report.runs.find((entry) => entry.id === run.id);
    assert.ok(receipt !== undefined);
    assert.equal(receipt.receipt, sha256(canonicalJson(run)));
    assert.equal(receipt.outputs, buildHashOf(run.outputs.files));
    assert.equal(receipt.os, run.environment.os);
    assert.equal(receipt.node, run.tools.node);
    assert.equal(receipt.locale, run.environment.locale);
    assert.equal(receipt.timezone, run.environment.timezone);
  }
  // The id is the hash of the report without it, so a reader can recompute it.
  const { id, ...body } = report;
  assert.equal(id, sha256(canonicalJson(body)));

  const json = determinismCertificationJson(report);
  assert.ok(json.endsWith("\n") && !json.endsWith("\n\n"));
  assert.equal(determinismCertificationJson(report), json, "the JSON is deterministic");
  assert.deepEqual(JSON.parse(json), report);
  assert.match(determinismCertificationText(report), /^certified: /);

  // Input order changes nothing: runs are sorted by id.
  assert.equal(determinismCertificationJson(reportOf([...runs].reverse())), json);
});

test("a changed output file diverges, and the first difference is a blocking one", () => {
  const report = reportOf(runsOf("input-diverged.json"));
  assert.equal(report.verdict, expected.diverged.verdict);
  assert.equal(report.reason, expected.diverged.reason);
  assert.deepEqual({ run: report.first?.run, category: report.first?.category, path: report.first?.path }, expected.diverged.first);
  assert.equal(report.differences.length, expected.diverged.differences);
  const blocking = report.differences.filter((difference) => difference.category !== "environment" && !(difference.category === "tools" && difference.path === "node"));
  assert.deepEqual(blocking[0], report.first);
  assert.ok(report.differences.some((difference) => difference.category === "environment"), "the matrix stays visible");
  assert.match(determinismCertificationText(report), /^diverged: /);
});

test("every refusal is positioned at the value that is wrong", () => {
  const result = createDeterminismCertification(fixture("input-invalid.json") as unknown as DeterminismCertificationInput);
  assert.equal(result.certification, undefined);
  assert.deepEqual(result.problems.map((problem) => [problem.path, problem.code]), expected.invalid);
  for (const problem of result.problems) assert.ok(problem.message.length > 0);
});

test("an unknown field, a null input, a mismatched output digest, and a lone run are refused", () => {
  const runs = runsOf("input-valid.json");
  const unknown = createDeterminismCertification({ version: 1, runs, extra: true } as unknown as DeterminismCertificationInput);
  assert.deepEqual(unknown.problems.map((problem) => [problem.path, problem.code]), [["/extra", "determinism-certification.unknown-key"]]);

  const nullInput = createDeterminismCertification(null as unknown as DeterminismCertificationInput);
  assert.deepEqual(nullInput.problems.map((problem) => [problem.path, problem.code]), [["", "determinism-certification.version"]]);

  const notList = createDeterminismCertification({ version: 1, runs: "no" } as unknown as DeterminismCertificationInput);
  assert.deepEqual(notList.problems.map((problem) => [problem.path, problem.code]), [["/runs", "determinism-certification.type"]]);

  const badPathRun = { ...runs[0]!, id: "bad-path", outputs: { ...runs[0]!.outputs, files: { "C:/index.html": "a".repeat(64) } } };
  const badPath = createDeterminismCertification({ version: 1, runs: [badPathRun, ...runs.slice(1)] });
  assert.deepEqual(badPath.problems.map((problem) => [problem.path, problem.code]), [["/runs/0/outputs/files/C:/index.html", "determinism-certification.path"]]);

  const [first, ...rest] = runs;
  const tampered = { ...first!, outputs: { ...first!.outputs, hash: "0".repeat(64) } };
  const mismatch = createDeterminismCertification({ version: 1, runs: [tampered, ...rest] });
  assert.deepEqual(mismatch.problems.map((problem) => [problem.path, problem.code]), [[`/runs/0/outputs/hash`, "determinism-certification.outputs"]]);

  const lone = createDeterminismCertification({ version: 1, runs: [first!] });
  assert.deepEqual(lone.problems.map((problem) => [problem.path, problem.code]), [["/runs", "determinism-certification.runs"]]);
});

test("`mizzen reproduce --certify` parses every positional as a report", () => {
  const parsed = parseReproduce(["--certify", "linux.json", "darwin.json", "--format", "json"]);
  assert.ok("options" in parsed);
  assert.deepEqual(parsed.options.certify, ["linux.json", "darwin.json"]);
  assert.equal(parsed.options.format, "json");

  const late = parseReproduce(["linux.json", "--certify", "darwin.json"]);
  assert.ok("options" in late);
  assert.deepEqual(late.options.certify, ["linux.json", "darwin.json"]);

  assert.deepEqual(parseReproduce(["--certify", "linux.json"]), { error: "--certify needs at least two reports: mizzen reproduce --certify <report> <report>" });
  assert.deepEqual(parseReproduce(["--certify", "a.json", "b.json", "--recover"]), { error: "--certify cannot be combined with --rollback, --recover, or --cache-proof" });
  // The ordinary forms still parse as before.
  assert.deepEqual(parseReproduce(["report.json", "site"]), { options: { command: "reproduce", out: "dist", check: false, cacheProof: false, format: "text", manifest: "report.json", root: "site" } });
});

test("the release scope registers the epic's three work items", () => {
  const scope = JSON.parse(readFileSync(new URL("../release/scope.json", import.meta.url), "utf8")) as { features: readonly { id: string; epic: number; issue: number; release: string; test?: string; case?: string }[] };
  const entries = scope.features.filter((entry) => entry.id.startsWith("determinism-certification-"));
  assert.deepEqual(entries.map((entry) => [entry.id, entry.epic, entry.issue, entry.release]), [
    ["determinism-certification-1", 2272, 2273, "0.2.14"],
    ["determinism-certification-2", 2272, 2274, "0.2.14"],
    ["determinism-certification-3", 2272, 2275, "0.2.14"],
  ]);
  assert.equal(entries[0]?.test, "test/determinism-certification-spec.test.ts");
  assert.equal(entries[2]?.case, "acc-0214-determinism-certification");
});
