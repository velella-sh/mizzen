/**
 * The four maintainability gates, each a pure function of the tree and the budget (`0212-maintenance-gates`).
 *
 * A gate reads files and returns findings; it writes nothing and runs no build. The command in `scripts/gates.ts` hands it
 * a root, a budget, and — for coverage — a parsed `lcov` report, so the same analysis runs in CI, in a test, and against an
 * installed package. Every finding names a stable code and, where it can, the exact source line, so a failure points a
 * reader at the file and line instead of a wall of assertion output.
 *
 * The rules are deliberately few and each is checkable by hand:
 *
 * - **boundary.** No module under a non-entry layer imports an entry layer (`src/cli`, `src/mcp`, `src/agent-cli`, …): a
 *   command layer reaches down into the engine, never the reverse. No `src/contracts/` file imports anything outside
 *   `src/contracts/`. No import cycle exists except the ones version 1 records.
 * - **complexity.** No file holds more than the budget's non-blank lines, nests braces deeper than the budget's depth,
 *   unless it is pinned at its recorded value.
 * - **coverage.** Overall, per-module, and per-large-file line coverage stays at or above the budget's floors, with the
 *   files pinned below them at their recorded value.
 * - **dependencies.** A non-type import from shipped code names only a declared runtime dependency, or a `node:` builtin.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type {
  MaintainabilityBudget,
  MaintainabilityFinding,
} from "../contracts/gates.ts";
import { shapeOf, packageOf, type ImportEdge } from "./scan.ts";
import { orderFindings } from "../runtime/gates.ts";

/** Every source file under `folder`, package-relative and sorted, with the extensions the engine ships. */
export function sourceFiles(root: string, folder = "src"): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx") || entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) {
        found.push(relative(root, path).split(sep).join("/"));
      }
    }
  };
  const base = join(root, folder);
  try {
    walk(base);
  } catch {
    return [];
  }
  return found.sort();
}

/** The layer of a package-relative path: its first two segments for `src/<area>/…`, else its first segment. */
export function layerOf(path: string): string {
  const segments = path.split("/");
  return segments[0] === "src" && segments.length > 2 ? `src/${segments[1]}` : segments[0] ?? path;
}

/** The module of a `src/<module>/…` path: `src/<module>`, or `src` for a file directly under it. */
export function moduleOf(path: string): string {
  const segments = path.split("/");
  return segments[0] === "src" && segments.length > 2 ? `src/${segments[1]}` : "src";
}

/** Every import edge of `path`, resolved to a package-relative target when it is relative and exists. */
interface ResolvedEdge {
  readonly edge: ImportEdge;
  readonly from: string;
  /** The package-relative target, when the specifier is relative; the raw specifier otherwise. */
  readonly target: string;
  readonly relative: boolean;
}

/** Reads every file once, so the four gates share one pass. */
export function readTree(root: string, files: readonly string[]): Map<string, { text: string; imports: ResolvedEdge[]; lines: number; depth: number }> {
  const tree = new Map<string, { text: string; imports: ResolvedEdge[]; lines: number; depth: number }>();
  const known = new Set(files);
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    const shape = shapeOf(text);
    const imports: ResolvedEdge[] = shape.imports.map((edge) => {
      if (!edge.specifier.startsWith(".")) return { edge, from: file, target: edge.specifier, relative: false };
      const raw = relative(root, resolve(root, dirname(file), edge.specifier)).split(sep).join("/");
      // A relative specifier that names a folder's `index.ts` or omits an extension still names real code; resolve it.
      return { edge, from: file, target: resolveCandidate(raw, known) ?? raw, relative: true };
    });
    tree.set(file, { text, imports, lines: shape.lines, depth: shape.depth });
  }
  return tree;
}

/** The nearest real file a relative specifier names: itself, plus `.ts`, `.tsx`, `.js`, or a folder's `index.ts`. */
function resolveCandidate(target: string, known: ReadonlySet<string>): string | undefined {
  const candidates = [target, `${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.mjs`, `${target}/index.ts`, `${target}/index.js`];
  return candidates.find((candidate) => known.has(candidate));
}

