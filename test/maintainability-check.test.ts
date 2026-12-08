/**
 * The Maintainability Gates over a real tree (#2189): each gate is driven from a small generated package, so every rule the
 * budget enforces is proven against a tree that breaks it and passes a tree that does not. Then the gates run over this
 * checkout against its committed budget, and the same input must give a byte-identical report twice, so the result is
 * deterministic.
 *
 * The four gates are the epic's outcome: module boundaries (an engine module may not import a command layer, the contracts
 * seam may import only contract types, and no new import cycle), file complexity, line coverage, and runtime dependencies.
 * Each failing rule carries a stable code and the source line it sits on, so a failure points at the file and line.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { MaintainabilityBudget } from "../src/contracts/gates.ts";
import { boundaryFindings, complexityFindings, coverageFindings, coverageOf, dependencyFindings, readTree, sourceFiles, valueCycles } from "../src/gates/analyze.ts";
import { readMaintainabilityBudget } from "../src/runtime/gates.ts";
import { runCli, runGates } from "../src/gates/run.ts";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const BUDGET = join(PACKAGE, "maintenance/budget.json");

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** The committed budget, read the way the gate reads it. */
function budget(): MaintainabilityBudget {
  const parsed = readMaintainabilityBudget(JSON.parse(readFileSync(BUDGET, "utf8")));
  assert.deepEqual(parsed.problems, []);
  return parsed.budget!;
}

/** A budget with no recorded debt, so a generated tree is judged by the defaults alone. */
function cleanBudget(overrides: Partial<MaintainabilityBudget> = {}): MaintainabilityBudget {
  return {
    version: 1,
    boundary: { entryLayers: ["src/cli"], allowedEdges: [], allowedLeaks: [], allowedCycles: [] },
    complexity: { maxLines: 20, maxDepth: 3, exceptions: {} },
    coverage: { minLines: 95, minModuleLines: 85, minMeasuredLines: 1, minFileLines: 80, exceptions: {} },
    dependencies: { runtime: ["yaml"] },
    ...overrides,
  };
}

/** The manifest a generated package ships. */
const manifest = { dependencies: { yaml: "^2.0.0" } };

