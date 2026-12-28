/**
 * Cache-kind selection for outputs without changing the theme-facing OutputBuild contract: the build registers the
 * enabled kinds for its own OutputBuild object, and outputs that cache ask for the directory only when their kind is on.
 */
import type { OutputBuild } from "../contracts/output.ts";
import type { CacheKind } from "./cache-controls.ts";

const KINDS = new WeakMap<OutputBuild, ReadonlySet<CacheKind>>();

/** Associates one build's output facts with the cache kinds it keeps. */
export function registerOutputCacheKinds(build: OutputBuild, kinds: readonly CacheKind[]): void {
  KINDS.set(build, new Set(kinds));
}

/** The cache folder for an output that uses `kind`, or `undefined` when that kind is not enabled. */
export function outputCacheDirFor(build: OutputBuild | undefined, kind: CacheKind): string | undefined {
  if (build?.cacheDir === undefined) return undefined;
  const kinds = KINDS.get(build);
  return kinds === undefined || kinds.has(kind) ? build.cacheDir : undefined;
}
