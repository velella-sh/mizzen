/**
 * The `acc-0214-determinism-certification` acceptance case (#2275): the epic's public entry point,
 * `mizzen reproduce --certify`, run twice from the installed tarball over the checked-in environment matrix.
 *
 * Each run of the matrix is written as the build report `mizzen reproduce` reads, so the case exercises the real CLI
 * path: three environment cells (operating system, Node version, locale, time zone) certify, a changed output file
 * diverges on the first blocking difference, and a record whose whole-output digest is not its file map is refused
 * with its stable code and JSON Pointer. The scenario returns one line a verified-change test matches, and that test
 * records the test identifier, the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseContext } from "./cases.ts";

type Document = Record<string, any>;

const FIXTURES = fileURLToPath(new URL("../../test/fixtures/verified-change/determinism-certification/", import.meta.url));

function fixture(name: string): Document {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as Document;
}

/**
 * Writes one fixture's runs as build reports under `dir`, one file per run named by its id, and returns their paths.
 * The record is the report's comparable part; the rule sections are empty because the certification never reads them.
 */
function writeReports(dir: string, name: string): string[] {
  mkdirSync(dir, { recursive: true });
  const paths: string[] = [];
  for (const run of fixture(name).runs as Document[]) {
    const report = {
      format: 1,
      categories: ["inputs", "config", "tools", "environment", "outputs"],
      inputs: run.inputs,
      config: { ...run.config, rules: { defaults: [], redirects: {}, outputs: {}, collections: {}, feeds: [], calendars: [] } },
      tools: run.tools,
      environment: run.environment,
      outputs: run.outputs,
    };
    const path = join(dir, `${run.id as string}.json`);
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
    paths.push(path);
  }
  return paths;
}

export function acceptDeterminismCertification({ mizzen, dir }: CaseContext): string {
  const valid = writeReports(join(dir, "valid"), "input-valid.json");
  const command = ["reproduce", "--certify", ...valid, "--format", "json"];
  const first = mizzen(command, dir);
  const second = mizzen(command, dir);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  assert.equal(first.stdout, second.stdout, "the certification is deterministic");
  const report = JSON.parse(first.stdout) as Document;
  assert.equal(report.format, "mizzen-determinism-certification");
  assert.equal(report.verdict, "certified");
  assert.deepEqual(report.axes.os, ["darwin-arm64", "linux-x64", "win32-x64"]);
  assert.deepEqual(report.axes.node, ["22.21.0", "24.5.0"]);
  assert.equal((report.differences as Document[]).length, 7);

  const diverged = writeReports(join(dir, "diverged"), "input-diverged.json");
  const divergent = mizzen(["reproduce", "--certify", ...diverged, "--format", "json"], dir);
  const divergentAgain = mizzen(["reproduce", "--certify", ...diverged, "--format", "json"], dir);
  assert.equal(divergent.status, 1, divergent.stderr || divergent.stdout);
  assert.equal(divergent.stdout, divergentAgain.stdout, "the divergence is deterministic");
  const refused = JSON.parse(divergent.stdout) as Document;
  assert.equal(refused.verdict, "diverged");
  assert.deepEqual(
    { run: refused.first.run, category: refused.first.category, path: refused.first.path },
    { run: "win32-node22-utc", category: "outputs", path: "assets/site.css" },
  );

  // A record that is a valid build report but does not describe itself: its whole-output digest is not its file map.
  const tampered = join(dir, "tampered.json");
  const original = JSON.parse(readFileSync(valid[0]!, "utf8")) as Document;
  writeFileSync(tampered, `${JSON.stringify({ ...original, outputs: { ...original.outputs, hash: "0".repeat(64) } }, null, 2)}\n`);
  const bad = mizzen(["reproduce", "--certify", valid[0]!, tampered, "--format", "json"], dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr || bad.stdout, /\/runs\/1\/outputs\/hash: determinism-certification\.outputs:/);

  return `determinism certified from the installed package: ${(report.runs as Document[]).length} environment cells read twice, a changed output diverges, and a mismatched record keeps its positioned code`;
}
