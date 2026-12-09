/**
 * `acc-0212-api-freeze` on the installed artifact (#2178): the package is compiled into a temporary folder, then a
 * clean project outside the repository imports the compiled `dist/api/snapshot.js` — never the source — and runs the
 * epic's public entry points. Two snapshots of the same package are byte-identical, the compatible candidate reports
 * exactly its checked-in deprecation and addition, and the breaking, early, changed-signature, and missing-replacement
 * candidates each fail with the code and position the contract names, joined with the checked-in stability document.
 * The scenario runs twice and must give byte-identical results.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as ApiModule from "../../src/api/snapshot.ts";
import type * as Contracts from "../../src/contracts/index.ts";
import type { ApiReport, ApiSnapshot } from "../../src/contracts/api-snapshot.ts";
import type { StabilitySnapshot } from "../../src/contracts/stability.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/verified-change/api-snapshot/", import.meta.url));

let installed: string;
let api: typeof ApiModule;
let contracts: typeof Contracts;

/** Reads one checked-in document. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURE, name), "utf8")) as T;
}

/** A fixture that must parse to a snapshot. */
function snapshot(name: string): ApiSnapshot {
  const parsed = api.parseApiSnapshot(fixture(name));
  assert.deepEqual(parsed.problems, [], `${name} parses`);
  assert.ok(parsed.snapshot !== undefined);
  return parsed.snapshot;
}

/** The baseline stability document the report is joined with. */
function stability(): StabilitySnapshot {
  return fixture("stability-0.2.11.json");
}

before(async () => {
  installed = mkdtempSync(join(tmpdir(), "api-snapshot-package-"));
  execFileSync(
    process.execPath,
    [join(PACKAGE, "node_modules", "typescript", "bin", "tsc"), "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(installed, "dist")],
    { cwd: PACKAGE, stdio: "pipe", timeout: 300_000 },
  );
  writeFileSync(join(installed, "package.json"), '{"type":"module"}\n');
  api = (await import(pathToFileURL(join(installed, "dist", "api", "snapshot.js")).href)) as typeof ApiModule;
  contracts = (await import(pathToFileURL(join(installed, "dist", "contracts", "index.js")).href)) as typeof Contracts;
});

after(() => rmSync(installed, { recursive: true, force: true }));

test("acc-0212-api-freeze: the installed package exposes the snapshot version and parses the fixtures", () => {
  assert.equal(contracts.API_SNAPSHOT_VERSION, 1);
  const baseline = snapshot("baseline-0.2.11.json");
  assert.equal(baseline.version, 1);
  assert.deepEqual(api.serializeApiSnapshot(baseline), readFileSync(join(FIXTURE, "baseline-0.2.11.json"), "utf8"), "a parsed snapshot serializes to its own bytes");
});

test("acc-0212-api-freeze: the installed package returns the checked-in compatible report twice", () => {
  const report = api.checkApiCompatibility(snapshot("baseline-0.2.11.json"), snapshot("candidate-compatible.json"), stability());
  assert.deepEqual(report, fixture<ApiReport>("expected-compatible.json"));
  assert.deepEqual(api.checkApiCompatibility(snapshot("baseline-0.2.11.json"), snapshot("candidate-compatible.json"), stability()), report, "two runs give the same report");
  assert.equal(report.passed, true);
});

test("acc-0212-api-freeze: the installed package refuses every unannounced break at its baseline position", () => {
  const expected = new Map(
    (fixture<{ cases: { id: string; codes: readonly string[]; paths: readonly string[]; passed?: boolean }[] }>("expected.json")).cases.map((entry) => [entry.id, entry]),
  );
  const baseline = snapshot("baseline-0.2.11.json");
  for (const id of ["announced", "breaking", "early", "changed", "missing-replacement"]) {
    const entry = expected.get(id)!;
    const report = api.checkApiCompatibility(baseline, snapshot(`candidate-${id}.json`), stability());
    assert.equal(report.passed, entry.passed, `${id}: passed`);
    assert.deepEqual(report.problems.map((problem) => problem.code), entry.codes, `${id}: codes`);
    assert.deepEqual(report.problems.map((problem) => problem.path), entry.paths, `${id}: paths`);
  }
});

test("acc-0212-api-freeze: the installed package snapshots a real package deterministically and round-trips", () => {
  // A minimal package the case controls: one subpath, a declaration module, and a schema.
  const pkg = join(installed, "pkg");
  mkdirSync(join(pkg, "dist"), { recursive: true });
  mkdirSync(join(pkg, "schema"), { recursive: true });
  writeFileSync(
    join(pkg, "package.json"),
    `${JSON.stringify({
      name: "@example/frozen",
      version: "1.2.0",
      type: "module",
      exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" }, "./tool": { types: "./dist/tool.d.ts", default: "./dist/tool.js" } },
    }, null, 2)}\n`,
  );
  writeFileSync(join(pkg, "dist", "index.d.ts"), 'export declare const version = "1.2.0";\n');
  writeFileSync(join(pkg, "dist", "tool.d.ts"), "export declare function run(input: Input): Output;\n");
  writeFileSync(join(pkg, "schema", "config.schema.json"), '{"type":"object"}\n');

  const commands = [{ phrase: "build", args: ["[dir]"] }, { phrase: "doctor", args: [] }];
  const first = api.serializeApiSnapshot(api.snapshotPackage(pkg, { commands }));
  const second = api.serializeApiSnapshot(api.snapshotPackage(pkg, { commands }));
  assert.equal(second, first, "two snapshots of the same package write identical bytes");

  const parsed = api.parseApiSnapshot(JSON.parse(first)).snapshot as ApiSnapshot;
  const ids = parsed.entries.map((entry) => `${entry.surface}:${entry.id}`);
  assert.deepEqual(ids, [
    "cli:build",
    "cli:doctor",
    "schema:config.schema",
    "sdk:tool:run",
    "sdk:version",
  ]);
  const run = parsed.entries.find((entry) => entry.id === "tool:run");
  assert.equal(run?.signature, "function run(input:Input): Output");
});
