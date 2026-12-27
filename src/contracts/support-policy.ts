/**
 * The Support and Backport Policy (#2280): one versioned support matrix names the supported releases, the Node.js
 * range they run on, which releases receive security backports, and how long the support period lasts. The reader and
 * check live in `../support/policy.ts`; these types are their frozen shape.
 */

/** One supported release in the matrix. */
export interface SupportRelease {
  /** The exact release version, such as `0.2.13`. */
  readonly version: string;
  /** The release date, `YYYY-MM-DD`. */
  readonly released: string;
  /** Whether security fixes are backported to this release for the security backport period. */
  readonly securityBackport: boolean;
}

/** The version 1 support matrix. */
export interface SupportMatrix {
  readonly version: 1;
  /** The Node.js engines range every supported release runs on, such as `>=24`. */
  readonly node: string;
  /** Months after `released` a release receives regular fixes. */
  readonly supportMonths: number;
  /** Months after `released` security fixes are backported when `securityBackport` is true. */
  readonly securityBackportMonths: number;
  /** Supported releases, newest first. */
  readonly releases: readonly SupportRelease[];
}

/** One positioned problem in the matrix or in `SECURITY.md`. */
export interface SupportProblem {
  /** JSON Pointer in the matrix (`/releases/0/version`), or `SECURITY.md` for a document problem. */
  readonly path: string;
  /** Stable identifier, such as `support.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
  /** 1-based line in `SECURITY.md` when the problem is in that document. */
  readonly line?: number;
  /** 1-based column in `SECURITY.md` when the problem is in that document. */
  readonly column?: number;
}

/** The parsed matrix when every value passed, or every reason it was refused. */
export interface SupportMatrixParseResult {
  readonly matrix?: SupportMatrix;
  readonly problems: readonly SupportProblem[];
}

/** One supported release with its computed support and security backport end dates. */
export interface SupportReleaseRow {
  readonly version: string;
  readonly released: string;
  readonly supportUntil: string;
  /** `null` when the release does not receive security backports. */
  readonly securityUntil: string | null;
}

/** What the check compares the matrix with: the package version, its Node.js range, and `SECURITY.md`. */
export interface SupportPolicyInput {
  readonly packageVersion: string;
  readonly nodeEngine: string;
  readonly security: string;
}

/** The support policy verdict for one matrix. */
export interface SupportPolicyReport {
  readonly version: 1;
  /** True exactly when `problems` is empty. */
  readonly passed: boolean;
  /** One row per release, newest first. */
  readonly releases: readonly SupportReleaseRow[];
  /** Every problem in matrix path order, then `SECURITY.md` line order. */
  readonly problems: readonly SupportProblem[];
}