/** What the boundary gate found: an entry-edge, a contracts leak, or a new cycle, each at the import it starts on. */
export function boundaryFindings(files: readonly string[], budget: MaintainabilityBudget, tree: ReturnType<typeof readTree>): MaintainabilityFinding[] {
  const findings: MaintainabilityFinding[] = [];
  const entryLayers = new Set(budget.boundary.entryLayers);
  const pinnedEdge = new Set(budget.boundary.allowedEdges.map((edge) => `${edge.from}\u0000${edge.to}`));
  const pinnedLeak = new Set(budget.boundary.allowedLeaks.map((edge) => `${edge.from}\u0000${edge.to}`));
  const allowed = new Set(budget.boundary.allowedCycles.map((cycle) => [...cycle].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\u0000")));

  for (const file of files) {
    const from = layerOf(file);
    const shape = tree.get(file)!;
    for (const { edge, target, relative } of shape.imports) {
      if (!relative) continue;
      const to = layerOf(target);
      if (entryLayers.has(to) && !entryLayers.has(from) && !pinnedEdge.has(`${file}\u0000${target}`)) {
        findings.push({
          gate: "boundary",
          code: "maintenance.boundary-edge",
          path: file,
          line: edge.line,
          message: `${from} imports the entry layer ${to} (\`${edge.specifier}\`); an engine module may not depend on a command layer.`,
        });
      }
      if (file.startsWith("src/contracts/") && !target.startsWith("src/contracts/") && !pinnedLeak.has(`${file}\u0000${target}`)) {
        findings.push({
          gate: "boundary",
          code: "maintenance.contracts-leak",
          path: file,
          line: edge.line,
          message: `The contracts seam imports \`${edge.specifier}\` outside \`src/contracts/\`; a contract type may depend only on another contract type.`,
        });
      }
    }
  }

  for (const cycle of valueCycles(tree)) {
    const key = [...cycle].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\u0000");
    if (allowed.has(key)) continue;
    const first = [...cycle].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0]!;
    const edge = tree.get(first)!.imports.find((item) => item.relative && cycle.includes(item.target));
    findings.push({
      gate: "boundary",
      code: "maintenance.cycle",
      path: first,
      ...(edge === undefined ? {} : { line: edge.edge.line }),
      message: `A value import cycle runs through ${[...cycle].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(" -> ")}; move the shared declaration into a module both sides import.`,
    });
  }

  return orderFindings(findings);
}

/**
 * Every cycle in the value-import graph, as one entry per strongly connected component with more than one file. Only
 * non-type imports count: a `import type` edge is erased, so it cannot make two modules depend on each other at runtime.
 */
export function valueCycles(tree: ReturnType<typeof readTree>): string[][] {
  const value = new Map<string, string[]>();
  for (const [file, shape] of tree) {
    value.set(file, shape.imports.filter((item) => item.relative && !item.edge.typeOnly && tree.has(item.target)).map((item) => item.target));
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let next = 0;
  const connect = (node: string): void => {
    index.set(node, next);
    low.set(node, next);
    next++;
    stack.push(node);
    onStack.add(node);
    for (const target of value.get(node) ?? []) {
      if (!index.has(target)) {
        connect(target);
        low.set(node, Math.min(low.get(node)!, low.get(target)!));
      } else if (onStack.has(target)) {
        low.set(node, Math.min(low.get(node)!, index.get(target)!));
      }
    }
    if (low.get(node) === index.get(node)) {
      const members: string[] = [];
      let member = "";
      do {
        member = stack.pop()!;
        onStack.delete(member);
        members.push(member);
      } while (member !== node);
      if (members.length > 1) cycles.push(members);
    }
  };
  for (const node of [...value.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) if (!index.has(node)) connect(node);
  return cycles.map((cycle) => cycle.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
}

/** What the complexity gate found: a file over its line or depth limit, unless it is pinned at its recorded value. */
export function complexityFindings(files: readonly string[], budget: MaintainabilityBudget, tree: ReturnType<typeof readTree>): MaintainabilityFinding[] {
  const findings: MaintainabilityFinding[] = [];
  const defaults = budget.complexity;
  for (const file of files) {
    const shape = tree.get(file)!;
    const pinned = defaults.exceptions[file];
    const maxLines = pinned?.lines ?? defaults.maxLines;
    const maxDepth = pinned?.depth ?? defaults.maxDepth;
    if (shape.lines > maxLines) {
      findings.push({
        gate: "complexity",
        code: "maintenance.file-lines",
        path: file,
        message: `${file} holds ${shape.lines} code lines, over its limit of ${maxLines}${pinned?.lines === undefined ? "" : " (pinned)"}; split it into smaller modules.`,
      });
    }
    if (shape.depth > maxDepth) {
      findings.push({
        gate: "complexity",
        code: "maintenance.file-depth",
        path: file,
        message: `${file} nests braces ${shape.depth} deep, over its limit of ${maxDepth}${pinned?.depth === undefined ? "" : " (pinned)"}; extract a helper to flatten it.`,
      });
    }
  }
  return orderFindings(findings);
}

/** One file's line coverage, from a parsed `lcov` report. */
export interface FileCoverage {
  /** Instrumented lines. */
  readonly lines: number;
  /** Instrumented lines that ran. */
  readonly hit: number;
}

/** Line coverage per file from an `lcov` report, keyed by the file's package-relative path. */
export function coverageOf(lcov: string): Map<string, FileCoverage> {
  const files = new Map<string, FileCoverage>();
  for (const block of lcov.split("end_of_record")) {
    const file = /^SF:(.+)$/m.exec(block)?.[1];
    if (file === undefined) continue;
    const lines = Number(/^LF:(\d+)$/m.exec(block)?.[1] ?? 0);
    const hit = Number(/^LH:(\d+)$/m.exec(block)?.[1] ?? 0);
    files.set(file.replace(/\\/g, "/").replace(/^\.\//, ""), { lines, hit });
  }
  return files;
}

/**
 * What the coverage gate found: the whole tree, a module, or a large file below its floor, unless a file is pinned at its
 * recorded percentage. `coverage` is keyed by the same package-relative path the tree uses.
 */
export function coverageFindings(coverage: ReadonlyMap<string, FileCoverage>, budget: MaintainabilityBudget): MaintainabilityFinding[] {
  const findings: MaintainabilityFinding[] = [];
  const limits = budget.coverage;

  let totalLines = 0;
  let totalHit = 0;
  const modules = new Map<string, { lines: number; hit: number }>();
  for (const [file, row] of coverage) {
    if (!file.startsWith("src/")) continue;
    totalLines += row.lines;
    totalHit += row.hit;
    const module = moduleOf(file);
    const sum = modules.get(module) ?? { lines: 0, hit: 0 };
    modules.set(module, { lines: sum.lines + row.lines, hit: sum.hit + row.hit });
  }

  const overall = percent(totalHit, totalLines);
  if (totalLines > 0 && overall < limits.minLines) {
    findings.push({
      gate: "coverage",
      code: "maintenance.coverage-total",
      path: "coverage",
      message: `Line coverage is ${overall.toFixed(1)}%, under the ${limits.minLines}% floor.`,
    });
  }
  for (const module of [...modules.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const sum = modules.get(module)!;
    const value = percent(sum.hit, sum.lines);
    if (value < limits.minModuleLines) {
      findings.push({
        gate: "coverage",
        code: "maintenance.coverage-module",
        path: module,
        message: `${module} has ${value.toFixed(1)}% line coverage, under the ${limits.minModuleLines}% module floor.`,
      });
    }
  }
  for (const file of [...coverage.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const row = coverage.get(file)!;
    if (!file.startsWith("src/") || row.lines < limits.minMeasuredLines) continue;
    const value = percent(row.hit, row.lines);
    const floor = limits.exceptions[file]?.lines ?? limits.minFileLines;
    if (value + 1e-9 < floor) {
      findings.push({
        gate: "coverage",
        code: "maintenance.coverage-file",
        path: file,
        message: `${file} has ${value.toFixed(1)}% line coverage over ${row.lines} lines, under its ${floor}% floor${limits.exceptions[file] === undefined ? "" : " (pinned)"}.`,
      });
    }
  }
  return orderFindings(findings);
}

/** A percentage, or 0 for zero instrumented lines. */
function percent(hit: number, lines: number): number {
  return lines === 0 ? 0 : (hit / lines) * 100;
}

/** What the dependency gate found: a runtime import of a package the budget does not allow. */
export function dependencyFindings(manifest: { readonly dependencies?: Readonly<Record<string, string>> }, budget: MaintainabilityBudget, tree: ReturnType<typeof readTree>): MaintainabilityFinding[] {
  const findings: MaintainabilityFinding[] = [];
  const allowed = new Set(budget.dependencies.runtime);
  for (const [file, shape] of tree) {
    for (const { edge } of shape.imports) {
      if (edge.specifier.startsWith(".") || edge.specifier.startsWith("/") || edge.specifier.startsWith("node:") || edge.typeOnly) continue;
      const name = packageOf(edge.specifier);
      if (allowed.has(name)) continue;
      findings.push({
        gate: "dependencies",
        code: "maintenance.runtime-import",
        path: file,
        line: edge.line,
        message: `${file} imports \`${name}\` at runtime, but the budget allows only ${budget.dependencies.runtime.join(", ")}; declare it or make the import type-only.`,
      });
    }
  }
  // Every declared dependency must be an allowed one, so a new dependency cannot slip past the runtime rule by being unused.
  for (const name of Object.keys(manifest.dependencies ?? {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (allowed.has(name)) continue;
    findings.push({
      gate: "dependencies",
      code: "maintenance.undeclared-budget",
      path: "package.json",
      message: `package.json declares \`${name}\`, but the budget's \`runtime\` list does not name it.`,
    });
  }
  return orderFindings(findings);
}