test("the boundary gate fails an engine module that imports a command layer, at the import's line", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-boundary-"));
  try {
    tree(root, {
      "src/cli/index.ts": "export const main = 1;\n",
      "src/data/rows.ts": 'import { x } from "yaml";\nimport { main } from "../cli/index.ts";\nexport const y = main;\n',
    });
    const files = sourceFiles(root);
    const findings = boundaryFindings(files, cleanBudget(), readTree(root, files));
    assert.deepEqual(findings.map((finding) => ({ code: finding.code, path: finding.path, line: finding.line })), [
      { code: "maintenance.boundary-edge", path: "src/data/rows.ts", line: 2 },
    ]);
    assert.match(findings[0]!.message, /imports the entry layer src\/cli/);

    // A command layer may import the engine: the rule is one-way. (Only the boundary gate is asserted here; importing
    // down and back would be a cycle, which a separate case proves.)
    tree(root, {
      "src/cli/index.ts": 'import { y } from "../data/rows.ts";\nexport const main = y;\n',
      "src/data/rows.ts": "export const y = 1;\n",
    });
    const withEngine = sourceFiles(root);
    assert.deepEqual(boundaryFindings(withEngine, cleanBudget(), readTree(root, withEngine)), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the boundary gate fails a contracts file that imports outside the seam", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-contracts-"));
  try {
    tree(root, {
      "src/import/accuracy.ts": "export const ok = 1;\n",
      "src/contracts/report.ts": 'import type { x } from "../import/accuracy.ts";\nexport interface Report { readonly a: typeof x }\n',
      "src/contracts/source.ts": "export interface Source { readonly line: number }\n",
      "src/contracts/index.ts": 'import type { Source } from "./source.ts";\nexport type { Source };\n',
    });
    const files = sourceFiles(root);
    const findings = boundaryFindings(files, cleanBudget(), readTree(root, files));
    assert.deepEqual(findings.map((finding) => `${finding.code}@${finding.path}:${finding.line}`), ["maintenance.contracts-leak@src/contracts/report.ts:1"]);

    // Recording the leak in the budget makes it pass, but a new one still fails.
    const pinned = cleanBudget({ boundary: { entryLayers: ["src/cli"], allowedEdges: [], allowedCycles: [], allowedLeaks: [{ from: "src/contracts/report.ts", to: "src/import/accuracy.ts" }] } });
    assert.deepEqual(boundaryFindings(files, pinned, readTree(root, files)), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the boundary gate fails a new value cycle and reads a type-only cycle as no cycle", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-cycle-"));
  try {
    tree(root, {
      "src/data/left.ts": 'import { right } from "./right.ts";\nexport const left = right;\n',
      "src/data/right.ts": 'import { left } from "./left.ts";\nexport const right = left;\n',
    });
    const files = sourceFiles(root);
    const built = readTree(root, files);
    assert.deepEqual(valueCycles(built), [["src/data/left.ts", "src/data/right.ts"]]);
    const findings = boundaryFindings(files, cleanBudget(), built);
    assert.deepEqual(findings.map((finding) => finding.code), ["maintenance.cycle"]);
    assert.match(findings[0]!.message, /src\/data\/left\.ts -> src\/data\/right\.ts/);

    // A cycle made only of type imports is erased at runtime, so it is not a value cycle.
    tree(root, {
      "src/data/left.ts": 'import type { Right } from "./right.ts";\nexport type Left = Right;\n',
      "src/data/right.ts": 'import type { Left } from "./left.ts";\nexport type Right = Left;\n',
    });
    const typed = sourceFiles(root);
    assert.deepEqual(valueCycles(readTree(root, typed)), []);
    assert.deepEqual(boundaryFindings(typed, cleanBudget(), readTree(root, typed)), []);

    // The committed budget may record a cycle; a different one still fails.
    tree(root, {
      "src/data/left.ts": 'import { right } from "./right.ts";\nexport const left = right;\n',
      "src/data/right.ts": 'import { left } from "./left.ts";\nexport const right = left;\n',
    });
    const cyclic = sourceFiles(root);
    const allowed = cleanBudget({ boundary: { entryLayers: ["src/cli"], allowedEdges: [], allowedLeaks: [], allowedCycles: [["src/data/left.ts", "src/data/right.ts"]] } });
    assert.deepEqual(boundaryFindings(cyclic, allowed, readTree(root, cyclic)), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the complexity gate fails a file over its line or depth limit, unless it is pinned", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-complexity-"));
  try {
    const long = Array.from({ length: 25 }, (_, index) => `export const v${index} = ${index};`).join("\n") + "\n";
    const deep = `export function f() {\n${Array.from({ length: 6 }, (_, index) => `${"  ".repeat(index + 1)}if (v${index}) {`).join("\n")}\n${"  ".repeat(1)}return 1;\n${Array.from({ length: 6 }, () => "}").join("\n")}\n}\n`;
    tree(root, { "src/data/long.ts": long, "src/data/deep.ts": deep });
    const files = sourceFiles(root);
    const built = readTree(root, files);
    assert.ok(built.get("src/data/long.ts")!.lines > 20, "the long file is over the default");
    assert.ok(built.get("src/data/deep.ts")!.depth > 3, "the deep file is over the default");
    const findings = complexityFindings(files, cleanBudget(), built);
    assert.deepEqual(findings.map((finding) => `${finding.code}@${finding.path}`), [
      "maintenance.file-depth@src/data/deep.ts",
      "maintenance.file-lines@src/data/long.ts",
    ]);

    // Pinning both files at their measured value makes them pass.
    const pinned = cleanBudget({
      complexity: {
        maxLines: 20,
        maxDepth: 3,
        exceptions: { "src/data/long.ts": { lines: built.get("src/data/long.ts")!.lines }, "src/data/deep.ts": { depth: built.get("src/data/deep.ts")!.depth } },
      },
    });
    assert.deepEqual(complexityFindings(files, pinned, built), []);

    // Comments and string bodies do not count as lines or as depth.
    tree(root, { "src/data/quiet.ts": `${"/** one line */".repeat(30)}\nexport const big = "{{{{{{{{{{";\n` });
    const quiet = readTree(root, ["src/data/quiet.ts"]);
    assert.ok(quiet.get("src/data/quiet.ts")!.lines <= 2, "a comment run is not a line run");
    assert.equal(quiet.get("src/data/quiet.ts")!.depth, 0, "braces inside a string do not nest");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the coverage gate fails the tree, a module, and a large file below their floors, unless pinned", () => {
  const lcov = [
    "SF:src/data/big.ts", "LF:200", "LH:100", "end_of_record",
    "SF:src/data/small.ts", "LF:10", "LH:10", "end_of_record",
    "SF:src/contracts/types.ts", "LF:200", "LH:200", "end_of_record",
    "SF:test/helper.ts", "LF:200", "LH:0", "end_of_record",
  ].join("\n");
  const coverage = coverageOf(lcov);
  const findings = coverageFindings(coverage, cleanBudget());
  // Overall is 310/610, the data module is 110/210, and only the large file is judged per file.
  assert.deepEqual(findings.map((finding) => `${finding.code}@${finding.path}`), [
    "maintenance.coverage-total@coverage",
    "maintenance.coverage-module@src/data",
    "maintenance.coverage-file@src/data/big.ts",
  ]);
  assert.match(findings[2]!.message, /50\.0% line coverage over 200 lines/);

  // A tree that meets every floor passes; a file pinned at its measured value passes even under the floor.
  const passing = cleanBudget({ coverage: { minLines: 50, minModuleLines: 50, minMeasuredLines: 100, minFileLines: 80, exceptions: { "src/data/big.ts": { lines: 50 } } } });
  assert.deepEqual(coverageFindings(coverage, passing), []);

  // A test file is never judged by the coverage gate.
  assert.equal(coverageFindings(coverageOf("SF:test/helper.ts\nLF:200\nLH:0\nend_of_record"), cleanBudget({ coverage: { minLines: 0, minModuleLines: 0, minMeasuredLines: 0, minFileLines: 100, exceptions: {} } })).length, 0);
});

test("the dependency gate fails a runtime import outside the budget and a dependency the budget does not name", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-deps-"));
  try {
    tree(root, {
      "src/data/a.ts": 'import { yaml } from "yaml";\nimport type { T } from "preact";\nexport const a = yaml;\n',
      "src/data/b.ts": 'import { readFileSync } from "node:fs";\nimport { parse } from "parse5";\nexport const b = parse(readFileSync);\n',
    });
    const files = sourceFiles(root);
    const findings = dependencyFindings(manifest, cleanBudget(), readTree(root, files));
    // `preact` is type-only, so it is not a runtime dependency; `parse5` is.
    assert.deepEqual(findings.map((finding) => `${finding.code}@${finding.path}:${finding.line}`), ["maintenance.runtime-import@src/data/b.ts:2"]);
    assert.match(findings[0]!.message, /imports `parse5` at runtime/);

    // A declared dependency the budget does not name is a finding, so a new dependency cannot slip in unused.
    tree(root, { "src/data/a.ts": "export const a = 1;\n", "src/data/b.ts": "export const b = 1;\n" });
    const undeclared = dependencyFindings({ dependencies: { yaml: "^2.0.0", pagefind: "^1.0.0" } }, cleanBudget(), readTree(root, sourceFiles(root)));
    assert.deepEqual(undeclared.map((finding) => `${finding.code}@${finding.path}`), ["maintenance.undeclared-budget@package.json"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the gate script passes this checkout against its committed budget, and prints a report twice identically", () => {
  const first = { out: "", err: "" };
  const second = { out: "", err: "" };
  const capture = (sink: { out: string; err: string }) => ({
    out: (text: string) => (sink.out += text),
    err: (text: string) => (sink.err += text),
  });
  assert.equal(runGates({ root: PACKAGE, budget: BUDGET, json: true, ...capture(first) }), 0, first.err);
  assert.equal(runGates({ root: PACKAGE, budget: BUDGET, json: true, ...capture(second) }), 0, second.err);
  assert.equal(first.out, second.out, "two runs over the same tree give the same bytes");
  const report = JSON.parse(first.out) as { findings: unknown[]; gates: { id: string; status: string }[] };
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.gates.map((gate) => gate.id), ["boundary", "complexity", "coverage", "dependencies"]);
  assert.deepEqual(report.gates.map((gate) => gate.status), ["ok", "ok", "skipped", "ok"], "a run without lcov skips coverage rather than passing it");
});

test("the gate script fails on a finding, writes the report, and appends to a summary", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-script-"));
  try {
    tree(root, {
      "package.json": JSON.stringify({ name: "fixture", dependencies: {} }),
      "maintenance/budget.json": JSON.stringify(cleanBudget({ dependencies: { runtime: [] } })),
      "src/cli/index.ts": "export const main = 1;\n",
      "src/data/rows.ts": 'import { main } from "../cli/index.ts";\nexport const y = main;\n',
    });
    const report = join(root, "report.json");
    const summary = join(root, "summary.md");
    // The folder is the package root, and its budget and outputs are named under it.
    assert.equal(runCli([root, "--budget", "maintenance/budget.json", "--write", report, "--summary", summary], root), 1);
    const written = JSON.parse(readFileSync(report, "utf8")) as { findings: { code: string }[] };
    assert.deepEqual(written.findings.map((finding) => finding.code), ["maintenance.boundary-edge"]);
    assert.match(readFileSync(summary, "utf8"), /^fail gates 1 finding\(s\)\n$/);

    // An unknown option is a usage error, not a silent pass.
    assert.equal(runCli(["--nope"], root), 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
