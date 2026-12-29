/**
 * The Real-Profile Optimization contract: where one build spent its wall time, as a versioned `BuildProfileReport`
 * that `mizzen build --diagnose` writes to `.mizzen/build-profile.json`, and the committed profile corpus that records a
 * measured ceiling per stage and output.
 *
 * A profile is a measurement, not a claim: every value is the whole milliseconds one stage or one output took, and the
 * report names the three largest as bottlenecks. The corpus is the reference a later build is compared against: it
 * names a site, its page count, and the ceiling each stage and output may spend, so an optimization is measured before
 * and after instead of asserted. A number over its ceiling is a `profile.regressed` finding at the corpus's own line.
 *
 * The runtime lives in `../pipeline/profile.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `BUILD_PROFILE_VERSION` in `version.ts`.
 */
import type { BuildStageId } from "./build-stage.ts";
import type { SourcePos } from "./source.ts";

/** The version of the report and the corpus this build writes and reads. */
export type BuildProfileVersion = 1;

/** One stage's measured wall time, in whole milliseconds. */
export interface BuildProfileStage {
  readonly id: BuildStageId;
  readonly ms: number;
}

/** One substage of the model stage's unmeasured remainder, so the model total is never a black box. */
export type BuildProfileSubstageId = "model-build" | "drift" | "trust" | "tools" | "render-settings" | "social" | "other";

/** One model substage's measured wall time, in whole milliseconds. */
export interface BuildProfileSubstage {
  readonly id: BuildProfileSubstageId;
  readonly ms: number;
}

/** One output's measured wall time, in whole milliseconds, not counting the page renders it asked for. */
export interface BuildProfileOutput {
  readonly name: string;
  readonly ms: number;
  /** Files this output produced that remain in the final output; absent from older version 1 reports. */
  readonly files?: number;
  /** Bytes this output produced that remain in the final output; absent from older version 1 reports. */
  readonly bytes?: number;
}

/** One output's artifact size, as the report's largest-output summary names it. */
export interface BuildProfileOutputSize {
  readonly name: string;
  readonly files: number;
  readonly bytes: number;
}

/** One of the largest measured costs of a build, as the report names it. */
export interface BuildProfileBottleneck {
  /** Whether the cost belongs to a stage or to one output inside the outputs stage. */
  readonly kind: "stage" | "output";
  /** The stage id or the output name. */
  readonly id: string;
  readonly ms: number;
  /** The cost's share of `totalMs`, rounded to three decimals; `0` when the build measured no time. */
  readonly share: number;
}

/** What the build measured, so a profile is read with the shape of the site it came from. */
export interface BuildProfileCounts {
  /** Source pages in the model. `0` on a whole-build cache hit, where no page was assembled. */
  readonly pages: number;
  /** Doc pages rendered rather than read from the per-page render cache. */
  readonly renderedPages: number;
  /** Doc pages read from the per-page render cache. */
  readonly cachedPages: number;
}

/** The render pool's setup and wait times, when a build used worker threads for rendering. */
export interface BuildProfileWorkers {
  /** The worker threads the pool was asked to start. */
  readonly count: number;
  /** Creating the worker threads, in whole milliseconds. */
  readonly spawnMs: number;
  /** Serializing the site snapshot once and sending it to every worker, in whole milliseconds. */
  readonly transferMs: number;
  /** Waiting for every worker to load the theme and report ready or fail, in whole milliseconds. */
  readonly initMs: number;
  /** Waiting for worker page results while outputs rendered pages, in whole milliseconds. */
  readonly renderWaitMs: number;
}

