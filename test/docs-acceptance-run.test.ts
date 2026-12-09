/**
 * The Documentation Acceptance runtime: a manifest's checks resolve to the guide fences they name, the repository tests
 * that prove them run once each, and the outcomes fold into the versioned report. A failing test is an error at the
 * fence's line; a passing one adds nothing; and a block whose test did not run is `info`, so it is never shown as passed
 * without evidence.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { DocsAcceptanceManifest } from "../src/contracts/index.ts";
import {
  DOCS_ACCEPTANCE_FAILED_ID,
  DOCS_ACCEPTANCE_NO_REPORT_ID,
  DOCS_ACCEPTANCE_NOT_RUN_ID,
  docsAcceptanceDiagnostics,
} from "../src/docs-acceptance/diagnostics.ts";
import { parseDocsAcceptanceManifest } from "../src/docs-acceptance/manifest.ts";
import { reportOf, resolveChecks, runDocsAcceptance, type DocsAcceptanceTestOutcome } from "../src/docs-acceptance/run.ts";

const SITE = fileURLToPath(new URL("./fixtures/docs-acceptance/site/", import.meta.url));

function manifest(name: string): DocsAcceptanceManifest {
  const parsed = parseDocsAcceptanceManifest(JSON.parse(readFileSync(new URL(`./fixtures/docs-acceptance/manifests/${name}`, import.meta.url), "utf8")));
  assert.deepEqual(parsed.problems, []);
  assert.ok(parsed.manifest);
  return parsed.manifest;
}

test("the valid manifest resolves to both fences with the block's own spans", async () => {
  const resolved = await resolveChecks(SITE, manifest("valid.json"));
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.fences.map((fence) => fence.id), ["example-1", "example-2"]);
  assert.deepEqual(resolved.fences.map((fence) => fence.pos.line), [13, 22], "each fence keeps its own starting line");
});

test("a check that names a page or block with no fence is one positioned problem", async () => {
  const resolved = await resolveChecks(SITE, {
    version: 1,
    checks: [
      { page: "missing.md", id: "example-1", test: "test/a.test.ts" },
      { page: "install.md", id: "example-99", test: "test/a.test.ts" },
    ],
  });
  assert.deepEqual(resolved.fences, []);
  assert.deepEqual(resolved.problems.map((problem) => problem.code), ["docs-acceptance.unknown-page", "docs-acceptance.unknown-id"]);
  assert.deepEqual(resolved.problems.map((problem) => problem.path), ["/checks/0/page", "/checks/1/id"]);
});

test("one test proves several blocks and every block gets its own outcome", async () => {
  const resolved = await resolveChecks(SITE, manifest("valid.json"));
  const outcomes = new Map<string, DocsAcceptanceTestOutcome>([
    ["test/docs-command-check/acceptance.test.ts", { state: "failed", detail: "exit code 1: finding not found" }],
  ]);
  const report = reportOf(resolved.fences, outcomes);
  assert.deepEqual(report.checks.map((check) => check.id), ["example-1", "example-2"]);
  assert.deepEqual(report.checks.map((check) => check.state), ["failed", "failed"]);
  for (const check of report.checks) assert.equal(check.detail, "exit code 1: finding not found");
});

test("the runner is called once per distinct test file", async () => {
  const calls: string[] = [];
  const result = await runDocsAcceptance(SITE, manifest("valid.json"), {
    repoRoot: SITE,
    runner: (name) => {
      calls.push(name);
      return { state: "passed" };
    },
  });
  assert.deepEqual(calls, ["test/docs-command-check/acceptance.test.ts"], "one test, called once, for two fences");
  assert.ok(result.report);
  assert.deepEqual(result.report.checks.map((check) => check.state), ["passed", "passed"]);
});

test("a passing check adds no finding, a failure is an error at the fence, and a block with no result is info", async () => {
  const resolved = await resolveChecks(SITE, manifest("valid.json"));
  const outcomes = new Map<string, DocsAcceptanceTestOutcome>([
    ["test/docs-command-check/acceptance.test.ts", { state: "failed", detail: "exit code 1: finding not found" }],
  ]);
  const failing = reportOf(resolved.fences, outcomes);
  const diagnostics = await docsAcceptanceDiagnostics(SITE, manifest("valid.json"), failing);
  assert.equal(diagnostics.length, 2);
  for (const finding of diagnostics) {
    assert.equal(finding.id, DOCS_ACCEPTANCE_FAILED_ID);
    assert.equal(finding.severity, "error");
    assert.equal(finding.pos?.file, "install.md");
  }
  assert.deepEqual(diagnostics.map((finding) => finding.pos?.line), [13, 22]);

  const passed = reportOf(resolved.fences, new Map([["test/docs-command-check/acceptance.test.ts", { state: "passed" }]]));
  assert.deepEqual(await docsAcceptanceDiagnostics(SITE, manifest("valid.json"), passed), []);
});

test("a check with no result is an info finding, never a silent pass", async () => {
  const resolved = await resolveChecks(SITE, manifest("valid.json"));
  const empty = reportOf(resolved.fences, new Map());
  const diagnostics = await docsAcceptanceDiagnostics(SITE, manifest("valid.json"), empty);
  assert.deepEqual(diagnostics.map((finding) => finding.id), [DOCS_ACCEPTANCE_NOT_RUN_ID, DOCS_ACCEPTANCE_NOT_RUN_ID]);
  assert.deepEqual(diagnostics.map((finding) => finding.severity), ["info", "info"]);
  assert.match(diagnostics[0]?.message ?? "", /was not run/);
});

test("a report that omits a declared check names the missing test", async () => {
  const diagnostics = await docsAcceptanceDiagnostics(SITE, manifest("valid.json"), { version: 1, checks: [] });
  assert.deepEqual(diagnostics.map((finding) => finding.id), [DOCS_ACCEPTANCE_NOT_RUN_ID, DOCS_ACCEPTANCE_NOT_RUN_ID]);
  assert.match(diagnostics[0]?.message ?? "", /no result was reported for test\/docs-command-check\/acceptance\.test\.ts/);
});

test("a manifest with checks but no report is one info finding at the manifest, and no manifest is nothing", async () => {
  const diagnostics = await docsAcceptanceDiagnostics(SITE, manifest("valid.json"), undefined);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]?.id, DOCS_ACCEPTANCE_NO_REPORT_ID);
  assert.equal(diagnostics[0]?.severity, "info");
  assert.equal(diagnostics[0]?.pos?.file, "docs-acceptance.json");
  assert.deepEqual(await docsAcceptanceDiagnostics(SITE, undefined, undefined), []);
  assert.deepEqual(await docsAcceptanceDiagnostics(SITE, { version: 1, checks: [] }, undefined), []);
});
