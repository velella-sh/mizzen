/**
 * The Stability Candidate in Real Operations contract (#2289, #2290): version 1 of the check that ties a built folder
 * to its version 1 soak report, with positioned valid and invalid fixtures, every finding code, and a real
 * `mizzen verify --soak` run.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { SoakReport, StabilityCandidateFinding } from "../src/contracts/index.ts";
import { STABILITY_CANDIDATE_VERSION, SOAK_REPORT_VERSION } from "../src/contracts/version.ts";
import { parseArgs, main } from "../src/cli/index.ts";
import {
  checkStabilityCandidate,
  formatStabilityCandidateFinding,
  formatStabilityCandidateProblem,
  readStabilityCandidate,
} from "../src/cli/verify-soak.ts";
import type { VerifyResult } from "../src/cli/verify.ts";
import { buildHashOf, hashOf, MANIFEST_PATH } from "../src/outputs/build-hash.ts";
import { outputDigest, soakPasses } from "../src/soak/run.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/stability-candidate/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly passes?: boolean;
  readonly statuses?: readonly string[];
  readonly findingCodes?: readonly string[];
  readonly codes?: readonly string[];
  readonly paths?: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly scope: readonly string[];
  readonly cases: readonly ExpectedCase[];
};

function fixtureText(name: string): string {
  return readFileSync(join(DIR, name), "utf8");
}

function okVerify(build = "a".repeat(64)): VerifyResult {
  return { ok: true, dir: "dist", actual: build, expected: build, files: 1 };
}

test("the fixture set pins the candidate version and the scope it covers", () => {
  assert.equal(EXPECTED.version, STABILITY_CANDIDATE_VERSION);
  assert.equal(SOAK_REPORT_VERSION, 1);
  assert.deepEqual(EXPECTED.scope, ["real-sites", "continuous-builds"]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["valid", "skipped", "failed", "invalid"]);
});

test("valid and failed soak fixtures read with positioned candidate findings", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const read = readStabilityCandidate(fixtureText(entry.input), entry.input);
    assert.deepEqual(read.problems, [], `${entry.input} parsed with problems`);
    const report = read.report as SoakReport;
    assert.deepEqual(report.scenarios.map((scenario) => scenario.id), ["repeated-builds", "watch-session", "concurrent-gateway", "crash-recovery"]);
    assert.deepEqual(report.scenarios.map((scenario) => scenario.status), entry.statuses);
    assert.equal(soakPasses(report), entry.passes, `${entry.input}: passes`);
    const findings = checkStabilityCandidate(report, read.posOf, okVerify(), { digest: report.digest, files: 40 });
    assert.deepEqual(findings.map((finding) => finding.code), entry.findingCodes, `${entry.input}: findings`);
    for (const finding of findings) {
      assert.ok(finding.pos.line >= 1 && finding.pos.column >= 1, `${finding.code} is positioned`);
      assert.notEqual(finding.message.trim(), "", `${finding.code} has a message`);
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  const read = readStabilityCandidate(fixtureText(entry.input), entry.input);
  assert.equal(read.report, undefined, "a shape problem stops the report");
  assert.deepEqual(read.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(read.problems.map((problem) => problem.path), entry.paths);
  for (const problem of read.problems) {
    assert.equal(problem.pos.file, entry.input);
    assert.ok(problem.pos.line >= 1 && problem.pos.column >= 1, `${problem.path} has a line and column`);
    assert.ok(formatStabilityCandidateProblem(problem).includes(`${problem.code}`));
    assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
  }
});

test("a malformed report names the JSON error at its own line and column", () => {
  const read = readStabilityCandidate("{ not json\n", "broken.json");
  assert.equal(read.report, undefined);
  assert.equal(read.problems.length, 1);
  assert.equal(read.problems[0]?.code, "stability-candidate.json");
  assert.equal(read.problems[0]?.pos.file, "broken.json");
  assert.ok((read.problems[0]?.pos.line ?? 0) >= 1);
  assert.equal(read.posOf("/digest"), undefined);
});

test("a passed scenario with another digest and a built folder with another digest are both unrecorded regressions", () => {
  const read = readStabilityCandidate(fixtureText("report-valid.json"), "report.json");
  const report = read.report as SoakReport;
  const other = "b".repeat(64);

  const scenario = { ...report, scenarios: report.scenarios.map((item, index) => (index === 0 ? { ...item, digest: other } : item)) };
  const scenarioFindings = checkStabilityCandidate(scenario, read.posOf, okVerify(), { digest: report.digest, files: 40 });
  assert.deepEqual(scenarioFindings.map((finding) => finding.code), ["stability-candidate.scenario-digest"]);
  assert.equal(scenarioFindings[0]?.pos.line, 9, "the finding points at the scenario digest key");

  const buildFindings = checkStabilityCandidate(report, read.posOf, okVerify(), { digest: other, files: 40 });
  assert.deepEqual(buildFindings.map((finding) => finding.code), ["stability-candidate.digest"]);
  assert.equal(buildFindings[0]?.pos.file, "report.json");
  assert.match(formatStabilityCandidateFinding(buildFindings[0] as StabilityCandidateFinding), /^report\.json:\d+:\d+  stability-candidate\.digest: /);
});

test("every built-folder failure maps to a stable code and its source location", () => {
  const read = readStabilityCandidate(fixtureText("report-valid.json"), "report.json");
  const report = read.report as SoakReport;
  const cases: readonly [VerifyResult, string, string][] = [
    [{ ok: false, dir: "dist", actual: "", files: 0, failure: { kind: "folder", dir: "dist" } }, "stability-candidate.folder", "."],
    [{ ok: false, dir: "dist", actual: "a".repeat(64), files: 1, failure: { kind: "manifest", dir: "dist" } }, "stability-candidate.manifest", MANIFEST_PATH],
    [{ ok: false, dir: "dist", actual: "a".repeat(64), files: 1, failure: { kind: "record", dir: "dist" } }, "stability-candidate.manifest", MANIFEST_PATH],
    [{ ok: false, dir: "dist", actual: "a".repeat(64), files: 1, failure: { kind: "malformed", dir: "dist", reason: "not valid JSON" } }, "stability-candidate.manifest", MANIFEST_PATH],
    [{ ok: false, dir: "dist", actual: "a".repeat(64), files: 1, failure: { kind: "unsupported", path: "link", entry: "symlink" } }, "stability-candidate.file", "link"],
    [{ ok: false, dir: "dist", actual: "a".repeat(64), files: 1, failure: { kind: "file", path: "index.html", state: "changed" } }, "stability-candidate.file", "index.html"],
    [{ ok: false, dir: "dist", actual: "a".repeat(64), expected: "b".repeat(64), files: 1, failure: { kind: "hash", expected: "b".repeat(64), actual: "a".repeat(64) } }, "stability-candidate.hash", "."],
    [{ ok: false, dir: "dist", actual: "", files: 0 }, "stability-candidate.folder", "."],
  ];
  for (const [result, code, file] of cases) {
    const findings = checkStabilityCandidate(report, read.posOf, result);
    assert.deepEqual(findings.map((finding) => [finding.code, finding.pos.file, finding.pos.line, finding.pos.column]), [[code, file, 1, 1]]);
  }
});

test("the parser takes --soak on verify and refuses every option it cannot combine with", () => {
  const valid = parseArgs(["verify", "dist", "--soak", "soak.json"]);
  assert.ok("options" in valid && valid.options.command === "verify" && valid.options.soak === "soak.json");
  for (const args of [
    ["verify", "dist", "--soak", "soak.json", "--hash", "0".repeat(64)],
    ["verify", "dist", "--soak", "soak.json", "--runtime", "matrix.json"],
    ["verify", "dist", "--soak", "soak.json", "--validation", "report.json"],
    ["verify", "dist", "--soak", "soak.json", "--out", "out.json"],
    ["build", "--soak", "soak.json"],
  ]) {
    assert.equal("error" in parseArgs(args), true, args.join(" "));
  }
});

/** Writes one deterministic output folder with a valid manifest and returns its path and soak digest. */
async function outputFolder(parent: string): Promise<{ dir: string; digest: string }> {
  const dir = join(parent, "dist");
  mkdirSync(join(dir, ".mizzen"), { recursive: true });
  const content = "<html><body><h1>Home</h1></body></html>\n";
  writeFileSync(join(dir, "index.html"), content);
  const files = { "index.html": hashOf(content) };
  writeFileSync(join(dir, MANIFEST_PATH), `${JSON.stringify({ build: { hash: buildHashOf(files), files } }, null, 2)}\n`);
  const built = await outputDigest(dir);
  return { dir, digest: built.digest };
}

