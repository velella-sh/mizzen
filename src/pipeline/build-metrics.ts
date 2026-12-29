/**
 * Build profile assembly for the pipeline (#2686, #2701): turns the build's own timers and the selective writer's
 * file records into the versioned profile without adding work to an ordinary build.
 */
import type { BuildProfileReport, BuildProfileSubstageId, BuildProfileWorkers } from "../contracts/build-profile.ts";
import type { ContentManifestFile } from "../contracts/content-manifest.ts";
import { buildProfileReport } from "./profile.ts";

/** The measurements one non-cached build hands to {@link profileOfBuild}. */
export interface BuildProfileInput {
  readonly diagnose: boolean;
  readonly totalMs: number;
  readonly writeMs: number;
  readonly dataMs: number;
  readonly configMs: number;
  readonly modelWallMs: number;
  readonly modelTimings: { readonly discoverMs: number; readonly frontMatterMs: number; readonly markdownMs: number; readonly htmlMs: number };
  readonly driftMs: number;
  readonly trustMs: number;
  readonly toolsMs: number;
  readonly renderSettingsMs: number;
  readonly socialMs: number;
  readonly renderMs: number;
  readonly outputsMs: number;
  readonly outputTimes: readonly { readonly name: string; readonly ms: number }[];
  readonly outputTotals: ReadonlyMap<string, { readonly files: number; readonly bytes: number }>;
  readonly stagedFiles: readonly ContentManifestFile[];
  readonly pages: number;
  readonly renderedPages: number;
  readonly cachedPages: number;
  readonly workers?: BuildProfileWorkers | undefined;
}

/** The profile for one built site, or `undefined` when `--diagnose` is off. */
export function profileOfBuild(input: BuildProfileInput): BuildProfileReport | undefined {
  if (!input.diagnose) return undefined;
  const pageStageMs =
    input.modelTimings.discoverMs + input.modelTimings.frontMatterMs + input.modelTimings.markdownMs + input.modelTimings.htmlMs;
  const modelMs = Math.max(0, input.dataMs - input.configMs - pageStageMs);
  const modelBuildMs = Math.max(0, input.modelWallMs - pageStageMs);
  const measured = modelBuildMs + input.driftMs + input.trustMs + input.toolsMs + input.renderSettingsMs + input.socialMs;
  const substageMs: Record<BuildProfileSubstageId, number> = {
    "model-build": modelBuildMs,
    drift: input.driftMs,
    trust: input.trustMs,
    tools: input.toolsMs,
    "render-settings": input.renderSettingsMs,
    social: input.socialMs,
    other: Math.max(0, modelMs - measured),
  };
  const outputFacts = input.outputTimes.map((output) => {
    const total = input.outputTotals.get(output.name) ?? { files: 0, bytes: 0 };
    return { name: output.name, ms: output.ms, files: total.files, bytes: total.bytes };
  });
  const totalBytes = input.stagedFiles.reduce((sum, file) => sum + file.bytes, 0);
  return buildProfileReport({
    cached: false,
    totalMs: input.totalMs,
    writeMs: input.writeMs,
    stageMs: {
      config: input.configMs,
      discover: input.modelTimings.discoverMs,
      "front-matter": input.modelTimings.frontMatterMs,
      markdown: input.modelTimings.markdownMs,
      html: input.modelTimings.htmlMs,
      model: modelMs,
      render: input.renderMs,
      outputs: input.outputsMs,
    },
    substageMs,
    outputMs: outputFacts,
    pages: input.pages,
    renderedPages: input.renderedPages,
    cachedPages: input.cachedPages,
    files: input.stagedFiles.length,
    bytes: totalBytes,
    ...(input.workers === undefined ? {} : { workers: input.workers }),
  });
}

/** The profile for a whole-build cache hit: only config ran, no output ran, and the restored files give the totals. */
export function profileOfCacheHit(input: {
  readonly diagnose: boolean;
  readonly totalMs: number;
  readonly files: number;
  readonly bytes: number;
}): BuildProfileReport | undefined {
  if (!input.diagnose) return undefined;
  return buildProfileReport({
    cached: true,
    totalMs: input.totalMs,
    writeMs: 0,
    stageMs: { config: input.totalMs, discover: 0, "front-matter": 0, markdown: 0, html: 0, model: 0, render: 0, outputs: 0 },
    substageMs: { "model-build": 0, drift: 0, trust: 0, tools: 0, "render-settings": 0, social: 0, other: 0 },
    outputMs: [],
    pages: 0,
    renderedPages: 0,
    cachedPages: 0,
    files: input.files,
    bytes: input.bytes,
  });
}
