/**
 * The Maintainability Gates contract (`0212-maintenance-gates`): the versioned report `npm run test:coverage` and the
 * boundary tests produce, and the budget it is checked against.
 *
 * The epic's outcome is that module boundaries, complexity limits, meaningful test coverage, and dependency rules are
 * enforced in CI instead of remembered. Its public entry points are the two a contributor already runs: the coverage
 * command and the boundary tests. This document rolls the four gates into one report, so a reader sees in one place which
 * rule failed, at which file and line, and with which stable code. The budget (`maintenance/budget.json`) turns the report
 * into a gate: an engine module that reaches into a command layer, a new import cycle, a file over its size or nesting
 * limit, a module whose lines fall below the coverage floor, or a runtime import that is not a declared dependency is a
 * finding, never a silently accepted regression.
 *
 * Version 1 owns the key set of both the report and the budget. A document with a key version 1 does not name is refused
 * with a problem positioned by JSON Pointer, never read and ignored, so a changed number can never be mistaken for an
 * unchanged one. These types are type-only; the readers and the analysis that validates an untrusted document live in
 * `../runtime/gates.ts` and `../gates/`.
 */

/** The four maintainability gates, in the order the report writes them. */
export type MaintainabilityGateId = "boundary" | "complexity" | "coverage" | "dependencies";

/** Whether a gate passed, failed, or did not run because its input was not supplied. */
export type MaintainabilityGateStatus = "ok" | "failed" | "skipped";

/** One rule a tree breaks: which gate, a stable code, where it sits, and what to do about it. */
export interface MaintainabilityFinding {
  /** The gate this finding belongs to. */
  readonly gate: MaintainabilityGateId;
  /** Stable code, such as `maintenance.boundary-edge`. */
  readonly code: string;
  /** Where the finding sits: a package-relative path, an import edge, or `coverage`. */
  readonly path: string;
  /** The 1-based source line the finding names, when it sits on one import or declaration. */
  readonly line?: number;
  /** What fails and what to do instead, in one sentence. */
  readonly message: string;
}

/** One gate's outcome and the findings it produced, sorted by path then line then code. */
export interface MaintainabilityGate {
  /** Which gate this is. */
  readonly id: MaintainabilityGateId;
  /** `ok` with no finding, `failed` with at least one, or `skipped` when coverage was not measured. */
  readonly status: MaintainabilityGateStatus;
  /** Every finding the gate produced; empty when it passed or was skipped. */
  readonly findings: readonly MaintainabilityFinding[];
}

/** The report: every gate in canonical order, and every finding gathered in the same order. */
export interface MaintainabilityReport {
  /** The report format. Only 1 exists. */
  readonly version: 1;
  /** Every gate, one per {@link MaintainabilityGateId}, in canonical order. */
  readonly gates: readonly MaintainabilityGate[];
  /** Every finding from every gate, sorted by gate then path then line then code. */
  readonly findings: readonly MaintainabilityFinding[];
}

/** One import edge the budget records: an engine module that already reached into an entry layer when version 1 was cut. */
export interface MaintainabilityBudgetEdge {
  /** The package-relative file that imports. */
  readonly from: string;
  /** The package-relative file it imports. */
  readonly to: string;
}

/** The allowed dependency import graph: which layers may not be depended on from below, and the debt this version records. */
export interface MaintainabilityBudgetBoundary {
  /** Layers no engine module may import, such as `src/cli`; a command layer may import down into the engine. */
  readonly entryLayers: readonly string[];
  /** Edges into an entry layer that version 1 records, keyed by importer and target; a new edge is a finding. */
  readonly allowedEdges: readonly MaintainabilityBudgetEdge[];
  /** `src/contracts/` files that already imported outside the seam when version 1 was cut; a new one is a finding. */
  readonly allowedLeaks: readonly MaintainabilityBudgetEdge[];
  /** Import cycles version 1 records; each is a sorted list of package-relative module paths. A new cycle is a finding. */
  readonly allowedCycles: readonly (readonly string[])[];
}

/** The complexity a single file is allowed beyond the defaults, pinned at the value it held when it was recorded. */
export interface MaintainabilityBudgetException {
  /** The file's current non-blank, non-comment line count, when it exceeds the default. */
  readonly lines?: number;
  /** The file's current maximum brace nesting, when it exceeds the default. */
  readonly depth?: number;
}

/** The complexity limits every file is checked against, and the files pinned above them. */
export interface MaintainabilityBudgetComplexity {
  /** The most non-blank, non-comment lines a file may hold. */
  readonly maxLines: number;
  /** The deepest brace nesting a file may reach, measured after comments and literals are blanked. */
  readonly maxDepth: number;
  /** Files pinned above the defaults, keyed by package-relative path; a listed file may not grow past its recorded value. */
  readonly exceptions: Readonly<Record<string, MaintainabilityBudgetException>>;
}

/** The line coverage one file must reach, with the files pinned below it. */
export interface MaintainabilityBudgetCoverageFile {
  /** The file's current line-coverage percentage, from `lcov`; the file may not drop below it. */
  readonly lines: number;
}

/** The line-coverage floor the whole tree, each module, and each large file must reach. */
export interface MaintainabilityBudgetCoverage {
  /** The least overall line coverage the engine may have, as a percentage. */
  readonly minLines: number;
  /** The least line coverage one module, such as `src/data`, may have, as a percentage. */
  readonly minModuleLines: number;
  /** A file is only judged once it carries at least this many instrumented lines. */
  readonly minMeasuredLines: number;
  /** The least line coverage one judged file may have, as a percentage. */
  readonly minFileLines: number;
  /** Files pinned below the file floor, keyed by package-relative path; a listed file may not drop past its recorded value. */
  readonly exceptions: Readonly<Record<string, MaintainabilityBudgetCoverageFile>>;
}

/** The dependency rules: the packages shipped code may import at runtime. */
export interface MaintainabilityBudgetDependencies {
  /** The only bare packages a non-type import may name; every key of `package.json` `dependencies` must appear here. */
  readonly runtime: readonly string[];
}

/** The budget a report is checked against: the boundaries, limits, coverage floors, and dependencies this version allows. */
export interface MaintainabilityBudget {
  /** The budget format. Only 1 exists. */
  readonly version: 1;
  /** A prose note on where the numbers came from; never read by the check. */
  readonly note?: string;
  /** A prose note on the measuring method; never read by the check. */
  readonly method?: string;
  readonly boundary: MaintainabilityBudgetBoundary;
  readonly complexity: MaintainabilityBudgetComplexity;
  readonly coverage: MaintainabilityBudgetCoverage;
  readonly dependencies: MaintainabilityBudgetDependencies;
}

/** One reason a serialized document is not the shape this version reads, positioned by JSON Pointer. */
export interface MaintainabilityProblem {
  /** JSON Pointer to the offending value, such as `/complexity/exceptions/src/cli/index.ts`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `maintenance.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface MaintainabilityReportResult {
  readonly report?: MaintainabilityReport;
  readonly problems: readonly MaintainabilityProblem[];
}

/** The result of reading a serialized budget: the budget only when every value passed. */
export interface MaintainabilityBudgetResult {
  readonly budget?: MaintainabilityBudget;
  readonly problems: readonly MaintainabilityProblem[];
}
