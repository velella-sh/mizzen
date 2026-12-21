/**
 * The Comprehensive Security Review contract (#2157, #2167), checked against the fixtures the implementation, the doctor
 * check, and the installed case read. A passing report names every asset and boundary and every check that passed; a
 * report with a `failed` check is one `mizzen doctor` exits `1` on. The valid fixtures are also validated against the
 * published JSON schema, so a schema the package ships and a reader it checks agree. The invalid fixture pins one
 * positioned problem for every shape this version refuses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { SECURITY_REVIEW_VERSION } from "../src/contracts/version.ts";
import type { SecurityReviewReport } from "../src/contracts/security-review.ts";
import {
  SECURITY_ASSET_ORDER,
  SECURITY_BOUNDARY_ORDER,
  SECURITY_CHECK_ORDER,
  formatSecurityReview,
  parseSecurityReviewReport,
  securityReviewPasses,
  serializeSecurityReviewReport,
  threatModelOf,
} from "../src/security/review.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/security-review/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly passes: boolean;
  readonly failed?: readonly string[];
  readonly skipped?: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly checks: readonly string[];
  readonly assets: readonly string[];
  readonly boundaries: readonly string[];
  readonly cases: readonly ExpectedCase[];
  readonly invalid: { readonly input: string; readonly codes: readonly string[]; readonly paths: readonly string[] };
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version, the assets, the boundaries, and the checks this release writes", () => {
  assert.equal(EXPECTED.version, SECURITY_REVIEW_VERSION);
  assert.deepEqual(EXPECTED.checks, [...SECURITY_CHECK_ORDER]);
  assert.deepEqual(EXPECTED.assets, [...SECURITY_ASSET_ORDER]);
  assert.deepEqual(EXPECTED.boundaries, [...SECURITY_BOUNDARY_ORDER]);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["ok", "skipped", "failed"]);
  // The canonical threat model is the one the fixtures carry, so a page and the code cannot disagree on the promise.
  const model = threatModelOf();
  const ok = fixture("report-ok.json") as { threatModel: unknown };
  assert.deepEqual(ok.threatModel, model);
});

test("the published schema accepts the valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/security-review.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture(EXPECTED.invalid.input)), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases) {
    const parsed = parseSecurityReviewReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as SecurityReviewReport;
    assert.deepEqual(report.checks.map((check) => check.id), [...SECURITY_CHECK_ORDER], `${entry.input}: every check, in order`);
    assert.deepEqual(report.threatModel.assets.map((asset) => asset.id), [...SECURITY_ASSET_ORDER], `${entry.input}: assets`);
    assert.deepEqual(report.threatModel.boundaries.map((boundary) => boundary.id), [...SECURITY_BOUNDARY_ORDER], `${entry.input}: boundaries`);
    assert.equal(securityReviewPasses(report), entry.passes, `${entry.input}: passes`);
    assert.deepEqual(report.checks.filter((check) => check.status === "failed").map((check) => check.id), entry.failed ?? [], `${entry.input}: failed`);
    assert.deepEqual(report.checks.filter((check) => check.status === "skipped").map((check) => check.id), entry.skipped ?? [], `${entry.input}: skipped`);
    // A check that did not pass names what was observed; a failed check that points somewhere names a position.
    for (const check of report.checks) {
      if (check.status === "failed" || check.status === "skipped" || check.status === "not-applicable") {
        assert.notEqual((check.detail ?? "").trim(), "", `${entry.input}: ${check.id} names what happened`);
      }
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseSecurityReviewReport(fixture(EXPECTED.invalid.input));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  assert.deepEqual(parsed.problems.map((problem) => problem.code), EXPECTED.invalid.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), EXPECTED.invalid.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid report to bend one field at a time. */
function validReport(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DIR, "report-ok.json"), "utf8")) as Record<string, unknown>;
}

test("the reader refuses an unknown check, a duplicate check, and a missing check", () => {
  const unknown = validReport();
  (unknown["checks"] as { id: string }[])[1]!.id = "time-travel";
  assert.ok(parseSecurityReviewReport(unknown).problems.some((problem) => problem.code === "security-review.check" && problem.path === "/checks/1/id"));

  const duplicate = validReport();
  (duplicate["checks"] as { id: string }[])[1]!.id = "tarball-files";
  assert.ok(parseSecurityReviewReport(duplicate).problems.some((problem) => problem.code === "security-review.duplicate-check"));

  const missing = validReport();
  (missing["checks"] as unknown[]).pop();
  assert.ok(parseSecurityReviewReport(missing).problems.some((problem) => problem.code === "security-review.missing-check"));

  // A value that is not an object at all is one problem on the document.
  assert.deepEqual(parseSecurityReviewReport(null).problems.map((problem) => problem.code), ["security-review.type"]);
  assert.equal(parseSecurityReviewReport([]).problems[0]!.path, "");

  // A `checks` field that is not a list is one problem at `/checks`.
  const notAList = { ...validReport(), checks: "nope" };
  const problems = parseSecurityReviewReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["security-review.type"]);
  assert.equal(problems[0]!.path, "/checks");
});

