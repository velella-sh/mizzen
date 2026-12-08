/**
 * The Explicit Build Stage Boundaries contract: what each stage of a build read and wrote, as a versioned
 * `BuildStageReport` that `mizzen build --diagnose` writes to `.mizzen/build-stages.json`.
 *
 * A build is a chain of stages, and each one declares its own inputs and outputs instead of reaching back into the
 * config, model, render, or outputs the stage before it happened to build. The report makes that seam observable: for
 * every stage it names the typed ports the stage consumed and produced, whether the stage ran, and the stable codes it
 * reported, so a hidden dependency shows up as a port no stage declares. A whole-build cache hit ran no stage, so every
 * stage but `config` is `skipped`.
 *
 * The runtime lives in `../pipeline/stages.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `BUILD_STAGE_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The eight stages of a build, in the order a build runs them. */
export type BuildStageId =
  | "config"
  | "discover"
  | "front-matter"
  | "markdown"
  | "html"
  | "model"
  | "render"
  | "outputs";

/** What one declared input or output of a stage is. */
export type BuildStagePortKind =
  | "config"
  | "file"
  | "directory"
  | "page"
  | "site"
  | "navigation"
  | "collection"
  | "theme"
  | "output";

/** Whether a stage ran in this build. */
export type BuildStageStatus = "ok" | "skipped" | "error";

/** One declared input or output of a stage: a stable id, what it is, its relative path, and optional facts. */
export interface BuildStagePort {
  /** Stable id of the port within its stage, such as `files` or `site`; a port is named once per stage and side. */
  readonly id: string;
  /** What the port stands for. */
  readonly kind: BuildStagePortKind;
  /** Path relative to the site root, an output URL, or `.`; never an absolute path, so moving a checkout changes nothing. */
  readonly path: string;
  /** SHA-256 of the port's canonical value, when the port has one, so two builds of the same input agree. */
  readonly digest?: string;
  /** How many things the port holds, such as discovered files or written files, when it is a count of many. */
  readonly count?: number;
}

/** One stage's explicit inputs and outputs, whether it ran, and what it reported. */
export interface BuildStage {
  readonly id: BuildStageId;
  readonly status: BuildStageStatus;
  /** The inputs the stage read, sorted by id. */
  readonly inputs: readonly BuildStagePort[];
  /** The outputs the stage produced, sorted by id. */
  readonly outputs: readonly BuildStagePort[];
  /** Stable diagnostic codes the stage reported, sorted; empty when it reported none. */
  readonly codes: readonly string[];
  /** Where the stage's first error is, when it reported one at a source location. */
  readonly pos?: SourcePos;
}

/** The report: every stage of the build, in canonical order, with its independent inputs and outputs. */
export interface BuildStageReport {
  /** The stages, one per {@link BuildStageId}, in canonical order. */
  readonly stages: readonly BuildStage[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface BuildStageProblem {
  /** JSON Pointer to the offending value, such as `/stages/2/status`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `build-stage.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface BuildStageParseResult {
  readonly report?: BuildStageReport;
  readonly problems: readonly BuildStageProblem[];
}
