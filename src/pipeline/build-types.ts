/**
 * Public build options and results: the contract between `build()` and its callers, kept out of `build.ts` so the
 * pipeline's main file stays within its line budget.
 */
import type { BuildStageReport, Diagnostic, PreviewPolicy, SearchEfficiencyReport } from "../contracts/index.ts";
import type { BuildProfileReport } from "../contracts/build-profile.ts";
import type { ContentManifest } from "../contracts/content-manifest.ts";
import type { ModelResult } from "../model/build.ts";
import type { CacheKind } from "./cache-controls.ts";
import type { InvalidationPlan } from "./invalidation.ts";
import type { BuildTimings } from "./timings.ts";

/** Options of {@link build}. */
export interface BuildOptions {
  /** The site root: the folder that holds `mizzen.yml`. */
  readonly root: string;
  /** The folder the site is written to. Replaced as a whole: the old site stays until the new one is complete. */
  readonly out: string;
  /** The theme's root folder: its `src/index.ts`, and its `layouts/`, `chrome/`, and `components/` folders. */
  readonly themeRoot: string;
  /** Theme files to copy, as paths relative to `themeRoot`; each lands under `assets/theme/` with its hash in the name. */
  readonly themeFiles?: readonly string[];
  /** Layout for a page that names none in its front matter or in `defaults`. Without it such a page is an error. */
  readonly defaultLayout?: string;
  /** Folder the outputs are read from. Default: `src/outputs/` beside this file. */
  readonly outputsDir?: string;
  /** Reuse the output of an unchanged build from the cache. Off by default; `mizzen build` turns it on. */
  readonly cache?: boolean;
  /** Folder the cache lives in. Default: `<root>/.mizzen/cache`. Only used when `cache` is true. */
  readonly cacheDir?: string;
  /** Which cache kinds to keep when cache is true; default every kind. */
  readonly cacheKinds?: readonly CacheKind[];
  /** Prune the cache folder to at most this many bytes after the build; omitted means no extra cap. */
  readonly cacheMaxBytes?: number;
  /** Whether to compute and return {@link BuildResult.contents}; default true, and false skips it for CLI builds without `--diagnose`. */
  readonly contents?: boolean;
  /** Whether to build and persist `.mizzen/search-index.json` even when the cache is off; `mizzen build` turns it on. */
  readonly searchIndex?: boolean;
  /**
   * Worker threads for rendering pages and the cap for the parallel-output pool. `1`, the default, renders in this
   * process, byte for byte as before; `2` or more starts that many render workers, each loading the theme, and pages
   * are rendered in batches. A worker that fails renders its pages in this process with a diagnostic. There is no
   * config key for this: it is a machine setting, like a make job count, and `mizzen build --workers <n|auto>` is how
   * a person sets it.
   */
  readonly workers?: number;
  /**
   * Accept every record page's current URL and write `urls.lock.json`: a URL that changed keeps its old one as a
   * redirect. `mizzen build --update-urls` sets this; no other command writes the lock.
   */
  readonly updateUrls?: boolean;
  /**
   * Give every page its block ids and write `blocks.lock.json`: a block that declares one keeps it when it moves, and
   * one without a declaration gets a content-derived id. `mizzen build --update-blocks` sets this.
   */
  readonly updateBlocks?: boolean;
  /**
   * The as-of date, `YYYY-MM-DD`, from `--as-of`; it wins over the config's `asOf`. The build never reads the clock:
   * `--as-of today` is resolved by the CLI before it gets here.
   */
  readonly asOf?: string;
  /**
  /**
   * Explain each page rebuilt after a warm build in {@link BuildResult.report}: the changed input and the shortest
   * dependency chain to the page. `mizzen build --report` prints it; a build that rebuilt nothing reports nothing.
   */
  readonly report?: boolean;
  /**
   * Always compute an {@link BuildResult.invalidation} plan. A warm build that narrowed the work gives its narrow plan;
   * a cold build, a settings change, or an unreadable render cache gives a complete plan that names every output and the
   * reason the whole site ran. `mizzen build --diagnose` sets this so it can write `.mizzen/invalidation-plan.json`.
   */
  readonly diagnose?: boolean;
  /**
   * The site `base` this build is written under, from `--base`: `/preview/pr-1` builds the same pages and assets under
   * that path, so each preview gets its own. Wins over the config's `base`.
   */
  readonly basePath?: string;
  /**
   * The preview policy from `--preview-canonical`: every page is `noindex` and its canonical points at
   * `canonicalBase` and the page's own URL. Wins over `config.url` for the canonical; front matter `canonical_url`
   * still wins over both. It also carries the commit `--commit` or `GITHUB_SHA` names, for the manifest.
   */
  readonly preview?: PreviewPolicy;
  /**
   * The latest public build to compare this preview with: a built folder with its manifest, from `--baseline`. Only a
   * preview build uses it. The difference is written to `.mizzen/preview-diff.json` beside the preview, naming the
   * baseline's build hash; a preview without a baseline writes no such file.
   */
  readonly baseline?: string;
  /**
   * The audiences this variant may publish, from `--audience`. Empty or absent is the public default: only public
   * content is written, and a page, collection, or block marked private or audience-specific is left out.
   */
  readonly audience?: readonly string[];
  /**
   * A model already assembled by the caller with this build's config and plugins, so a caller that checked the
   * content first (such as `doctor`) does not assemble the model twice.
   */
  readonly model?: ModelResult;
}

