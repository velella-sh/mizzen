import type { BuildProfileWorkers } from "../contracts/build-profile.ts";

/**
 * Where a build spent its wall time, in milliseconds.
 *
 * The phases are the ones a build can measure on its own boundary: reading the site and building its model, rendering
 * pages, running the outputs, and writing the site. `mizzen build --diagnose` turns them into the versioned profile and
 * splits the model phase between its stages; an ordinary build carries them for the benchmark only.
 */
export interface BuildTimings {
  /** Reading the site and building its model: config, discovery, front matter, Markdown, HTML, collections, evidence, and the cache reads that decide what to render. */
  readonly dataMs: number;
  /** Rendering pages through the theme, summed over every page the build rendered. */
  readonly renderMs: number;
  /** Running the outputs and checking their files, not counting the page renders they asked for. */
  readonly outputsMs: number;
  /** Writing the site, the manifest, and the cache entry. */
  readonly writeMs: number;
  /** Worker spawn, site transfer, theme initialization, and render wait; present when `workers` above 1 used a pool. */
  readonly workers?: BuildProfileWorkers;
}
