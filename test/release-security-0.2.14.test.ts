/**
 * The final security review for 0.2.14 (#2256, #2258): one piece of evidence per reviewed area, each exercised rather
 * than asserted from a document. The threat model is read back through the public reader, the sandbox boundary is
 * probed on this host, the provider boundary is made to answer without a citation, an import is asked to write outside
 * its destination, and `npm audit` is measured against the committed budget. The release record lives in
 * `docs/release-security-0.2.14.md`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { DependencyFootprintReport } from "../src/contracts/footprint.ts";
import { generateProject } from "../src/import/generate.ts";
import { readImportSource } from "../src/import/source.ts";
import { checkDependencyFootprint, footprintFromNpm, readDependencyFootprintBudget } from "../src/runtime/footprint.ts";
import { sandboxEnforcementAvailable } from "../src/runtime/sandbox-enforcement.ts";
import {
  SECURITY_BOUNDARY_ORDER,
  SECURITY_CHECK_ORDER,
  dependencyAuditCheck,
  parseSecurityReviewReport,
  sandboxChecks,
  serializeSecurityReviewReport,
  threatModelOf,
  uncitedRefusedCheck,
} from "../src/security/review.ts";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const CASE = "acc-0214-final-security-review";

/** Runs a command in the checkout and returns its stdout. */
function run(command: string, args: readonly string[]): string {
  return execFileSync(command, args, { cwd: PACKAGE, encoding: "utf8", stdio: "pipe", timeout: 300_000 });
}

test(`${CASE}: the threat model names every asset and boundary, and every guarded check is known`, () => {
  const model = threatModelOf();
  assert.deepEqual(model.assets.map((asset) => asset.id), ["published-bytes", "private-content", "credentials", "host-filesystem", "host-network"]);
  assert.deepEqual(model.boundaries.map((boundary) => boundary.id), [...SECURITY_BOUNDARY_ORDER]);
  const known = new Set(SECURITY_CHECK_ORDER);
  for (const asset of model.assets) assert.notEqual(asset.promise.trim(), "", `${asset.id} promises something`);
  for (const boundary of model.boundaries) {
    assert.notEqual(boundary.untrusted.trim(), "", `${boundary.id} names its untrusted side`);
    assert.ok(boundary.checks.length > 0, `${boundary.id} is guarded`);
    assert.equal(new Set(boundary.checks).size, boundary.checks.length, `${boundary.id} names no check twice`);
    for (const id of boundary.checks) assert.ok(known.has(id), `${boundary.id} names the known check ${id}`);
  }
  assert.deepEqual(model.boundaries.find((boundary) => boundary.id === "untrusted-dependency")?.checks, ["tarball-files", "dependency-audit"]);

  // The model a release writes is the model a consumer reads back: canonical bytes, no problem.
  const text = serializeSecurityReviewReport({ threatModel: model, checks: SECURITY_CHECK_ORDER.map((id) => ({ id, status: "passed" as const })) });
  const parsed = parseSecurityReviewReport(JSON.parse(text));
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.report?.threatModel, model);
});

test(`${CASE}: the sandbox boundary is probed on this host, never assumed`, () => {
  const [filesystem, network] = sandboxChecks();
  assert.equal(filesystem.id, "sandbox-filesystem");
  assert.equal(network.id, "sandbox-network");
  // The claim and the host must agree: a host that cannot confine writes never gets a passed filesystem check.
  assert.equal(filesystem.status, sandboxEnforcementAvailable() ? "passed" : "skipped");
  if (filesystem.status === "skipped") assert.notEqual(filesystem.detail?.trim() ?? "", "");
  assert.ok(network.status === "passed" || network.status === "skipped");
  if (network.status === "skipped") assert.notEqual(network.detail?.trim() ?? "", "");
  // macOS confines both through sandbox-exec; the probe reports it rather than trusting the platform name.
  if (process.platform === "darwin" && sandboxEnforcementAvailable()) assert.deepEqual([filesystem.status, network.status], ["passed", "passed"]);
});

test(`${CASE}: an uncited provider answer is refused`, async () => {
  const check = await uncitedRefusedCheck();
  assert.equal(check.status, "passed", check.detail);
});

test(`${CASE}: an import mapping cannot write outside its destination`, () => {
  const source = mkdtempSync(join(tmpdir(), "final-security-source-"));
  const parent = mkdtempSync(join(tmpdir(), "final-security-destination-"));
  try {
    mkdirSync(join(source, "guide"), { recursive: true });
    writeFileSync(join(source, "guide/intro.md"), "# Intro\n");
    const out = join(parent, "out");
    mkdirSync(out);
    const result = generateProject({
      source: readImportSource(source),
      destination: out,
      mappings: [{ source: "guide/intro.md", kind: "content", destination: "../../escape.md" }],
      pages: [{ source: "guide/intro.md", destination: "guide/intro.md", contents: "# Intro\n" }],
      assets: [],
      config: { contents: "title: Import\n" },
    });
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.diagnostics.map((finding) => finding.id), ["import.invalid-destination"]);
    assert.equal(result.diagnostics[0]!.pos?.file, "guide/intro.md");
    assert.deepEqual(readdirSync(parent), ["out"], "nothing was written beside the destination");
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test(`${CASE}: npm audit stays within the committed dependency budget`, () => {
  const audit = JSON.parse(run("npm", ["audit", "--json"])) as unknown;
  const pack = JSON.parse(run("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"])) as unknown;
  const parsed = footprintFromNpm(audit, pack);
  assert.deepEqual(parsed.problems, []);
  const report = parsed.report as DependencyFootprintReport;

  const read = readDependencyFootprintBudget(JSON.parse(readFileSync(join(PACKAGE, "footprint/budget.json"), "utf8")));
  assert.deepEqual(read.problems, []);
  const budget = read.budget!;
  const findings = checkDependencyFootprint(report, budget).findings;
  assert.deepEqual(findings.filter((finding) => finding.code.startsWith("footprint.audit")), [], "an audit overage is listed by `npm run footprint`");
  assert.equal(dependencyAuditCheck(report, budget).status, "passed");
});