/** One build's measured profile. */
export interface BuildProfileReport {
  readonly version: BuildProfileVersion;
  /** True on a whole-build cache hit, where the output was restored and no stage but config ran. */
  readonly cached: boolean;
  /** The build's whole wall time, in whole milliseconds. */
  readonly totalMs: number;
  /** Publishing the site and its manifest and cache entry; it happens after the outputs stage, so no stage owns it. */
  readonly writeMs: number;
  /** Every stage, one per {@link BuildStageId}, in canonical order. */
  readonly stages: readonly BuildProfileStage[];
  /** Every model substage, in canonical order, whose times add up to the model stage; absent from older version 1 reports. */
  readonly substages?: readonly BuildProfileSubstage[];
  /** Every output that ran, sorted by name; empty on a cache hit or when every output is turned off. */
  readonly outputs: readonly BuildProfileOutput[];
  /** Up to three largest costs, highest first, then by id; empty when the build measured no time. */
  readonly bottlenecks: readonly BuildProfileBottleneck[];
  /** Every file the build wrote, including assets and build records; absent from older version 1 reports. */
  readonly files?: number;
  /** Total bytes of every file the build wrote; absent from older version 1 reports. */
  readonly bytes?: number;
  /** Up to three largest outputs by bytes, then files, then name; absent from older version 1 reports. */
  readonly largestOutputs?: readonly BuildProfileOutputSize[];
  readonly counts: BuildProfileCounts;
  /** Worker setup and render wait, present when the build started a render pool (`workers` above 1 with an uncached doc page). */
  readonly workers?: BuildProfileWorkers;
}

/** One reason a serialized profile is not the shape this version reads. */
export interface BuildProfileProblem {
  /** JSON Pointer to the offending value, such as `/stages/2/ms`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `build-profile.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized profile: the report only when every value passed. */
export interface BuildProfileParseResult {
  readonly report?: BuildProfileReport;
  readonly problems: readonly BuildProfileProblem[];
}

/** The ceilings one build of a recorded site may spend, in whole milliseconds. */
export interface ProfileCorpusBudgets {
  /** The ceiling for the build's whole wall time. */
  readonly totalMs: number;
  /** One ceiling per stage; every stage id is required, so a stage cannot hide without one. */
  readonly stages: Readonly<Record<BuildStageId, number>>;
  /** One ceiling per recorded output, by name; an output the build runs without one here is left alone. */
  readonly outputs: Readonly<Record<string, number>>;
  /** The ceiling for publishing the output; optional for older corpora. */
  readonly writeMs?: number;
  /** The ceiling for the total number of files the build writes; optional for older corpora. */
  readonly files?: number;
  /** The ceiling for the total bytes the build writes; optional for older corpora. */
  readonly bytes?: number;
  /** One file-count ceiling per recorded output, by name; optional for older corpora. */
  readonly outputFiles?: Readonly<Record<string, number>>;
  /** One byte-ceiling per recorded output, by name; optional for older corpora. */
  readonly outputBytes?: Readonly<Record<string, number>>;
}

/** A committed reference profile: the site it measured, its page count, and the ceilings a build may spend. */
export interface ProfileCorpus {
  readonly version: BuildProfileVersion;
  readonly format: "mizzen-profile-corpus";
  /** The fixture the profile was recorded from, relative to the repository root, `/`-separated. */
  readonly site: string;
  /** The doc pages the recorded build assembled; a different count names a different site. */
  readonly pages: number;
  readonly budgets: ProfileCorpusBudgets;
}

/** One reason a corpus is refused or a build regressed. */
export interface ProfileCorpusProblem {
  /** JSON Pointer to the offending value, such as `/budgets/stages/render`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `profile-corpus.unknown-key` or `profile.regressed`. */
  readonly code: string;
  /** What is wrong and what to do instead, in one sentence. */
  readonly message: string;
  /** Where the value is in the corpus file, when the corpus was read with positions. */
  readonly pos?: SourcePos;
}

/** The result of reading a corpus: the corpus only when every value passed. */
export interface ProfileCorpusParseResult {
  readonly corpus?: ProfileCorpus;
  readonly problems: readonly ProfileCorpusProblem[];
}
