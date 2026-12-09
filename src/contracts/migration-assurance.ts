/**
 * The Lossless Upgrades and Migrations contract (`0212-migration-assurance`, #2162): one versioned record that says
 * whether a change carried a site's addresses, content, and order from a before state to an after state, and whether
 * the before state can be rolled back to. `mizzen diff` writes it for two builds and `mizzen import` writes it for a
 * migration, so an upgrade and a site migration are checked by the same vocabulary.
 *
 * These types are type-only. The builder and the reader live in `../migration/assurance.ts`.
 */
import type { SourcePos } from "./source.ts";

/** Which entry point produced the record. */
export type MigrationAssuranceSource = "diff" | "import";

/** The four facts a lossless change must preserve, in the order a report names them. */
export type MigrationAssuranceCategory = "urls" | "content" | "order" | "rollback";

/** How one category fared: everything kept, some values moved or changed, or something is gone. */
export type MigrationAssuranceStatus = "preserved" | "changed" | "lost";

/** One side of the comparison: what a build, a source tree, or a generated project published. */
export interface MigrationAssuranceSurface {
  /** The label the report shows for this side; a release version, `source`, or a build folder label. */
  readonly label: string;
  /** Every address this side answers, in published order. */
  readonly urls: readonly string[];
  /** Each address's content hash, so a change is one value rather than a file read. */
  readonly hashes: Readonly<Record<string, string>>;
  /** The redirect rules this side carries, normalized to `from -> to` and sorted. */
  readonly redirects: readonly string[];
  /** SHA-256 of the whole surface, so two sides compare in one value. */
  readonly fingerprint: string;
}

/** The result for one category. */
export interface MigrationAssuranceCategoryResult {
  readonly category: MigrationAssuranceCategory;
  readonly status: MigrationAssuranceStatus;
  /** How many items the before side held. */
  readonly before: number;
  /** How many items the after side holds. */
  readonly after: number;
  /** How many items differ between the two sides. */
  readonly changed: number;
}

/** One positioned reason a category is not preserved. */
export interface MigrationAssuranceFinding {
  readonly category: MigrationAssuranceCategory;
  /** A stable code, such as `assurance.url-lost`; a code is never reused for another meaning. */
  readonly code: string;
  /** The address, source file, or path the finding names. */
  readonly path: string;
  readonly message: string;
  /** Where in the source the problem is, when it has a source file. */
  readonly pos?: SourcePos;
}

/** The whole record, one canonical JSON document. */
export interface MigrationAssurance {
  readonly version: 1;
  readonly source: MigrationAssuranceSource;
  readonly before: MigrationAssuranceSurface;
  readonly after: MigrationAssuranceSurface;
  /** Exactly the four categories, in `urls`, `content`, `order`, `rollback` order. */
  readonly categories: readonly MigrationAssuranceCategoryResult[];
  /** Every finding, sorted by category, then path, then code. */
  readonly findings: readonly MigrationAssuranceFinding[];
  /** True exactly when every category is `preserved`. */
  readonly passed: boolean;
}

/** One reason the reader refused a document, positioned by JSON Pointer. */
export interface MigrationAssuranceProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** What reading one document observed: the record, or every reason it was refused, never both. */
export interface MigrationAssuranceParseResult {
  readonly assurance?: MigrationAssurance;
  readonly problems: readonly MigrationAssuranceProblem[];
}
