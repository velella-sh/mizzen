/**
 * The API Stability and Deprecation runtime, exercised in process (#2177). The reader resolves a package's `exports`
 * subpaths through their declaration files, reads the checked-in schemas, and records the caller's command lines; two
 * snapshots of the same package are byte-identical, and a barrel re-export keeps the signature of the module that
 * declares it. The check refuses an unannounced removal or signature change, and passes one the baseline stability
 * document deprecated, replaced, and reached the removal version for.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkApiCompatibility, parseApiSnapshot, serializeApiSnapshot, snapshotPackage } from "../src/api/snapshot.ts";
import type { ApiEntry, ApiSnapshot } from "../src/contracts/api-snapshot.ts";
import type { StabilitySnapshot } from "../src/contracts/stability.ts";

/** A minimal snapshot of explicit entries, for the check branches. */
function snapshotOf(pkg: string, entries: readonly ApiEntry[]): ApiSnapshot {
  return { version: 1, package: pkg, entries };
}

/** A stability document from entries. */
function stabilityOf(pkg: string, entries: StabilitySnapshot["entries"]): StabilitySnapshot {
  return { version: 1, package: pkg, entries };
}

/** Writes a package with the given `exports` and declaration files, returning its folder. */
function writePackage(root: string, exports: Record<string, string>, files: Record<string, string>, schemas: readonly string[] = []): string {
  mkdirSync(join(root, "dist"), { recursive: true });
  mkdirSync(join(root, "schema"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify({ name: "@example/pkg", version: "1.2.0", type: "module", exports: Object.fromEntries(Object.entries(exports).map(([subpath, types]) => [subpath, { types, default: types.replace(/\.d\.ts$/, ".js") }])) }, null, 2)}\n`,
  );
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, "dist", path), text);
  for (const name of schemas) writeFileSync(join(root, "schema", name), '{"type":"object"}\n');
  return root;
}

test("#2177 snapshotPackage records subpaths, schemas, and commands, sorted and deterministically", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-snapshot-unit-"));
  try {
    writePackage(
      dir,
      { ".": "./dist/index.d.ts", "./tool": "./dist/tool.d.ts", "./package.json": "./package.json" },
      {
        "index.d.ts": 'export declare const version = "1.2.0";\nexport type Shape = { a: string };\n',
        "tool.d.ts": "export declare function run(input: Input, fast?: boolean): Output;\nexport declare const name: string;\n",
      },
      ["config.schema.json", "api-index.schema.json"],
    );
    const commands = [
      { phrase: "build", args: ["[dir]"] },
      { phrase: "doctor", args: [] },
    ];
    const first = snapshotPackage(dir, { commands });
    const second = snapshotPackage(dir, { commands });
    assert.equal(serializeApiSnapshot(first), serializeApiSnapshot(second), "two reads write identical bytes");
    assert.deepEqual(
      first.entries.map((entry) => `${entry.surface}:${entry.id}`),
      [
        "cli:build",
        "cli:doctor",
        "schema:api-index.schema",
        "schema:config.schema",
        "sdk:tool:name",
        "sdk:tool:run",
        "sdk:version",
      ],
      "sorted by surface then id, the `.` subpath unprefixed and the type-only export left out",
    );
    const run = first.entries.find((entry) => entry.id === "tool:run");
    assert.equal(run?.kind, "function");
    assert.equal(run?.signature, "function run(input:Input, fast?:boolean): Output");
    assert.equal(first.entries.find((entry) => entry.id === "version")?.signature, undefined, "an unannotated const carries no signature");
    assert.equal(first.entries.find((entry) => entry.id === "tool:name")?.signature, "const name: string");
    assert.equal(first.entries.find((entry) => entry.id === "doctor")?.signature, undefined, "an argument-less command carries no signature");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2177 a barrel re-export keeps the signature of the module that declares it", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-snapshot-barrel-"));
  try {
    writePackage(
      dir,
      { ".": "./dist/index.d.ts" },
      {
        "index.d.ts": 'export { readSnapshot, writeSnapshot } from "./ops.ts";\nexport declare const local = 1;\n',
        "ops.d.ts": "export declare function readSnapshot(name: string): Snapshot;\nexport declare function writeSnapshot(name: string, value: string): void;\n",
      },
    );
    const entries = snapshotPackage(dir, { commands: [] }).entries;
    assert.deepEqual(entries.map((entry) => `${entry.surface}:${entry.id}`), ["sdk:local", "sdk:readSnapshot", "sdk:writeSnapshot"]);
    assert.equal(entries.find((entry) => entry.id === "readSnapshot")?.signature, "function readSnapshot(name:string): Snapshot");
    assert.equal(entries.find((entry) => entry.id === "writeSnapshot")?.signature, "function writeSnapshot(name:string, value:string): void");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2177 a removal or a changed signature passes only when the baseline announced it at its removal version", () => {
  const baseline = snapshotOf("0.2.11", [
    { surface: "cli", id: "doctor", kind: "command", signature: "[dir]" },
    { surface: "sdk", id: "readSnapshot", kind: "function", signature: "function readSnapshot(name:string): Snapshot" },
    { surface: "sdk", id: "legacy", kind: "function", signature: "function legacy(): void" },
  ]);

  // An active entry removed: unannounced.
  const removedActive = checkApiCompatibility(baseline, snapshotOf("0.3.0", [baseline.entries[0]!, baseline.entries[2]!]), stabilityOf("0.2.11", baseline.entries.map((entry) => ({ surface: entry.surface, id: entry.id, state: "active" }))));
  assert.equal(removedActive.passed, false);
  assert.deepEqual(removedActive.problems.map((problem) => [problem.path, problem.code]), [["/entries/1", "api.unannounced-breaking"]]);

  // A changed signature on an active entry: unannounced.
  const changedSignature = checkApiCompatibility(
    baseline,
    snapshotOf("0.3.0", [
      baseline.entries[0]!,
      { surface: "sdk", id: "readSnapshot", kind: "function", signature: "function readSnapshot(name:string, options:ReadOptions): Snapshot" },
      baseline.entries[2]!,
    ]),
    stabilityOf("0.2.11", baseline.entries.map((entry) => ({ surface: entry.surface, id: entry.id, state: "active" }))),
  );
  assert.deepEqual(changedSignature.problems.map((problem) => [problem.path, problem.code]), [["/entries/1", "api.unannounced-breaking"]]);

  // The announced export removed at its removal version: allowed.
  const announced = checkApiCompatibility(
    baseline,
    snapshotOf("0.3.0", [baseline.entries[0]!, baseline.entries[1]!]),
    stabilityOf("0.2.11", [
      { surface: "cli", id: "doctor", state: "active" },
      { surface: "sdk", id: "readSnapshot", state: "active" },
      { surface: "sdk", id: "legacy", state: "deprecated", replacement: "readSnapshot", removeIn: "0.3.0" },
    ]),
  );
  assert.equal(announced.passed, true);
  assert.deepEqual(announced.changes, [{ surface: "sdk", id: "legacy", change: "removed", breaking: true, announced: true, path: "/entries/2" }]);

  // The same removal before its version: early.
  const early = checkApiCompatibility(
    baseline,
    snapshotOf("0.2.12", [baseline.entries[0]!, baseline.entries[1]!]),
    stabilityOf("0.2.11", [
      { surface: "cli", id: "doctor", state: "active" },
      { surface: "sdk", id: "readSnapshot", state: "active" },
      { surface: "sdk", id: "legacy", state: "deprecated", replacement: "readSnapshot", removeIn: "0.3.0" },
    ]),
  );
  assert.deepEqual(early.problems.map((problem) => problem.code), ["api.early-removal"]);
});

test("#2177 a removal of a deprecated entry with no replacement is refused", () => {
  const baseline = snapshotOf("0.2.11", [{ surface: "schema", id: "old", kind: "schema" }]);
  const report = checkApiCompatibility(baseline, snapshotOf("0.3.0", []), stabilityOf("0.2.11", [{ surface: "schema", id: "old", state: "deprecated" }]));
  assert.deepEqual(report.problems.map((problem) => problem.code), ["api.missing-replacement"]);
});

test("#2177 an addition is compatible in any release", () => {
  const baseline = snapshotOf("0.2.11", [{ surface: "cli", id: "build", kind: "command" }]);
  const report = checkApiCompatibility(baseline, snapshotOf("0.2.12", [baseline.entries[0]!, { surface: "cli", id: "verify", kind: "command" }]), stabilityOf("0.2.11", []));
  assert.equal(report.passed, true);
  assert.deepEqual(report.changes, [{ surface: "cli", id: "verify", change: "added", breaking: false, announced: true, path: "/entries/1" }]);
});

test("#2177 the reader refuses a duplicate identity and an unknown key on an otherwise valid document", () => {
  const duplicate = { version: 1, package: "0.2.11", entries: [{ surface: "cli", id: "x", kind: "command" }, { surface: "cli", id: "x", kind: "command" }] };
  assert.deepEqual(parseApiSnapshot(duplicate).problems.map((problem) => [problem.path, problem.code]), [["/entries/1", "api.duplicate-entry"]]);
  const unknown = { version: 1, package: "0.2.11", entries: [{ surface: "cli", id: "x", kind: "command", extra: 1 }] };
  assert.deepEqual(parseApiSnapshot(unknown).problems.map((problem) => [problem.path, problem.code]), [["/entries/0/extra", "api.unknown-key"]]);
});
