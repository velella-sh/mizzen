/**
 * The External Consumer Compatibility Lab (#2245): one versioned document that tests themes, producers, and consumers
 * against several Mizzen versions and reports every real incompatibility, so a reader sees which release a consumer
 * works with and why.
 *
 * A consumer states what it needs from the engine — a theme contract range, an envelope or bundle format version, or
 * the CLI commands it calls. A version states what this engine actually offers. The lab joins the two: one cell per
 * consumer and version, `compatible`, `incompatible`, or `skipped`, with a check and a stable code for every reason a
 * cell is not compatible. The same document is the conformance report (JSON) and the compatibility matrix (Markdown);
 * `createExternalCompatibilityReport`, `externalCompatibilityJson`, and `externalCompatibilityMarkdown` live in
 * `../compat/lab.ts`, and the types here are type-only and add no runtime export.
 */
import type { SourcePos } from "./source.ts";

/** The External Consumer Compatibility Lab format this release reads and writes. Only 1 exists. */
export type ExternalCompatibilityLabVersion = 1;

/** What a consumer is: a theme a site renders with, a producer that assembles a change, or a consumer that reads one. */
export type ExternalCompatibilityKind = "theme" | "producer" | "consumer";

/** What one consumer and version pair resolves to: it works, it does not, or nothing was declared to judge. */
export type ExternalCompatibilityOutcome = "compatible" | "incompatible" | "skipped";

/** The result of one requirement check inside a cell: it held, it failed, or the consumer declared nothing to check. */
export type ExternalCompatibilityCheckStatus = "pass" | "fail" | "skip";

/** The theme contract range a theme requires, in the same shape a theme manifest declares. */
export interface ExternalCompatibilityThemeRequirement {
  /** The theme contract major the consumer targets; a different major is incompatible. */
  readonly major: number;
  /** The lowest theme contract minor the consumer needs; an engine with a lower minor is incompatible. */
  readonly minMinor?: number;
}

/** What a consumer declares it needs from the engine; every field is optional, and one it omits is not judged. */
export interface ExternalCompatibilityRequirement {
  /** The theme contract range a theme needs; absent for a producer or consumer. */
  readonly theme?: ExternalCompatibilityThemeRequirement;
  /** The Verified Change Envelope version a producer writes or a consumer reads; absent when it does not care. */
  readonly envelope?: number;
  /** The Portable Knowledge Bundle version a producer writes or a consumer reads; absent when it does not care. */
  readonly bundle?: number;
  /** The CLI command phrases the consumer calls, such as `conformance`; absent when it calls none. */
  readonly cli?: readonly string[];
}

/** One external consumer the lab tests, with the version it is and the source position its declaration came from. */
export interface ExternalCompatibilityConsumerInput {
  /** Stable id, unique in one input, such as `lateen` or `docs-producer`. */
  readonly id: string;
  readonly kind: ExternalCompatibilityKind;
  /** The consumer's own version, so a report names what it tested, not only where. */
  readonly version: string;
  readonly requires: ExternalCompatibilityRequirement;
  /** The exact place the consumer's declaration appears in the repository, relative to its root. */
  readonly source: SourcePos;
}

/** What one Mizzen version offers, as a release harness observed it. */
export interface ExternalCompatibilityVersionInput {
  /** The engine version, such as `0.2.12`. */
  readonly mizzen: string;
  /** The theme contract the release implements; `{ major: 1, minor: 12 }` for 0.2.12. */
  readonly theme: { readonly major: number; readonly minor: number };
  /** The Verified Change Envelope version the release writes and reads. */
  readonly envelope: number;
  /** The Portable Knowledge Bundle version the release writes and reads. */
  readonly bundle: number;
  /** The CLI command phrases the release dispatches, such as `conformance` or `build`. */
  readonly cli: readonly string[];
}

/** Everything the lab tests: the versions to test against and the consumers to test. */
export interface ExternalCompatibilityInput {
  /** `EXTERNAL_COMPATIBILITY_LAB_VERSION`; this release reads only 1. */
  readonly version: 1;
  /** Every Mizzen version a cell is computed for. */
  readonly versions: readonly ExternalCompatibilityVersionInput[];
  /** Every external consumer a cell is computed for. */
  readonly consumers: readonly ExternalCompatibilityConsumerInput[];
}

/** One check inside a cell: what the consumer declared and whether this version satisfies it. */
export interface ExternalCompatibilityCheck {
  /** Stable id, such as `theme` or `cli:conformance`. */
  readonly id: string;
  readonly status: ExternalCompatibilityCheckStatus;
  /** What held or failed, in one sentence a reader can act on. */
  readonly detail: string;
}

/** One reason a cell is not compatible, with the stable code and the declaration's source position. */
export interface ExternalCompatibilityReason {
  /** Stable identifier, such as `external-compatibility.theme-minor`. */
  readonly code: string;
  /** What the consumer needs and what this version offers, in one sentence. */
  readonly message: string;
  /** The consumer's declaration the reason concerns, when the caller supplied positions. */
  readonly pos?: SourcePos;
}

/** One consumer tested against one version. */
export interface ExternalCompatibilityCell {
  readonly consumer: string;
  readonly kind: ExternalCompatibilityKind;
  readonly version: string;
  readonly outcome: ExternalCompatibilityOutcome;
  /** Every judged requirement, sorted by id; empty when the cell is skipped. */
  readonly checks: readonly ExternalCompatibilityCheck[];
  /** Every reason the cell is incompatible, sorted by code; empty unless the outcome is `incompatible`. */
  readonly reasons: readonly ExternalCompatibilityReason[];
}

/** One version and every consumer's cell against it, sorted by consumer id. */
export interface ExternalCompatibilityVersionRow {
  readonly mizzen: string;
  readonly theme: { readonly major: number; readonly minor: number };
  readonly envelope: number;
  readonly bundle: number;
  readonly cells: readonly ExternalCompatibilityCell[];
}

/** How many cells resolved each way, so a reader sees the scale before the detail. */
export interface ExternalCompatibilitySummary {
  readonly compatible: number;
  readonly incompatible: number;
  readonly skipped: number;
}

/** The public document: the conformance report as JSON, and the compatibility matrix as Markdown. */
export interface ExternalCompatibilityReport {
  /** `EXTERNAL_COMPATIBILITY_LAB_VERSION`; this release writes only 1. */
  readonly version: 1;
  readonly format: "mizzen-external-compatibility";
  /** Every version, sorted by `mizzen`, each with its cells sorted by consumer id. */
  readonly versions: readonly ExternalCompatibilityVersionRow[];
  readonly summary: ExternalCompatibilitySummary;
  /** True exactly when no cell is `incompatible`. */
  readonly passed: boolean;
}

/** One reason the lab refused an input, positioned when the input gives a place. */
export interface ExternalCompatibilityProblem {
  /** JSON Pointer to the offending value, such as `/consumers/0/requires/theme`; `""` is the whole input. */
  readonly path: string;
  /** Stable identifier, such as `external-compatibility.duplicate-consumer`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
  /** The exact input span the problem concerns, when one is valid. */
  readonly pos?: SourcePos;
}

/** The result of building: the report only when every input value passed. */
export interface ExternalCompatibilityResult {
  readonly report?: ExternalCompatibilityReport;
  readonly problems: readonly ExternalCompatibilityProblem[];
}