/** What {@link build} wrote and found. */
interface BuildResultBase {
  /** Absolute path of the output folder. */
  readonly out: string;
  /** Every file written, relative to `out`, sorted by path. */
  readonly files: readonly string[];
  /** Every finding of the build, sorted. The site is written even when there are errors; the caller decides whether to fail. */
  readonly diagnostics: readonly Diagnostic[];
  /** Doc pages the build rendered, rather than read from the per-page render cache. */
  readonly renderedPages: number;
  /** Doc pages served from the per-page render cache in this build. */
  readonly cachedPages: number;
  /**
   * Where this build spent its wall time. Absent on a whole-build cache hit, where no stage ran: the output was
   * restored from the cache.
   */
  readonly timings?: BuildTimings | undefined;
  /**
   * What a warm build had to rebuild, from the dependency graph and the pages whose render key changed. Absent on a
   * cold build or when the settings changed, where every output is rebuilt and there is nothing to narrow.
   */
  readonly invalidation?: InvalidationPlan | undefined;
  /** Why each page was rebuilt, from `invalidation`, when `report` is on and a warm build narrowed the work. */
  readonly report?: string | undefined;
  /**
   * Each stage's independent inputs and outputs, with the code each reported. Absent unless `diagnose` is on: a normal
   * build carries no stage record, and `mizzen build --diagnose` writes it to `.mizzen/build-stages.json`.
   */
  readonly stages?: BuildStageReport | undefined;
  /**
   * Where this build spent its time, stage by stage and output by output. Absent unless `diagnose` is on:
   * `mizzen build --diagnose` writes it to `.mizzen/build-profile.json`.
   */
  readonly profile?: BuildProfileReport | undefined;
  /** The efficiency report, only with `--diagnose`; `mizzen build --diagnose` writes `.mizzen/search-efficiency.json`. */
  readonly search?: SearchEfficiencyReport | undefined;
}

/** What {@link build} wrote and found, with the content manifest. */
export interface BuildResult extends BuildResultBase {
  /**
   * The content manifest of the files this build wrote: each file's path, the SHA-256 of its bytes, and its size, plus
   * what the run did with the content-addressed store. `files` is content only, so two builds of the same input agree on
   * `contents.files`; `contents.store` counts what one run wrote, reused, linked, and copied.
   */
  readonly contents: ContentManifest;
}

/** What {@link build} returns when `contents: false` was requested. */
export interface BuildResultWithoutContents extends BuildResultBase {
  readonly contents?: ContentManifest | undefined;
}
