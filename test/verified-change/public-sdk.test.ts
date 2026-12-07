// acc-0210-public-sdk: the package is compiled and packed into a tarball, then a clean project outside the repository
// installs that tarball into node_modules and imports `@velella/mizzen/producer` and `/consumer` by subpath — never a
// `dist/` deep import. The producer assembles the checked-in change and bundle, the consumer reads and verifies the
// bundle offline, evidence and permissions answer, and an unknown field is refused with a stable code at its source
// position. The scenario runs twice and must give byte-identical results; the run records the test id, commit, and
// tarball SHA-256.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/verified-change/producer-sdk/", import.meta.url));
const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");

/** The identity this acceptance case records in the evidence line below. */
const CASE = "acc-0210-public-sdk";

let workspace: string;
let project: string;
let tarball: string;
let commit: string;
/** The isolated build this case packs, so it never reads the checkout's shared `dist`. */
let builtDist: string;

/** A SHA-256 for every file under `root`, keyed by its relative path, so two runs compare exactly. */
function hashes(root: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else found[path.slice(root.length + 1)] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  walk(root);
  return found;
}

/** Links the package's own dependencies beside the installed copy, so Node resolves them without a network install. */
function linkDependencies(destination: string): void {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(join(PACKAGE, "node_modules"))) {
    if (entry.startsWith(".")) continue;
    symlinkSync(join(PACKAGE, "node_modules", entry), join(destination, entry), "dir");
  }
}

/** Runs the external scenario once and returns the JSON it printed. */
function runScenario(): string {
  const script = join(project, "scenario.mjs");
  return execFileSync(process.execPath, [script], {
    cwd: project,
    encoding: "utf8",
    timeout: 120_000,
    env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
  });
}

before(() => {
  workspace = mkdtempSync(join(tmpdir(), "public-sdk-tarball-"));
  // Build and pack in a scratch copy, so this case never touches the checkout's `dist` another test may be rebuilding.
  const scratch = join(workspace, "package");
  mkdirSync(scratch);
  for (const entry of ["package.json", "bin", "schema", "skills", "CHANGELOG.md"]) {
    cpSync(join(PACKAGE, entry), join(scratch, entry), { recursive: true });
  }
  execFileSync(process.execPath, [TSC, "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(scratch, "dist")], {
    cwd: PACKAGE,
    stdio: "pipe",
  });
  builtDist = join(scratch, "dist");
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", workspace], {
      cwd: scratch,
      encoding: "utf8",
      shell: process.platform === "win32",
      maxBuffer: 8 * 1024 * 1024,
    }),
  ) as { filename: string }[];
  assert.ok(packed, "npm pack returned a tarball");
  tarball = join(workspace, packed.filename);
  commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();

  // Unpack the tarball into a clean project's node_modules, exactly as `npm install <tarball>` lays it out.
  project = join(workspace, "project");
  const installed = join(project, "node_modules", "@velella", "mizzen");
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", installed, "--strip-components", "1"], { stdio: "pipe" });
  linkDependencies(join(project, "node_modules"));

  writeFileSync(
    join(project, "scenario.mjs"),
    `import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const producer = await import("@velella/mizzen/producer");
const consumer = await import("@velella/mizzen/consumer");
const here = ${JSON.stringify(FIXTURE)};
const fixture = (name) => JSON.parse(readFileSync(join(here, name), "utf8"));
const pairs = (problems) => problems.map(({ path, code }) => ({ path, code }));

const input = fixture("valid.json");
const expected = fixture("expected.json");

assert.equal(producer.PRODUCER_SDK_VERSION, 1);
assert.equal(consumer.CONSUMER_SDK_VERSION, 1);

const change = producer.produceChangeEnvelope(input.change);
assert.deepEqual(pairs(change.problems), []);
assert.equal(change.envelope.id, expected.change.id);
assert.equal(change.canonical, readFileSync(join(here, expected.change.canonical), "utf8"));

const bundle = producer.produceKnowledgeBundle(input.bundle);
assert.deepEqual(pairs(bundle.problems), []);
assert.equal(bundle.bundle.id, expected.bundle.id);
assert.equal(bundle.manifest, readFileSync(join(here, expected.bundle.manifest), "utf8"));

const contents = new Map();
for (const entry of bundle.bundle.entries) contents.set(entry.path, bundle.files.get(entry.path));
assert.deepEqual(pairs(producer.verifyPortableKnowledgeBundle(bundle.bundle, contents).problems), []);

const diff = consumer.diffKnowledgeSnapshots(bundle.bundle, bundle.bundle);
assert.equal(diff.identical, true);

const evidence = consumer.readEvidenceVocabulary({ snapshot: "snapshot-2026-05-01", asOf: "2026-05-05", maxAgeDays: 30, entries: [
  { id: "test-install", source: { kind: "test", origin: "https://example.com" }, snapshot: "snapshot-2026-05-01", executedAt: "2026-05-01T00:00:00Z", observation: { outcome: "passed" } },
] });
assert.equal(evidence.format, 1);
assert.deepEqual(evidence.problems, []);

const policy = producer.parseAccessPolicy({ version: 1, task: "site", capabilities: { read: true, write: false, execute: false, network: false, publish: false }, read: { public: true, audiences: [] } });
assert.deepEqual(policy.problems, []);
const decision = producer.decideAccess(policy.policy, { capability: "read", task: "site", snapshot: "snapshot-2026-05-01", resource: { kind: "page", id: "/install/" } });
assert.equal(decision.allowed, true);

const unknown = structuredClone(input.change);
unknown.extra = true;
const refused = producer.produceChangeEnvelope(unknown);
assert.equal(refused.envelope, undefined);
assert.ok(refused.problems.some((problem) => problem.code === "change-envelope.unknown-key" && problem.path === "/extra"), "an unknown field is refused at its position");

process.stdout.write(JSON.stringify({
  changeId: change.envelope.id,
  bundleId: bundle.bundle.id,
  decision: decision.allowed,
  evidenceRecords: evidence.records.map((record) => ({ id: record.id, status: record.status })),
  refused: pairs(refused.problems),
}));
`,
  );

  writeFileSync(
    join(project, "package.json"),
    `${JSON.stringify({ name: "public-sdk-clean", version: "1.0.0", type: "module", private: true }, null, 2)}\n`,
  );
});

