/**
 * The Dependency and Package Footprint contract (`0211-dependency-diet`): the versioned `DependencyFootprintReport`
 * that captures what `npm audit` and `npm pack --dry-run` report for the package, plus the budget it is checked against.
 *
 * The two npm commands are the public entry points. `npm audit` names every advisory that reaches the package through
 * its dependency tree; `npm pack --dry-run` names every file the tarball would carry and its size. The report rolls both
 * observations into one document so a consumer reads the security posture and the publication footprint together, and the
 * budget turns that document into a gate: an advisory above its allowance, a tarball over its size, or a published file
 * outside the allowed set is a finding with a stable code, never a silently accepted regression.
 *
 * Version 1 owns the key set of both the report and the budget. A document with a key version 1 does not name is refused
 * with a problem positioned by JSON Pointer, never read and ignored, so a changed number can never be mistaken for an
 * unchanged one. These types are type-only; the readers and the check that validates an untrusted document live in
 * `../runtime/footprint.ts`.
 */

/** How serious one advisory is, from `npm audit`'s metadata; the lowest is information only. */
export type DependencyFootprintSeverity = "info" | "low" | "moderate" | "high" | "critical";

/** One advisory `npm audit` reports, named by the package it affects. */
export interface DependencyFootprintAdvisory {
  /** The affected package name, such as `dompurify`. */
  readonly name: string;
  /** The advisory's severity. */
  readonly severity: DependencyFootprintSeverity;
  /** The vulnerable version range, such as `< 3.5.0`. */
  readonly range: string;
  /** Whether the package is a direct dependency, rather than reached through another package. */
  readonly direct: boolean;
  /** The chain of packages an advisory reaches the tree through, from the direct dependency outwards. */
  readonly via: readonly string[];
}

/** What `npm audit` reports, counted by severity and listed advisory by advisory. */
export interface DependencyFootprintAudit {
  /** How many advisories each severity holds; `total` is their sum. */
  readonly counts: Readonly<Record<DependencyFootprintSeverity | "total", number>>;
  /** Every advisory, sorted by package name then range. */
  readonly advisories: readonly DependencyFootprintAdvisory[];
}

/** One top-level entry the tarball carries: a folder, or `(root)` for a file beside `package.json`. */
export interface DependencyFootprintGroup {
  /** The entry's first path segment, or `(root)` for a file at the package root. */
  readonly path: string;
  /** How many files the entry carries. */
  readonly files: number;
  /** How many bytes those files hold once unpacked. */
  readonly bytes: number;
}

/** What `npm pack --dry-run` reports about the tarball. */
export interface DependencyFootprintPack {
  /** How many entries the tarball carries. */
  readonly files: number;
  /** The tarball's packed (compressed) size in bytes. */
  readonly bytes: number;
  /** The tarball's unpacked size in bytes. */
  readonly unpackedBytes: number;
  /** Every top-level entry, sorted by path, so the published set is observable without listing every file. */
  readonly groups: readonly DependencyFootprintGroup[];
}

/** One observation of the package's footprint: what `npm audit` and `npm pack --dry-run` reported. */
export interface DependencyFootprintReport {
  /** The report format. Only 1 exists. */
  readonly version: 1;
  readonly audit: DependencyFootprintAudit;
  readonly pack: DependencyFootprintPack;
}

/** The most of one advisory severity a footprint may carry. */
export interface DependencyFootprintAuditBudget {
  /** An allowance per severity, and for the total. An advisory above its allowance is a finding. */
  readonly max: Readonly<Record<DependencyFootprintSeverity | "total", number>>;
}

/** The limits a tarball's size and published set may not exceed. */
export interface DependencyFootprintPackBudget {
  /** The most files the tarball may carry. */
  readonly maxFiles: number;
  /** The largest packed (compressed) size the tarball may reach, in bytes. */
  readonly maxBytes: number;
  /** The largest unpacked size the tarball may reach, in bytes. */
  readonly maxUnpackedBytes: number;
  /** The top-level entries the tarball must carry, such as `dist` or `schema`. A missing one is a finding. */
  readonly required: readonly string[];
  /** The only top-level entries the tarball may carry; anything else is leaked into the package and is a finding. */
  readonly allowed: readonly string[];
  /** An optional cap on how many files one entry may carry, keyed by the entry's path. */
  readonly groupMaxFiles?: Readonly<Record<string, number>>;
}

/** The budget a footprint is checked against: the allowances an audit and a tarball must stay within. */
export interface DependencyFootprintBudget {
  /** A prose note on where the numbers came from; never read by the check. */
  readonly note?: string;
  /** A prose note on the measuring method; never read by the check. */
  readonly method?: string;
  readonly audit: DependencyFootprintAuditBudget;
  readonly pack: DependencyFootprintPackBudget;
}

/** One reason a serialized document is not the shape this version reads, positioned by JSON Pointer. */
export interface DependencyFootprintProblem {
  /** JSON Pointer to the offending value, such as `/pack/groups/2/files`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `footprint.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface DependencyFootprintReportResult {
  readonly report?: DependencyFootprintReport;
  readonly problems: readonly DependencyFootprintProblem[];
}

/** The result of reading a serialized budget: the budget only when every value passed. */
export interface DependencyFootprintBudgetResult {
  readonly budget?: DependencyFootprintBudget;
  readonly problems: readonly DependencyFootprintProblem[];
}

/** One way a footprint exceeds its budget, named by a stable code and the path it sits at. */
export interface DependencyFootprintFinding {
  /** Stable code, such as `footprint.pack-bytes`. */
  readonly code: string;
  /** `error` always fails the gate; `warning` is reported. */
  readonly severity: "error" | "warning";
  /** Where in the report the finding sits, such as `pack.groups/dist` or `audit.counts.high`. */
  readonly path: string;
  /** What exceeds the budget and by how much, in one sentence. */
  readonly message: string;
}

/** The result of checking a report against a budget: the findings, empty when the footprint is within it. */
export interface DependencyFootprintCheckResult {
  /** Every finding, sorted by path then code. */
  readonly findings: readonly DependencyFootprintFinding[];
}
