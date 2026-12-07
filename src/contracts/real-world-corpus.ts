/**
 * The real-world corpus baseline: how the shipped importers carry a set of pinned public sites, per importer, with every
 * finding a person still has to resolve. The baseline is one canonical JSON document a contributor diffs and commits;
 * `mizzen import --corpus` evaluates the same snapshots and refuses to pass when the observed result is worse than the
 * recorded one. The reader that validates an untrusted baseline lives in `../import/corpus.ts`; the types here are
 * type-only, so no engine module becomes public by landing beside them.
 */
import type { Diagnostic } from "./diagnostic.ts";

/** The baseline document format's version; a reader that does not know it must not guess. */
export type RealWorldCorpusVersion = 1;

/** Migrated files or blocks by how faithfully the import carried them. */
export interface RealWorldCorpusCounts {
  readonly full: number;
  readonly approximate: number;
  readonly manual: number;
}

/** One coverage measure before and after the conversion. */
export interface RealWorldCorpusCoverage {
  readonly blocks: number;
  readonly links: number;
  readonly assets: number;
  readonly unsupported: number;
}

/** One finding the import reported at an input file and line; the common errors a reader compares between runs. */
export interface RealWorldCorpusFinding {
  /** The stable diagnostic id, such as `nextra.component`. */
  readonly id: string;
  readonly severity: "error" | "warning" | "info";
  /** Input path relative to the pinned snapshot's root, `/`-separated. */
  readonly file: string;
  /** 1-based line in that file. */
  readonly line: number;
}

/** One importer evaluated against one pinned public site. */
export interface RealWorldCorpusCase {
  /** The name `mizzen import <name>` selects. */
  readonly importer: string;
  /** The pinned snapshot folder, relative to the baseline document, `/`-separated. */
  readonly source: string;
  readonly accuracy: { readonly files: RealWorldCorpusCounts; readonly blocks: RealWorldCorpusCounts };
  readonly coverage: { readonly before: RealWorldCorpusCoverage; readonly after: RealWorldCorpusCoverage };
  /** Every finding the import reported, sorted by file then line, then id. */
  readonly findings: readonly RealWorldCorpusFinding[];
}

/** The baseline document: one `version`, one `format`, and one case per pinned site, ascending by importer. */
export interface RealWorldCorpus {
  readonly version: RealWorldCorpusVersion;
  readonly format: "mizzen-real-world-corpus";
  readonly cases: readonly RealWorldCorpusCase[];
}

/** One reason a baseline or a run was refused. */
export interface RealWorldCorpusProblem {
  /** JSON Pointer to the offending value, such as `/cases/1/findings/0/severity`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `real-world-corpus.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to do instead, in one sentence. */
  readonly message: string;
}

/** What the reader produced: a baseline, or every reason it refused the document. */
export interface RealWorldCorpusReadResult {
  readonly corpus?: RealWorldCorpus;
  readonly problems: readonly RealWorldCorpusProblem[];
}

/** How one importer's observed result compares with the recorded baseline. */
export type RealWorldCorpusStatus = "unchanged" | "improved" | "regressed" | "changed" | "missing";

/** One importer's comparison: its status and, when it differs, the differences as positioned problems. */
export interface RealWorldCorpusDelta {
  readonly importer: string;
  readonly status: RealWorldCorpusStatus;
  /** The differences, each pointing at the baseline value it deviates from; empty when `unchanged`. */
  readonly problems: readonly RealWorldCorpusProblem[];
  /** Each coverage measure after the run minus the baseline's, when the run changed one. */
  readonly coverageDelta?: RealWorldCorpusCoverage;
}

/** The whole comparison: whether the two are comparable, why not, and every importer's delta, in baseline order. */
export interface RealWorldCorpusComparison {
  readonly version: 1;
  readonly comparable: boolean;
  readonly reasons: readonly string[];
  readonly cases: readonly RealWorldCorpusDelta[];
}

/** What a run produced: the observed baseline, the diagnostics of the run, and how it compares with the recorded one. */
export interface RealWorldCorpusRunResult {
  readonly observed: RealWorldCorpus;
  readonly comparison: RealWorldCorpusComparison;
  /** Positioned diagnostics for a case that could not be evaluated, such as a missing source folder. */
  readonly diagnostics: readonly Diagnostic[];
}