test("a report serializes to the same bytes its fixture holds, so the CLI writes what this test reads", () => {
  for (const entry of EXPECTED.cases) {
    const report = parseSecurityReviewReport(fixture(entry.input)).report as SecurityReviewReport;
    const text = readFileSync(join(DIR, entry.input), "utf8");
    assert.equal(serializeSecurityReviewReport(report), text, `${entry.input} is already canonical`);
    assert.equal(text.endsWith("\n"), true, `${entry.input} ends with one line feed`);
    assert.equal(text.includes("/Users/"), false, `${entry.input} names no machine path`);
  }
});

test("the text form names the counts and every check that did not pass", () => {
  const ok = parseSecurityReviewReport(fixture("report-ok.json")).report as SecurityReviewReport;
  assert.match(formatSecurityReview(ok), /9 checks, 9 passed, 0 failed, 0 skipped, 0 not applicable/);

  const failed = parseSecurityReviewReport(fixture("report-failed.json")).report as SecurityReviewReport;
  assert.equal(securityReviewPasses(failed), false);
  assert.match(formatSecurityReview(failed), /failed: no-credential \(leak\/index\.html carries a live credential\)/);
});

test("the tarball check refuses a package that ships a test, fixture, or secret file", async () => {
  const { tarballFilesCheck } = await import("../src/security/review.ts");
  assert.equal(tarballFilesCheck(undefined).status, "not-applicable");
  const clean = tarballFilesCheck(["dist/index.js", "bin/mizzen.js", "schema/config.schema.json", "CHANGELOG.md"]);
  assert.equal(clean.status, "passed");
  assert.equal(clean.inspected, 4);
  for (const leaked of [["test/a.test.ts"], ["fixtures/x.json"], ["coverage/lcov.info"], [".github/ci.yml"], ["node_modules/x/index.js"], [".env"], ["dist/key.pem"]]) {
    const check = tarballFilesCheck(leaked);
    assert.equal(check.status, "failed", `${leaked.join(",")} should fail`);
    assert.match(check.detail ?? "", /ships/);
  }
});

test("the output scans catch a live credential and this machine's folder, and ignore a placeholder path", async () => {
  const { scanForCredentials, scanForMachinePaths, readPublished } = await import("../src/security/review.ts");
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "sec-scan-"));
  try {
    mkdirSync(join(dir, "a"), { recursive: true });
    writeFileSync(join(dir, "a/index.html"), "<p>ok</p>");
    writeFileSync(join(dir, "b.txt"), `key npm_${"z".repeat(36)}`);
    const files = await readPublished(dir);
    assert.deepEqual(files.map((file) => file.path), ["a/index.html", "b.txt"]);
    assert.deepEqual(scanForCredentials(files).map((hit) => hit.file), ["b.txt"]);

    // A machine path is found against an explicit needle; a documentation placeholder is not this machine's folder.
    writeFileSync(join(dir, "a/index.html"), "home /secret/place/notes");
    const after = await readPublished(dir);
    assert.deepEqual(scanForMachinePaths(after, ["/secret/place/"]).map((hit) => hit.file), ["a/index.html"]);
    assert.deepEqual(scanForMachinePaths(after, []), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the dependency audit fails only when the measured tree is over its committed budget", async () => {
  const { dependencyAuditCheck } = await import("../src/security/review.ts");
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  const pack = { files: 1, bytes: 1, unpackedBytes: 1, groups: [{ path: "(root)", files: 1, bytes: 1 }] };
  const budget = { audit: { max: counts }, pack: { maxFiles: 1, maxBytes: 1, maxUnpackedBytes: 1, required: ["(root)"], allowed: ["(root)"] } };
  const clean = { version: 1 as const, audit: { counts, advisories: [] }, pack };
  assert.equal(dependencyAuditCheck(undefined, budget).status, "not-applicable");
  assert.equal(dependencyAuditCheck(clean, undefined).status, "not-applicable");
  assert.equal(dependencyAuditCheck(clean, budget).status, "passed");

  const advisory = { name: "left-pad", severity: "high" as const, range: "< 1.0.0", direct: true, via: ["left-pad"] };
  const vulnerable = { ...clean, audit: { counts: { ...counts, high: 1, total: 1 }, advisories: [advisory] } };
  const failed = dependencyAuditCheck(vulnerable, budget);
  assert.equal(failed.status, "failed");
  assert.equal(failed.pos?.file, "package-lock.json");
  assert.match(failed.detail ?? "", /1 high advisories, but the budget allows 0/);
});

test("readSecurityReview names an unreadable or non-JSON file instead of throwing", async () => {
  const { readSecurityReview } = await import("../src/security/review.ts");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "sec-read-"));
  try {
    assert.equal((await readSecurityReview(join(dir, "absent.json"))).problems[0]!.code, "security-review.unreadable");
    writeFileSync(join(dir, "broken.json"), "{ not json");
    assert.equal((await readSecurityReview(join(dir, "broken.json"))).problems[0]!.code, "security-review.json");
    writeFileSync(join(dir, "ok.json"), readFileSync(join(DIR, "report-ok.json")));
    assert.deepEqual((await readSecurityReview(join(dir, "ok.json"))).problems, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
