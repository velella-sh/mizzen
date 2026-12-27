/**
 * The final security review for 0.2.14 (#2256, #2258): one piece of evidence per reviewed area, each exercised rather
 * than asserted from a document. The threat model is read back through the public reader, the sandbox boundary is
 * probed on this host, the provider boundary is made to answer without a citation, an import is asked to write outside
 * its destination, and `npm audit` is measured against the committed budget. The release record lives in
 * `docs/release-security-0.2.14.md`.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { DependencyFootprintReport } from "../src/contracts/footprint.ts";
import { generateProject } from "../src/import/generate.ts";
import { readImportSource } from "../src/import/source.ts";
import { askDocs } from "../src/knowledge/ask.ts";
import { syncSearch, type SearchCredentials, type SearchTarget } from "../src/outputs/search-sync.ts";
import { checkDependencyFootprint, footprintFromNpm, readDependencyFootprintBudget } from "../src/runtime/footprint.ts";
import { sandboxEnforcementAvailable } from "../src/runtime/sandbox-enforcement.ts";
import { askFixture, fakeProvider } from "./agent-ops/ask-docs-fixture.ts";
import { withFakeHost, withSearchIndex, type FakeRequest } from "./search-runtime.ts";
import {
  SECURITY_BOUNDARY_ORDER,
  SECURITY_CHECK_ORDER,
  dependencyAuditCheck,
  parseSecurityReviewReport,
  sandboxChecks,
  serializeSecurityReviewReport,
  tarballFilesCheck,
  threatModelOf,
  uncitedRefusedCheck,
} from "../src/security/review.ts";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const CASE = "acc-0214-final-security-review";
const BIN = join(PACKAGE, "bin/mizzen.ts");
const THEME = join(PACKAGE, "fixtures/compat-0.2/theme");
const SITE = join(PACKAGE, "fixtures/compat-0.2.4/site");
const RELEASE_PRIVATE = "PRIVATE-CANARY-0214";
const RELEASE_BLOCK = "BLOCK-CANARY-0214";
const RELEASE_RECORD = "RECORD-CANARY-0214";
const RELEASE_SECRET = "synthetic-write-key-0214";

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

  const entry = (Array.isArray(pack) ? pack[0] : pack) as { files?: { path?: unknown }[] };
  const paths = (entry.files ?? []).flatMap((file) => (typeof file.path === "string" ? [file.path] : []));
  const tarball = tarballFilesCheck(paths);
  assert.equal(tarball.status, "passed", tarball.detail);
  assert.equal(tarball.inspected, report.pack.files);
});

/** Writes a small file tree under `root`. */
function releaseTree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** Every file under `root`, at any depth. */
function releaseFilesUnder(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(path);
    }
  };
  walk(root);
  return found;
}

/** Any file whose bytes contain one of the synthetic canaries. */
function releaseCanaries(root: string, needles: readonly string[]): string[] {
  const hits: string[] = [];
  for (const file of releaseFilesUnder(root)) {
    const text = readFileSync(file).toString("utf8");
    for (const needle of needles) if (text.includes(needle)) hits.push(`${relative(root, file)} contains ${needle}`);
  }
  return hits;
}

test("release security: a public build withholds a private page, record, and block from every output, including the twin and llms-full", () => {
  const parent = mkdtempSync(join(tmpdir(), "release-security-0214-"));
  try {
    const site = join(parent, "site");
    releaseTree(site, {
      "mizzen.yml": [
        "title: Security",
        "url: https://example.test",
        "collections:",
        "  notes:",
        "    source: _data/records.yml",
        "    permalink: /notes/{id}/",
        "    visibility: private",
        "",
      ].join("\n"),
      "index.md": `---\ntitle: Home\n---\n\n# Home\n\nPublic.\n\n:::private\n${RELEASE_BLOCK}\n:::\n`,
      "staff/plan.md": `---\ntitle: Plan\nvisibility: [staff]\n---\n\n# Plan\n\n${RELEASE_PRIVATE}\n`,
      "_data/records.yml": `- id: one\n  title: One\n  body: ${RELEASE_RECORD}\n`,
    });
    const out = join(parent, "out");
    const result = spawnSync(process.execPath, [BIN, "build", site, "--out", out, "--theme", THEME], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(out, "staff/plan/index.html")), false, "the private page was published");
    assert.equal(existsSync(join(out, "notes/one/index.html")), false, "the private record was published");
    assert.equal(readFileSync(join(out, "index.html"), "utf8").includes(RELEASE_BLOCK), false, "the private block reached the public HTML");
    assert.equal(readFileSync(join(out, "index.md"), "utf8").includes(RELEASE_BLOCK), false, "the private block reached the twin");
    assert.equal(readFileSync(join(out, "llms-full.txt"), "utf8").includes(RELEASE_BLOCK), false, "the private block reached llms-full");
    assert.deepEqual(releaseCanaries(out, [RELEASE_PRIVATE, RELEASE_RECORD, RELEASE_BLOCK]), []);
    console.log("release security: private page, record, and block canaries absent from the public build");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("release security: a remote MCP bind without a credential file is refused before it listens", () => {
  const result = spawnSync(
    process.execPath,
    [BIN, "mcp", SITE, "--theme", THEME, "--bind", "0.0.0.0", "--port", "7398"],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Refusing to bind 0\.0\.0\.0/);
  console.log("release security: an unauthenticated remote MCP bind is refused");
});

test("release security: a search sync receipt records counts and a digest but never the write credential", async () => {
  const credentials: SearchCredentials = { get: () => RELEASE_SECRET };
  const target: SearchTarget = { provider: "algolia", endpoint: "https://example.test", application: "APPID", index: "docs", credential: "KEY" };
  const answer = (request: FakeRequest): { body: string } =>
    request.path === "/1/indexes/docs/query" ? { body: '{"nbHits":2}' } : { body: '{"taskID":1}' };
  await withSearchIndex(async (index) => {
    await withFakeHost(answer, async (endpoint) => {
      const receipt = await syncSearch({ index, target: { ...target, endpoint }, credentials });
      assert.equal(receipt.outcome, "verified");
      assert.equal(receipt.verification?.matches, 2);
      assert.equal(typeof receipt.verification?.query, "string");
      assert.match(receipt.digest, /^[0-9a-f]{64}$/);
      assert.deepEqual(Object.keys(receipt.counts).sort(), ["added", "deleted", "unchanged", "updated"]);
      assert.ok(Object.values(receipt.counts).every((count) => Number.isInteger(count) && count >= 0));
      assert.equal(JSON.stringify(receipt).includes(RELEASE_SECRET), false);
      console.log(`release security: ${receipt.outcome} receipt carries its counts and digest but no write credential`);
    });
  });
});

test("release security: a provider answer with no citation is refused, so untrusted output cannot become a claim", async () => {
  const fixture = await askFixture();
  try {
    const { provider } = fakeProvider(() => ({ text: "uncited-provider-canary-0214", citations: [] }));
    const answer = await askDocs(fixture.index, provider, { query: "install command" });
    assert.equal(answer.status, "unknown");
    assert.equal(answer.reason, "unsupported-answer");
    assert.deepEqual(answer.citations, []);
    assert.equal(answer.answer.includes("uncited-provider-canary-0214"), false);
    console.log("release security: an uncited provider answer is refused as unsupported");
  } finally {
    fixture.cleanup();
  }
});
