/**
 * The Comprehensive Security Review contract (#2157, #2167, #2168, #2169): the threat model a release commits to, as a
 * versioned `SecurityReviewReport` that `mizzen doctor` reads from `.mizzen/security-review.json`.
 *
 * The report is the public record of a release's defensive posture. It names the threat model the engine commits to —
 * the assets it protects, the trust boundaries it enforces, and the attacker capabilities it assumes — and the outcome
 * of every defense that model rests on: sandbox enforcement, secret redaction, private-content withholding, the
 * published tarball's file set, the audited dependency tree, and the provider boundary that refuses uncited output. A
 * review whose checks include `failed` is a defense that would have let an attacker through.
 *
 * The runtime that measures a checkout or a build lives in `../security/review.ts`; these are the frozen types a
 * consumer reads. A change to a field here is a contract change and bumps `SECURITY_REVIEW_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The assets a release protects, in the order a report lists them. */
export type SecurityAssetId = "published-bytes" | "private-content" | "credentials" | "host-filesystem" | "host-network";

/** The trust boundaries an attacker must cross, in the order a report lists them. */
export type SecurityBoundaryId =
  | "untrusted-content"
  | "untrusted-provider"
  | "untrusted-dependency"
  | "untrusted-command";

/**
 * The defense one check exercises: a stable id naming one promise the threat model makes, and what the review observed
 * when it tried to break that promise.
 */
export type SecurityCheckId =
  | "tarball-files"
  | "no-machine-path"
  | "no-credential"
  | "private-withheld"
  | "sandbox-filesystem"
  | "sandbox-network"
  | "redaction"
  | "uncited-refused"
  | "dependency-audit";

/** What one check produced: the promise held, it broke, it did not apply here, or the host could not exercise it. */
export type SecurityReviewStatus = "passed" | "failed" | "skipped" | "not-applicable";

/** One check and its outcome: a stable id, what happened, and the facts a reader checks it with. */
export interface SecurityReviewCheck {
  /** The defense this check exercises. */
  readonly id: SecurityCheckId;
  /** `passed` when the promise held, `failed` when it broke, `skipped` when the host cannot exercise it, `not-applicable` when the checkout declares nothing to check. */
  readonly status: SecurityReviewStatus;
  /** One sentence saying what was observed, in the reader's words; present whenever the check did not pass. */
  readonly detail?: string;
  /** How many items the check inspected, such as the files it scanned; present when it counted something. */
  readonly inspected?: number;
  /** Where a `failed` check points, so a reader opens the file instead of a summary. */
  readonly pos?: SourcePos;
}

/** One trust boundary: what is on its untrusted side, and which checks guard it. */
export interface SecurityTrustBoundary {
  /** The boundary. */
  readonly id: SecurityBoundaryId;
  /** What is on the untrusted side, in one sentence. */
  readonly untrusted: string;
  /** The check ids that enforce this boundary. */
  readonly checks: readonly SecurityCheckId[];
}

/** One protected asset and what the release promises about it. */
export interface SecurityProtectedAsset {
  /** The asset. */
  readonly id: SecurityAssetId;
  /** What the release promises about it, in one sentence. */
  readonly promise: string;
}

/** The threat model a report commits to: the assets, the boundaries, and the assumptions a reader relies on. */
export interface SecurityThreatModel {
  /** The assets the engine protects, in canonical order. */
  readonly assets: readonly SecurityProtectedAsset[];
  /** The boundaries an attacker must cross, in canonical order. */
  readonly boundaries: readonly SecurityTrustBoundary[];
  /** What the model assumes but does not itself enforce, in one sentence each, so a reader knows the edges. */
  readonly assumptions: readonly string[];
}

/** The report: the threat model plus one outcome per check, in canonical order. */
export interface SecurityReviewReport {
  /** The threat model the checks below rest on. */
  readonly threatModel: SecurityThreatModel;
  /** Every check, one per {@link SecurityCheckId}, in canonical order. */
  readonly checks: readonly SecurityReviewCheck[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface SecurityReviewProblem {
  /** JSON Pointer to the offending value, such as `/checks/2/status`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `security-review.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface SecurityReviewParseResult {
  readonly report?: SecurityReviewReport;
  readonly problems: readonly SecurityReviewProblem[];
}
