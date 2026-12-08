/**
 * The Maintainability Gates acceptance scenario (#2190): over a small package written on disk, run the installed runner
 * twice and prove the epic's outcome — the four gates are decided from the tree and the budget, both runs write
 * byte-identical reports, and a tree that breaks a rule fails with the stable code and the line it sits on.
 *
 * `run` is the installed package's runner at `dist/gates/run.js`, passed in by the caller so the case imports nothing from
 * the checkout. The scenario builds four small trees, one per failure the epic names, so a passing run and a failing run
 * are both proven from the artifact a consumer installs.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Runs the installed runner in a package folder and returns its exit code and output. */
export type GateRunner = (root: string, args: readonly string[]) => { status: number; stdout: string; stderr: string };

/** What a case may use: its own temporary folder and the runner under test. */
export interface MaintainabilityContext {
  readonly dir: string;
  readonly run: GateRunner;
}

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A budget the scenario's trees are checked against: no recorded debt, so every rule is judged by its default. */
const BUDGET = {
  version: 1,
  boundary: { entryLayers: ["src/cli"], allowedEdges: [], allowedLeaks: [], allowedCycles: [] },
  complexity: { maxLines: 20, maxDepth: 3, exceptions: {} },
  coverage: { minLines: 0, minModuleLines: 0, minMeasuredLines: 1000, minFileLines: 0, exceptions: {} },
  dependencies: { runtime: [] },
};

/** Writes one package folder with a manifest, the budget, and `files`, and returns its path. */
function writePackage(dir: string, files: Readonly<Record<string, string>>): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "gates-scenario", dependencies: {} }, null, 2));
  tree(dir, { "maintenance/budget.json": JSON.stringify(BUDGET, null, 2), ...files });
  return dir;
}

export function acceptMaintainability({ dir, run }: MaintainabilityContext): string {
  // A clean tree passes every gate; two runs over it write byte-identical reports.
  const clean = writePackage(join(dir, "clean"), {
    "src/data/a.ts": 'import { b } from "./b.ts";\nexport const a = b;\n',
    "src/data/b.ts": "export const b = 1;\n",
    "src/cli/index.ts": 'import { a } from "../data/a.ts";\nexport const main = a;\n',
  });
  const report = join(dir, "clean-report.json");
  const first = run(clean, ["--write", report]);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const firstBytes = readFileSync(report, "utf8");
  const second = run(clean, ["--json"]);
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.equal(readFileSync(report, "utf8"), firstBytes, "the written report is the same bytes on a second run");
  assert.match(first.stdout, /ok boundary/);
  assert.match(first.stdout, /ok gates 0 finding/);

  // A boundary violation fails with its code and the import's line.
  const edge = writePackage(join(dir, "edge"), {
    "src/cli/index.ts": "export const main = 1;\n",
    "src/data/rows.ts": 'import { main } from "../cli/index.ts";\nexport const y = main;\n',
  });
  const edgeRun = run(edge, ["--json"]);
  assert.equal(edgeRun.status, 1, "an engine module importing a command layer fails");
  const edgeReport = JSON.parse(edgeRun.stdout) as { findings: { code: string; path: string; line?: number }[] };
  assert.deepEqual(edgeReport.findings.map((finding) => `${finding.code}@${finding.path}:${finding.line}`), ["maintenance.boundary-edge@src/data/rows.ts:1"]);

  // A value cycle fails with its code; the two modules are named in the message.
  const cycle = writePackage(join(dir, "cycle"), {
    "src/data/left.ts": 'import { right } from "./right.ts";\nexport const left = right;\n',
    "src/data/right.ts": 'import { left } from "./left.ts";\nexport const right = left;\n',
  });
  const cycleRun = run(cycle, ["--json"]);
  assert.equal(cycleRun.status, 1, "a value cycle fails");
  const cycleReport = JSON.parse(cycleRun.stdout) as { findings: { code: string; message: string }[] };
  assert.deepEqual(cycleReport.findings.map((finding) => finding.code), ["maintenance.cycle"]);
  assert.match(cycleReport.findings[0]!.message, /src\/data\/left\.ts -> src\/data\/right\.ts/);

  // A file over its line limit fails with its code; a pinned file passes.
  const long = Array.from({ length: 25 }, (_, index) => `export const v${index} = ${index};`).join("\n") + "\n";
  const big = writePackage(join(dir, "big"), { "src/data/long.ts": long });
  const bigRun = run(big, ["--json"]);
  assert.equal(bigRun.status, 1, "a file over its line limit fails");
  const bigReport = JSON.parse(bigRun.stdout) as { findings: { code: string; path: string }[] };
  assert.deepEqual(bigReport.findings.map((finding) => `${finding.code}@${finding.path}`), ["maintenance.file-lines@src/data/long.ts"]);
  tree(big, { "maintenance/budget.json": JSON.stringify({ ...BUDGET, complexity: { maxLines: 20, maxDepth: 3, exceptions: { "src/data/long.ts": { lines: 25 } } } }, null, 2) });
  assert.equal(run(big, []).status, 0, "a file pinned at its measured value passes");

  // A runtime import the budget does not allow fails with its line.
  const deps = writePackage(join(dir, "deps"), {
    "src/data/b.ts": 'import { parse } from "parse5";\nexport const b = parse;\n',
  });
  const depsRun = run(deps, ["--json"]);
  assert.equal(depsRun.status, 1, "a runtime import outside the budget fails");
  const depsReport = JSON.parse(depsRun.stdout) as { findings: { code: string; path: string; line?: number }[] };
  assert.deepEqual(depsReport.findings.map((finding) => `${finding.code}@${finding.path}:${finding.line}`), ["maintenance.runtime-import@src/data/b.ts:1"]);

  return "four gates on the installed runner: a clean tree and its recorded debt twice identical, a boundary edge, a cycle, an oversized file, and an undeclared runtime import each exit 1 with their code and line";
}
