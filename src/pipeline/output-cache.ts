/**
 * Cache-kind selection for outputs without changing the theme-facing OutputBuild contract: the build registers the
 * enabled kinds for its own OutputBuild object, and outputs that cache ask for the directory only when their kind is on.
 */
import type { OutputBuild } from "../contracts/output.ts";
import type { CacheKind } from "./cache-controls.ts";

const KINDS = new WeakMap<OutputBuild, ReadonlySet<CacheKind>>();

/** Creates the output facts for one build and associates them with the cache kinds it keeps. */
export function outputBuildOf(input: {
  readonly root: string;
  readonly workers: number;
  readonly themeRoot: string;
  readonly renderedHtmlHashes?: OutputBuild["renderedHtmlHashes"];
  readonly themeSocial?: OutputBuild["themeSocial"];
  readonly cacheRoot?: string;
  readonly kinds: readonly CacheKind[];
}): OutputBuild {
  const build: OutputBuild = {
    root: input.root,
    workers: input.workers,
    themeRoot: input.themeRoot,
    ...(input.renderedHtmlHashes === undefined ? {} : { renderedHtmlHashes: input.renderedHtmlHashes }),
    ...(input.themeSocial === undefined ? {} : { themeSocial: input.themeSocial }),
    ...(input.cacheRoot === undefined ? {} : { cacheDir: input.cacheRoot }),
  };
  if (input.cacheRoot !== undefined) KINDS.set(build, new Set(input.kinds));
  return build;
}

/** The cache folder for an output that uses `kind`, or `undefined` when that kind is not enabled. */
export function outputCacheDirFor(build: OutputBuild | undefined, kind: CacheKind): string | undefined {
  if (build?.cacheDir === undefined) return undefined;
  const kinds = KINDS.get(build);
  return kinds === undefined || kinds.has(kind) ? build.cacheDir : undefined;
}