function soakReportText(digest: string): string {
  const scenario = (id: string, cycles: number): Record<string, unknown> => ({ id, status: "passed", cycles, digest, files: 1 });
  return `${JSON.stringify({
    version: 1,
    digest,
    scenarios: [scenario("repeated-builds", 2), scenario("watch-session", 2), scenario("concurrent-gateway", 4), scenario("crash-recovery", 2)],
  }, null, 2)}\n`;
}

async function runVerify(args: readonly string[]): Promise<{ status: number; logs: string; errors: string }> {
  const logs: string[] = [];
  const errors: string[] = [];
  const status = await main(["verify", ...args], {
    log: (message: string) => logs.push(message),
    error: (message: string) => errors.push(message),
  });
  return { status, logs: logs.join("\n"), errors: errors.join("\n") };
}

test("mizzen verify --soak passes a candidate build, and fails closed with codes and positions", async () => {
  const parent = mkdtempSync(join(tmpdir(), "stability-candidate-"));
  try {
    const { dir, digest } = await outputFolder(parent);
    const report = join(parent, "soak.json");
    writeFileSync(report, soakReportText(digest));

    const clean = await runVerify([dir, "--soak", report]);
    assert.equal(clean.status, 0, clean.errors);
    assert.match(clean.logs, new RegExp(`^ok: stability candidate: build [0-9a-f]{64} matches soak reference ${digest} over 4 scenarios \\(4 passed, 0 skipped\\)$`));

    const missing = await runVerify([dir, "--soak", join(parent, "missing.json")]);
    assert.equal(missing.status, 2);
    assert.match(missing.errors, /cannot read the soak report/);

    const malformed = join(parent, "malformed.json");
    writeFileSync(malformed, "{ nope\n");
    const broken = await runVerify([dir, "--soak", malformed]);
    assert.equal(broken.status, 2);
    assert.match(broken.errors, /malformed\.json:1:\d+  stability-candidate\.json: /);

    const invalid = join(parent, "invalid.json");
    writeFileSync(invalid, fixtureText("report-invalid.json"));
    const refused = await runVerify([dir, "--soak", invalid]);
    assert.equal(refused.status, 2);
    assert.match(refused.errors, /invalid\.json:\d+:\d+  soak\.unknown-key \/extra:/);
    assert.match(refused.errors, /soak\.version \/version: /);

    const failed = join(parent, "failed.json");
    writeFileSync(failed, fixtureText("report-failed.json"));
    const p1 = await runVerify([dir, "--soak", failed]);
    assert.equal(p1.status, 1);
    assert.match(p1.errors, /stability-candidate\.scenario: /);
    assert.match(p1.errors, /stability-candidate\.digest: /);

    const tampered = join(parent, "tampered.json");
    writeFileSync(tampered, soakReportText("b".repeat(64)));
    const unrecorded = await runVerify([dir, "--soak", tampered]);
    assert.equal(unrecorded.status, 1);
    assert.match(unrecorded.errors, /stability-candidate\.digest: /);

    writeFileSync(join(dir, "index.html"), "changed bytes\n");
    const changed = await runVerify([dir, "--soak", report]);
    assert.equal(changed.status, 1);
    assert.match(changed.errors, /index\.html:1:1  stability-candidate\.file: /);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the contract note and fixtures live under the package for the installed case", () => {
  assert.ok(existsSync(new URL("../docs/stability-candidate.md", import.meta.url)));
  assert.ok(existsSync(join(DIR, "expected.json")));
});
