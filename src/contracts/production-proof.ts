/**
 * The production validation report: what `mizzen verify --validation <report>` checks a release candidate against.
 *
 * The report pins a set of real sites and the workflows a reader runs on them — build, verify, diff, and pack — and
 * records, for each, the facts a run must reproduce. The run evaluates the same sites and compares; worse is a
 * failure, a missing case is a failure, and a case that cannot run is a positioned diagnostic rather than a crash.
 *
 * Nothing here reads the network, a clock, or an environment. The sites are checked in beside the report, so two
 * evaluations of the same inputs compute the same report and write the same bytes. Every recorded identity is derived
 * from content (the build hash and file digests), so a run at another absolute path still matches.
 *
 * The reader that validates an untrusted report lives in `../verification/production-proof.ts`; the types here are
 * type-only, so no engine module becomes public by landing beside them.
 */
import type { Diagnostic } from "./diagnostic.ts";

/** The report format's version; a reader that does not know it must not guess. */
export type ProductionValidationVersion = 1;

/** One workflow kind a case runs over a site: a build, a self-verify, a rebuild-and-diff, or a context pack. */
export type ProductionWorkflowKind = "build" | "verify" | "diff" | "pack";

/** One checked site or workflow: a case the run either reproduces or fails. */
export interface ProductionValidationCase {
  /** The name the case is compared by, such as `docs-site/build`; unique in the report, ascending. */
  readonly id: string;
  /** The workflow this case runs. */
  readonly workflow: ProductionWorkflowKind;
  /** The pinned site folder, relative to the report document, `/`-separated. The run resolves it against the report. */
  readonly site: string;
  /**
   * The build hash every run must produce, when the case built the site. Derived from content alone, so it is the same
   * at any absolute path. Absent for a workflow that does not build.
   */
  readonly build?: string;
  /** How many files the build wrote. Absent for a workflow that does not build. */
  readonly files?: number;
  /** The context pack a `pack` case compiles, identified by topic and checked by digest. */
  readonly pack?: ProductionValidationPack;
  /** Every diagnostic the workflow reported, sorted by file then line then id, each a stable id, severity, and place. */
  readonly diagnostics: readonly ProductionValidationFinding[];
}

/** One context pack a `pack` case compiles: the topic it selects, the format, and the SHA-256 of its bytes. */
export interface ProductionValidationPack {
  /** The topic `mizzen pack --topic` selects. */
  readonly topic: string;
  /** The pack's format, so a Markdown digest and a JSON digest are never compared by accident. */
  readonly format: "markdown" | "json";
  /** SHA-256 of the pack's exact bytes, as 64 lowercase hex characters. */
  readonly digest: string;
}

/** One diagnostic a run reported at an input file and line; the same value a reader compares between runs. */
export interface ProductionValidationFinding {
  /** The stable diagnostic id, such as `link.missing-page`. */
  readonly id: string;
  readonly severity: "error" | "warning" | "info";
  /** Input path relative to the case's site folder, `/`-separated. */
  readonly file: string;
  /** 1-based line in that file. */
  readonly line: number;
}

/** The report document: one `version`, one `format`, and one case per site and workflow, ascending by id. */
export interface ProductionValidation {
  readonly version: ProductionValidationVersion;
  readonly format: "mizzen-production-validation";
  readonly cases: readonly ProductionValidationCase[];
}

/** One reason a report or a run was refused. */
export interface ProductionValidationProblem {
  /** JSON Pointer to the offending value, such as `/cases/1/diagnostics/0/severity`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `production-validation.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to do instead, in one sentence. */
  readonly message: string;
}

/** What the reader produced: a report, or every reason it refused the document. */
export interface ProductionValidationReadResult {
  readonly report?: ProductionValidation;
  readonly problems: readonly ProductionValidationProblem[];
}

/** How one case compares with the recorded report. */
export type ProductionValidationStatus = "unchanged" | "improved" | "regressed" | "changed" | "missing";

/** One case's comparison: its status and, when it differs, the differences as positioned problems. */
export interface ProductionValidationDelta {
  readonly id: string;
  readonly status: ProductionValidationStatus;
  /** The differences, each pointing at the recorded value it deviates from; empty when `unchanged`. */
  readonly problems: readonly ProductionValidationProblem[];
}

/** The whole comparison: whether the two are comparable, why not, and every case's delta, in report order. */
export interface ProductionValidationComparison {
  readonly version: 1;
  readonly comparable: boolean;
  readonly reasons: readonly string[];
  readonly cases: readonly ProductionValidationDelta[];
}

/** What a run produced: the observed report, the diagnostics of the run, and how it compares with the recorded one. */
export interface ProductionValidationRunResult {
  readonly observed: ProductionValidation;
  readonly comparison: ProductionValidationComparison;
  /** Positioned diagnostics for a case that could not be evaluated, such as a missing site folder. */
  readonly diagnostics: readonly Diagnostic[];
}
