/**
 * The versioned Deterministic Output Certification (epic #2272, work items #2273, #2274, #2275): one shareable JSON
 * document that certifies a set of isolated builds made on different operating systems, Node versions, locales, and
 * time zones recorded the same publishable bytes, after every build record was verified on its own instead of trusted.
 *
 * The certification reuses the Public Reproducibility Comparison's build record, so it adds no second build format:
 * every run is a {@link ReproducibilityBuild}, and its operating system is the optional `environment.os` the build
 * recorded. A run's receipt is recomputed from its canonical record, and its whole-output digest is recomputed from
 * the published file digests, so a record that does not describe itself is refused before any comparison.
 *
 * The verdict is `certified` exactly when every run recorded the same locked inputs, the same config digest and
 * reference date, the same Mizzen and theme versions, and the same output digests. The operating system, Node
 * version, locale, and time zone may differ: that is the matrix this document certifies over, and each differing
 * axis stays visible in `axes` and `differences`.
 *
 * `createDeterminismCertification`, `determinismCertificationJson`, and `determinismCertificationText` live in
 * `../reproduce/certification.ts`. The contract types here are type-only and add no runtime export.
 */
import type { ReproducibilityBuild, ReproducibilityCategory, ReproducibilityProblem } from "./reproducibility.ts";

/** The Deterministic Output Certification format this release writes. Only 1 exists. */
export type DeterminismCertificationVersion = 1;

/** Whether every run recorded the same bytes from the same locked inputs and producer. */
export type DeterminismVerdict = "certified" | "diverged";

/** Everything a caller hands to the certification: at least two isolated build records. */
export interface DeterminismCertificationInput {
  /** `DETERMINISM_CERTIFICATION_VERSION`; this release reads only 1. */
  readonly version: 1;
  /** Two or more isolated builds; they are sorted by id, so input order changes nothing. */
  readonly runs: readonly ReproducibilityBuild[];
}

/** One differing value of one run against the reference run, in the comparison's categories. */
export interface DeterminismDifference {
  /** The run that differs from the reference run. */
  readonly run: string;
  readonly category: ReproducibilityCategory;
  /** A field such as `node`, or a path such as `index.html`. */
  readonly path: string;
  readonly before?: string;
  readonly after?: string;
}

/** One run's public identity: the environment cell it proves and the digests a reader can recompute. */
export interface DeterminismRunReceipt {
  readonly id: string;
  /** The operating system and architecture, such as `linux-x64`; `unknown` for a record that names none. */
  readonly os: string;
  readonly node: string;
  readonly locale: string;
  readonly timezone: string;
  /** SHA-256 of the canonical run record, so a reader can recompute it from that record. */
  readonly receipt: string;
  /** The whole-output digest the run recorded. */
  readonly outputs: string;
}

/** The distinct values each certified axis took, sorted by code point. */
export interface DeterminismAxes {
  readonly os: readonly string[];
  readonly node: readonly string[];
  readonly locale: readonly string[];
  readonly timezone: readonly string[];
}

/** The public certification: deterministic canonical JSON or its text summary. */
export interface DeterminismCertification {
  /** `DETERMINISM_CERTIFICATION_VERSION`; this release writes only 1. */
  readonly version: 1;
  readonly format: "mizzen-determinism-certification";
  /** SHA-256 of the canonical report without `id`, so two producers agree. */
  readonly id: string;
  /** Every run, sorted by id. */
  readonly runs: readonly DeterminismRunReceipt[];
  readonly axes: DeterminismAxes;
  readonly verdict: DeterminismVerdict;
  /** One sentence saying what the verdict rests on. */
  readonly reason: string;
  /** The first difference that bears on the verdict, in category then path order; absent when certified. */
  readonly first?: DeterminismDifference;
  /** Every difference against the reference run, in category, path, then run order. */
  readonly differences: readonly DeterminismDifference[];
}

/** The result of certifying: the report only when every run value passed. */
export interface DeterminismCertificationResult {
  readonly certification?: DeterminismCertification;
  readonly problems: readonly ReproducibilityProblem[];
}