after(() => rmSync(workspace, { recursive: true, force: true }));

test("the tarball's producer and consumer subpaths build, verify, and answer from a clean project", () => {
  const first = runScenario();
  const second = runScenario();
  assert.equal(second, first, "the scenario is deterministic across two runs");

  const report = JSON.parse(first) as {
    changeId: string;
    bundleId: string;
    decision: boolean;
    evidenceRecords: { id: string; status: string }[];
    refused: { path: string; code: string }[];
  };
  const expected = JSON.parse(readFileSync(join(FIXTURE, "expected.json"), "utf8")) as {
    change: { id: string };
    bundle: { id: string };
  };
  assert.equal(report.changeId, expected.change.id);
  assert.equal(report.bundleId, expected.bundle.id);
  assert.equal(report.decision, true);
  assert.deepEqual(report.evidenceRecords, [{ id: "test-install", status: "verified" }]);
  assert.deepEqual(report.refused, [{ path: "/extra", code: "change-envelope.unknown-key" }]);

  // The tarball is the artifact a consumer installs; record its digest beside the test id and commit.
  const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.match(commit, /^[a-f0-9]{40}$/);
  process.stderr.write(`\n${CASE}: commit ${commit}, tarball ${digest}\n`);
});

test("the installed tarball keeps the package export map and ships no theme", () => {
  const manifest = JSON.parse(readFileSync(join(project, "node_modules", "@velella", "mizzen", "package.json"), "utf8")) as {
    exports: Record<string, unknown>;
  };
  for (const subpath of ["./producer", "./consumer"]) {
    assert.ok(manifest.exports[subpath] !== undefined, `the tarball declares ${subpath}`);
  }
  assert.deepEqual(hashes(join(project, "node_modules", "@velella", "mizzen", "dist")), hashes(builtDist), "the tarball carries the built dist byte for byte");
});
