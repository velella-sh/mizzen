/**
 * The Low-Touch Upgrades contract (`0213-upgrade-simplification`, #2248, #2249, #2250, #2251): one versioned record that
 * says what moving a site from the Mizzen version it pins to the version running requires, and where each requirement
 * is. `mizzen doctor` reads the site's `package.json`, builds the report, reports its `upgrade.*` findings, and includes
 * the same document in its JSON output, so an upgrade is reviewed from one deterministic artifact instead of memory.
 *
 * A report names the version it starts at and the version it ends at, the areas an upgrade can touch, one step per
 * area, and every positioned diagnostic. A step is `required`, `optional`, or `none`, so a site that needs no manual
 * change says so rather than leaving the reader to infer it. A reader that meets a version, key, scope, or status it
 * does not know refuses the document instead of guessing.
 *
 * These types are type-only. The builder, serializer, and reader live in `../upgrade/report.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The areas one upgrade can touch, in the order a report lists them. */
export type UpgradeScope = "package" | "config" | "content" | "theme" | "outputs" | "contracts";

/** How far the site's declared version is from the running engine. */
export type UpgradeStatus = "current" | "upgrade" | "unknown";

/** What one area needs: an action, an optional action, or nothing. */
export type UpgradeStepStatus = "required" | "optional" | "none";

/** One side of the report: a version, where it came from, and where it was declared. */
export interface UpgradeVersion {
  /** The version as `major.minor.patch`; empty when the site declares none. */
  readonly version: string;
  /** `package.json` for the site's pin, `engine` for the running engine, or `none` when the site declares no version. */
  readonly source: "package.json" | "engine" | "none";
  /** The `package.json` position of the declared range, when an upgrade report says where to change it. */
  readonly pos?: SourcePos;
}

/** One area's outcome: what the upgrade needs there, and where a reader acts. */
export interface UpgradeStep {
  /** A stable code, such as `upgrade.package`; a code is never reused for another meaning. */
  readonly code: string;
  /** The area this step covers. */
  readonly scope: UpgradeScope;
  /** What the area needs. */
  readonly status: UpgradeStepStatus;
  /** One sentence a reader acts on. */
  readonly detail: string;
  /** Where the change belongs, when the step names one file. */
  readonly pos?: SourcePos;
}

/** One positioned finding the report carries, with the stable code `mizzen doctor` also prints. */
export interface UpgradeDiagnostic {
  /** A stable code, such as `upgrade.package-behind`; a code is never reused for another meaning. */
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  /** What is wrong and what to do instead, in one sentence. */
  readonly message: string;
  /** How to fix it, when the fix is one command or one edit. */
  readonly help?: string;
  /** Where in the source the problem is, when it has a source file. */
  readonly pos?: SourcePos;
}

/** One upgrade window: the version it starts at, the version it ends at, and what each area needs. */
export interface UpgradeReport {
  readonly version: 1;
  /** The version the site declares, or `none` when it declares none. */
  readonly from: UpgradeVersion;
  /** The running engine's version. */
  readonly to: UpgradeVersion;
  /** `current` when the two versions agree, `upgrade` when they differ, `unknown` when the site declares none. */
  readonly status: UpgradeStatus;
  /** Exactly one step per {@link UpgradeScope}, in canonical order. */
  readonly steps: readonly UpgradeStep[];
  /** Every finding the window produced, in canonical order. */
  readonly diagnostics: readonly UpgradeDiagnostic[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer. */
export interface UpgradeProblem {
  /** JSON Pointer to the offending value, such as `/steps/2/scope`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `upgrade-report.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface UpgradeParseResult {
  readonly report?: UpgradeReport;
  readonly problems: readonly UpgradeProblem[];
}
