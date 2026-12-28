import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, CONFIG_FILE } from "../config/load.ts";
import { normalizeBase } from "../content/permalink.ts";
import { EVIDENCE_REPORT_PATH, evidenceReport } from "../evidence/report.ts";
import { loadLockedEvidence } from "../evidence/store.ts";
import { loadFederation } from "../federation/lock.ts";
import { discover } from "../content/discover.ts";
import type { BuildStageReport, Diagnostic, OutputFile, OutputThemeSocial, Page, PageStale, PreviewPolicy, SearchEfficiencyReport, Site } from "../contracts/index.ts";
import { buildModel, repositoryFolder, type ModelResult } from "../model/build.ts";
import { listCalendarsOf } from "../calendar/links.ts";
import { writeUrlsLock } from "../data/urls-lock.ts";
import { writeBlocksLock } from "../blocks/lock.ts";
import { diffReadBuilds } from "../diff/index.ts";
import { readBuild, type Build } from "../diff/builds.ts";
import { MANIFEST_PATH, PREVIEW_DIFF_PATH, recordBuildHash } from "../outputs/build-hash.ts";
import { atPublicBase, PREVIEW_REPORT_PATH, previewDiffReport, previewReport } from "./preview.ts";
import { driftPagesOf, driftRoot } from "../outputs/drift-report.ts";
import { trustAsOf, trustPagesOf, trustRoot } from "../outputs/trust.ts";
import { CODE_CONFIG_FILE, loadCodeConfig, runModelHooks, runOutputsHooks } from "../plugins/hooks.ts";
import { pluginInputs } from "../plugins/dependencies.ts";
import { createCssBundler, type CssBundle } from "../render/css.ts";
import { loadRegistry } from "../render/registry.ts";
import { resolveThemeSocial } from "../render/theme-social.ts";
import { copyAssets } from "./assets.ts";
import { loadOutputEntries } from "./outputs-load.ts";
import { runOutputs } from "./outputs-parallel.ts";
import { buildIslandModules, islandUrl } from "../render/islands.ts";
import { cacheKey, cacheRootOf, includedSnippets, renderSettingsKey, restoreCache, writeCache, type CacheEntryFile } from "./cache.ts";
import { createDiagnostics, sortDiagnostics, type Diagnostics } from "./diagnostics.ts";
import { stalePageStates } from "../stale/diagnostics.ts";
import { applyVersionRouting } from "../versions/apply.ts";
import { buildDependencyGraph } from "./dependency-graph.ts";
import { dependencySliceStore, type DependencySliceStoreWithPrune } from "./dependency-slices.ts";
import { planInvalidation, formatActionableBuildReport, type InvalidationPlan } from "./invalidation.ts";
import { pruneRenderCache, pruneRenderEntries, readRenderInputs, recordKeyOf, recordShapeOf, renderCache, renderPageKey, writeRenderInputs, type RenderCache, type RenderCacheEntry } from "./render-cache.ts";
import { EXAMPLES_LOCK_FILE, pinnedExamplesOf, readExamplesLock } from "../examples/pinned.ts";
import { plannedSocialImages } from "../social/plan.ts";
import { createRenderPool, isRenderClosedError, renderOnePage, type RenderPool, type RenderedPage } from "./parallel.ts";
import { RenderPoolRun } from "./render-pool-run.ts";
import { buildPageTools, TOOL_ISLANDS_KEY } from "../tools/props.ts";
import { placeholderDiagnostics } from "./placeholder-diagnostic.ts";
import { buildStageReport, themeDigest, type BuildStageFacts } from "./stages.ts";
import { buildProfileReport } from "./profile.ts";
import type { BuildProfileReport, BuildProfileWorkers } from "../contracts/build-profile.ts";
import { contentManifestOf } from "./contents.ts";
import { previousOutput, selectiveWriter, withDependencyCounts, withWriteCounts, type PreviousOutput, type WriteCounts } from "./writes.ts";
import type { BuildTimings } from "./timings.ts";

export type { BuildTimings } from "./timings.ts";
import type { ContentManifest } from "../contracts/content-manifest.ts";
import { CONTENT_MANIFEST_VERSION } from "../contracts/version.ts";
import { persistSearchIndex, searchBuildOf } from "../search-efficiency/build.ts";
import { optionalFontFaces, optionalFonts } from "./optional-fonts.ts";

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
export interface BuildResult {
  /** Absolute path of the output folder. */
  readonly out: string;
  /** Every file written, relative to `out`, sorted by path. */
  readonly files: readonly string[];
  /**
   * The content manifest of the files this build wrote: each file's path, the SHA-256 of its bytes, and its size, plus
   * what the run did with the content-addressed store. `files` is content only, so two builds of the same input agree on
   * `contents.files`; `contents.store` counts what one run wrote, reused, linked, and copied.
   */
  readonly contents: ContentManifest;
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
  readonly search?: SearchEfficiencyReport | undefined;}

/** The default folder of outputs: `src/outputs/` beside this file's folder. */
const OUTPUTS_DIR = fileURLToPath(new URL("../outputs/", import.meta.url));

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** True for a path an output may write: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
function isInside(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}


/**
 * Puts `staging` in place of `out`. The old folder is moved aside first and removed only once the new one is in
 * place, so a failed swap puts the old site back.
 */
async function commit(staging: string, out: string): Promise<void> {
  const replaced = `${staging}-replaced`;
  const hadOld = await exists(out);
  if (hadOld) await rename(out, replaced);
  try {
    await rename(staging, out);
  } catch (err) {
    if (hadOld) await rename(replaced, out);
    throw err;
  }
  if (hadOld) await rm(replaced, { recursive: true, force: true });
}

/** Fails when `out` is the source folder or sits inside it under a name discovery would not skip. */
function assertOutOutsideSource(sourceDir: string, out: string): void {
  const rel = relative(sourceDir, out);
  const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  if (inside && (rel === "" || !/^[_.]/.test(rel.split(sep)[0] ?? ""))) {
    throw new TypeError(
      `build: the output folder "${out}" is inside the source folder "${sourceDir}"; name it with a leading "_" (such as _site) or put it outside.`,
    );
  }
}

/**
 * Builds the site: model, theme, outputs, and write.
 *
 * The site's plugins run in the build, in the order `mizzen.config.ts` lists them: `content` on every page while the
 * model is assembled, `model` on the finished site before anything renders, `outputs` on the files the outputs produced
 * before any of them is written. A hook that fails is an error naming its plugin, and the build carries on with the
 * value it had.
 *
 * Every output runs first, in file-name order, and its files are checked in memory: a path outside the output folder
 * is an error, and so is a path two outputs both write; the first one wins. Then the site's assets are copied and the
 * output files written, all into a staging folder beside `out`. A site file wins over an output file at the same path:
 * the output's file is skipped, with no diagnostic. Only when the staging folder is complete is it swapped in, so `out`
 * is never half-written. Outputs switched off by `outputs` in the config do not run.
 *
 * With `cache`, a build whose config, source, navigation, theme, outputs, layout options, engine version, and plugin
 * declarations are unchanged restores the previous output instead of building again. Config and navigation are in the
 * same key as the pages, so changing either invalidates every page. When that whole-build entry misses, each page's
 * Markdown parse is kept under `<cache>/pages/` and keyed by its expanded body, body line, plugin names and orders, and
 * the engine version, so only the pages that changed are parsed again. A site whose code file lists a plugin that
 * declares no inputs always builds cold: what the plugin reads cannot be part of the key, so a hit could restore stale
 * output.
 *
 * With `workers` above 1, pages render in worker threads, and the site written is byte for byte the one a single
 * process writes. A worker that fails renders its pages in this process, with a `render.worker-failed` warning.
 *
 * A preview build (`preview`) also writes `.mizzen/doctor.json`: its diagnostics with codes and positions, the counts
 * of each severity, and the base and canonical that name the preview, so CI reads the result from the output itself.
 *
 * Problems in the content and the theme come back as diagnostics; a throw means a bug, such as an output or layout
 * that threw, and leaves `out` as it was. `out` must not be the source folder nor sit inside it, unless its name
 * starts with `_` or `.`, which discovery skips.
 */
export async function build(options: BuildOptions): Promise<BuildResult> {
  const startedAt = performance.now();
  const diagnostics = createDiagnostics();
  const root = resolve(options.root);
  const out = resolve(options.out);
  const themeRoot = resolve(options.themeRoot);
  const outputsDir = resolve(options.outputsDir ?? OUTPUTS_DIR);
  const workers = options.workers ?? 1;
  if (!Number.isInteger(workers) || workers < 1) {
    throw new TypeError(`build: workers must be a whole number of at least 1, not ${String(options.workers)}.`);
  }

  // The config is read before the cache so the source folder is known without building the model.
  const basePath = options.basePath === undefined ? undefined : normalizeBase(options.basePath);
  const preview = options.preview;
  // A preview may be compared with the public build it replaces. The baseline is read before the cache key because the
  // diff report it produces is part of the output: another public build must not be answered by the old entry. A
  // folder without a manifest is a usage error that says how to fix it, never a report of nothing.
  const baseline =
    preview === undefined || options.baseline === undefined
      ? undefined
      : await readBuild(resolve(options.baseline), options.baseline);
  const loadedConfig = loadConfig(root);
  const loaded = {
    ...loadedConfig,
    config: {
      ...loadedConfig.config,
      ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
      ...(basePath === undefined ? {} : { base: basePath }),
    },
  };
  // The config is loaded once, here, and handed to the model, so the build has one source for it (#2127). The model
  // receives the raw config and applies `--as-of`, `--base`, and the network's base itself, exactly as it did when it
  // loaded the file, so a network site's base is unchanged.
  for (const d of loadedConfig.diagnostics) diagnostics.report(d);
  const sourceDir = resolve(root, loaded.config.source);
  assertOutOutsideSource(sourceDir, out);
  const evidence = await loadLockedEvidence(root);
  // Federated knowledge is a build input: a changed lock or bundle is a different key, and a normal build reads only the
  // local lock and bytes. A site without the key loads nothing.
  const federationInput =
    loaded.config.federation === undefined ? undefined : await loadFederation(root).catch(() => undefined);
  const recordedExamples = loaded.config.examples?.pinned === true
    ? await readExamplesLock(root).catch((error: Error) => {
        diagnostics.error("examples.invalid-lock", `Cannot read ${EXAMPLES_LOCK_FILE}: ${error.message}`);
        return undefined;
      })
    : undefined;

  // Stale state compares each page's covered files with the committed review lock, never with git or a clock. It is
  // read before the cache key because a covered file or the lock can change while every source file stays the same.
  // It is an enrichment: a build that cannot read it still writes the site.
  const staleBySource = await stalePageStates(root).catch((): Map<string, PageStale> => new Map());
  const repositoryDir = repositoryFolder(loaded.config.repository?.dir);
  const staleByRepositorySource = new Map([...staleBySource].map(([file, stale]) => [posix.join(repositoryDir, file), stale]));

  // The site's code file is read before the cache: its plugin declarations are part of the key, and a plugin that
  // declares no inputs means the build cannot be cached. Its problems are diagnostics, not a failed build, so they are
  // reported below whether the build runs or the cache restores their record.
  const code = await loadCodeConfig(root);
  // A code file that could not load may read modules the declarations cannot name, so nothing about it is cached.
  const codeFailed = code.diagnostics.some((finding) => finding.id === "plugin.load-failed");
  const pluginKey = codeFailed ? undefined : await pluginInputs(code.plugins, root).catch(() => undefined);

  const cacheRoot =
    options.cache === true && options.updateUrls !== true && options.updateBlocks !== true && pluginKey !== undefined && !diagnostics.hasErrors
      ? resolve(options.cacheDir ?? cacheRootOf(root))
      : undefined;
  let key: string | undefined;
  if (cacheRoot !== undefined) {
    key = await cacheKey({
      root,
      sourceDir,
      config: loaded.config,
      themeRoot,
      outputsDir,
      out,
      ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
      ...(options.themeFiles === undefined ? {} : { themeFiles: options.themeFiles }),
      stale: JSON.stringify([...staleBySource]),
      ...(evidence === undefined ? {} : { evidence: evidence.fingerprint }),
      ...(federationInput?.loaded.fingerprint === undefined ? {} : { federation: federationInput.loaded.fingerprint }),
      examplesKey: recordedExamples?.digest,
      ...(pluginKey === undefined ? {} : { pluginKey }),
      ...(preview === undefined ? {} : { preview }),
      ...(baseline === undefined ? {} : { baseline: baseline.hash }),
      ...(options.audience === undefined ? {} : { audience: options.audience }),
    }).catch(() => undefined);
    if (key !== undefined) {
      const hit = await restoreCache(cacheRoot, key, out).catch(() => undefined);
      if (hit !== undefined) {
        try {
          await commit(hit.staging, out);
          // Nothing had to rebuild: the cache entry was the whole output. `--diagnose` records that as an empty plan
          // and a stage record in which only the config stage ran.
          const elapsedMs = performance.now() - startedAt;
          const empty = options.diagnose === true
            ? {
                profile: buildProfileReport({
                  cached: true,
                  totalMs: elapsedMs,
                  writeMs: 0,
                  stageMs: { config: elapsedMs, discover: 0, "front-matter": 0, markdown: 0, html: 0, model: 0, render: 0, outputs: 0 },
                  outputMs: [],
                  pages: 0,
                  renderedPages: 0,
                  cachedPages: 0,
                }),
                invalidation: { complete: false, reasons: [], changes: [], outputs: [], collections: [] } as InvalidationPlan,
                stages: buildStageReport({
                  configPath: CONFIG_FILE,
                  config: loaded.config,
                  overrides: {
                    ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
                    ...(basePath === undefined ? {} : { base: basePath }),
                    ...(preview === undefined ? {} : { preview }),
                    ...(options.audience === undefined ? {} : { audience: options.audience }),
                  },
                  sourcePath: relative(root, sourceDir).split("\\").join("/") || ".",
                  filter: { include: loaded.config.include, exclude: loaded.config.exclude },
                  filePaths: [],
                  pages: [],
                  nav: {},
                  collections: {},
                  theme: { name: "", digest: "" },
                  renderedPages: 0,
                  cachedPages: 0,
                  outputFiles: hit.files,
                  diagnostics: [...hit.diagnostics],
                  cached: true,
                }),
              }
            : {};
          // The entry recorded each file's blob and size, so a hit needs no second read to describe its content.
          const contents: ContentManifest = {
            version: CONTENT_MANIFEST_VERSION,
            files: hit.contents.map((file) => ({ path: file.path, sha256: file.sha256, bytes: file.bytes })).sort((a, b) => byCodePoint(a.path, b.path)),
            store: hit.store,
          };
          return { out, files: hit.files, contents, diagnostics: [...hit.diagnostics], renderedPages: 0, cachedPages: 0, ...empty };
        } catch {
          // A cache entry that cannot be put in place is no better than no entry: build cold below.
        } finally {
          await rm(hit.staging, { recursive: true, force: true });
        }
      }
    }
  }

  // The per-page render cache answers a narrower question than the whole-build cache: with the settings unchanged,
  // which pages still render to the bytes they had? Its key covers the config, navigation, data, theme, outputs, and
  // every page's front matter but not a page's body, so a body-only edit retires that one page and nothing else.
  const renderRoot = cacheRoot === undefined ? undefined : join(cacheRoot, "render");
  for (const d of code.diagnostics) diagnostics.report(d);

  // The config stage is everything from the start until the model is asked to build: reading the config, the overrides,
  // the evidence and federation locks, and the cache key and restore decision. The model's own timers split the rest.
  const configMs = performance.now() - startedAt;
  const model = options.model ?? await buildModel(root, {
    loaded: loadedConfig.config,
    ...(cacheRoot === undefined ? {} : { pageCacheDir: join(cacheRoot, "pages") }),
    plugins: code.plugins,
    ...(options.updateUrls === true ? { updateUrls: true } : {}),
    ...(options.updateBlocks === true ? { updateBlocks: true } : {}),
    ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
    ...(basePath === undefined ? {} : { base: basePath }),
    ...(preview === undefined ? {} : { preview }),
    ...(options.audience === undefined ? {} : { audience: options.audience }),
  });
  for (const d of model.diagnostics) diagnostics.report(d);

  // The model hooks run once, on the assembled site and before anything is rendered from it.
  const hookedModel = await runModelHooks(code.plugins, model.site);
  for (const d of hookedModel.diagnostics) diagnostics.report(d);
  // Version routing decides what the public build writes: the default release also answers at the unprefixed URL and
  // current docs stay out of the output while a release is default. The model keeps one page per source file.
  const versioned = applyVersionRouting(hookedModel.value.pages, hookedModel.value.data.versions, hookedModel.value.config.base);
  for (const d of versioned.diagnostics) diagnostics.report(d);
  let hookedSite: Site = versioned.pages === hookedModel.value.pages ? hookedModel.value : { ...hookedModel.value, pages: versioned.pages };
  if (recordedExamples !== undefined) {
    const pages = await Promise.all(hookedSite.pages.map(async (page) => {
      const examples = await pinnedExamplesOf(page, hookedSite.config.base, recordedExamples.lock);
      return examples === undefined ? page : { ...page, examples };
    }));
    hookedSite = { ...hookedSite, pages };
  }
  // With `examples.execute`, a build runs the opt-in examples itself and attaches their evidence to each page, so the
  // HTML, `examples.json`, every page JSON, and a proof read one map. The lock is checked first; a missing one stops the
  // run with one error and attaches nothing. A pinned build never executes, so this runs only when asked.
  if (hookedSite.config.examples?.execute === true) {
    const { runSiteExamples } = await import("../examples/site.ts");
    const cacheDir = options.cache === true ? join(options.cacheDir ?? cacheRootOf(root), "examples") : undefined;
    const { exampleCache } = await import("../pipeline/examples/cache.ts");
    const ran = await runSiteExamples(hookedSite, {
      root,
      sourceDir,
      ...(cacheDir === undefined ? {} : { cache: exampleCache({ dir: cacheDir }) }),
      report: (finding) => diagnostics.report(finding),
    });
    hookedSite = ran.site;
  }
  // Attach the state and subscription links before hashing or handing pages to a render worker.
  const site: Site =
    staleByRepositorySource.size === 0 && Object.keys(hookedSite.config.calendars ?? {}).length === 0
      ? hookedSite
      : {
          ...hookedSite,
          pages: hookedSite.pages.map((page) => {
            const stale = staleByRepositorySource.get(page.source.file);
            const list = listCalendarsOf(hookedSite, page);
            return stale === undefined && list === page.list ? page : {
              ...page,
              ...(stale === undefined ? {} : { stale }),
              ...(list === undefined ? {} : { list }),
            };
          }),
        };
  for (const d of await placeholderDiagnostics(site)) diagnostics.report(d);
  const externalEvidence = evidence === undefined ? undefined : evidenceReport(
    evidence,
    new Set(site.pages.filter((page) => page.kind === "doc").map((page) => page.url)),
    site.config.asOf,
  );

  // Trust and drift are computed once, from this build's pages, and handed to the theme through `site.data` before any
  // page renders. Outputs still run on the raw site, so `trust.json` and `drift.json` keep their own provenance; the
  // entries the theme shows are the same levels and reasons, from the same build. A site that supplies `trust` or
  // `drift` itself keeps its value: data wins over a derived fact.
  let renderSite = site;
  /** The evidence a page's theme reads, hashed per page: a review date comes from git, not from source bytes. */
  const evidenceByUrl = new Map<string, string>();
  if (site.pages.some((page) => page.kind === "doc")) {
    try {
      const evidence: Record<string, unknown> = {};
      if (!Object.hasOwn(site.data, "drift")) evidence.drift = await driftPagesOf(site, { root: driftRoot() });
      if (!Object.hasOwn(site.data, "trust")) {
        const asOf = trustAsOf();
        const trust = await trustPagesOf(site, {
          root: trustRoot(),
          ...(asOf === undefined ? {} : { asOf }),
        });
        evidence.trust = trust.pages;
      }
      if (Object.keys(evidence).length > 0) {
        renderSite = { ...site, data: { ...site.data, ...evidence } };
        const trustPages = evidence.trust as Record<string, unknown> | undefined;
        const driftPages = evidence.drift as Record<string, unknown> | undefined;
        for (const page of site.pages) {
          const own = JSON.stringify([trustPages?.[page.url] ?? null, driftPages?.[page.url] ?? null]);
          evidenceByUrl.set(page.url, createHash("sha256").update(own).digest("hex"));
        }
      }
    } catch {
      // Evidence is an enrichment: a build without it still writes the site, and the outputs report what they could not
      // measure. Nothing is fabricated in its place.
    }
  }

  // A page's tool module is compiled and checked before any page renders: the layout gets its URL as `props.tool`, handed
  // through `site.data` so the render workers see it too. A page's tool hash is part of its render key.
  const toolBuild = await buildPageTools(site, root);
  for (const d of toolBuild.diagnostics) diagnostics.report(d);
  if (toolBuild.islands.size > 0 && !Object.hasOwn(site.data, TOOL_ISLANDS_KEY)) {
    renderSite = { ...renderSite, data: { ...renderSite.data, [TOOL_ISLANDS_KEY]: Object.fromEntries(toolBuild.islands) } };
  }

  // Its key stands in for the collection sources with the site's shape (see `recordShapeOf`), so it is computed once the
  // model exists: a record's fields are keyed by the page that shows them, not by the settings every page shares.
  const settingsKey =
    renderRoot === undefined
      ? undefined
      : await renderSettingsKey({
          root,
          sourceDir,
          config: loaded.config,
          examplesKey: recordedExamples?.digest,
          themeRoot,
          outputsDir,
          ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
          ...(options.themeFiles === undefined ? {} : { themeFiles: options.themeFiles }),
          ...(pluginKey === undefined ? {} : { pluginKey }),
          ...(preview === undefined ? {} : { preview }),
          ...(options.audience === undefined ? {} : { audience: options.audience }),
          ...(Object.keys(site.collections).length === 0 ? {} : { recordShape: recordShapeOf(site) }),
        }).catch(() => undefined);
  /** The pages whose social image this build writes: their heads name it, so it is part of their render key. */
  const registry = await loadRegistry(themeRoot, { siteRoot: root, overrides: loaded.config.theme.overrides });
  for (const d of registry.diagnostics) diagnostics.report(d);
  // The theme's social hook runs once here, in the main thread, so the social output and every page's head read one answer.
  let themeSocial: OutputThemeSocial | undefined;
  if (registry.social !== undefined && loaded.config.social !== undefined) {
    const problems: Diagnostic[] = [];
    themeSocial = resolveThemeSocial(registry.social, loaded.config.theme.options ?? {}, problems);
    for (const d of problems) diagnostics.report(d);
  }
  const socialPages = await plannedSocialImages(site, root, { themeRoot, ...(themeSocial === undefined ? {} : { themeSocial }) });
  const recordKey = recordKeyOf(site);
  /** Every page's render key, computed once: the lookup, the write, and the prune of unused entries all read it. */
  const pageKeys = new Map<string, string>();
  const pageKeyOf = (page: Page): string => {
    let key = pageKeys.get(page.url);
    if (key === undefined && settingsKey !== undefined) {
      key = renderPageKey(
        settingsKey,
        page,
        options.defaultLayout,
        evidenceByUrl.get(page.url) ?? "",
        recordKey(page),
        page.dates === true ? site.config.asOf : undefined,
        socialPages.has(page.url) ? "1" : "",
        toolBuild.hashes.get(page.url) ?? "",
      );
      pageKeys.set(page.url, key);
    }
    return key ?? "";
  };
  const settingsDir = renderRoot === undefined || settingsKey === undefined ? undefined : join(renderRoot, settingsKey);
  const renderStore: RenderCache | undefined = settingsDir === undefined ? undefined : renderCache(settingsDir);
  const previousInputs = settingsDir === undefined ? {} : await readRenderInputs(settingsDir);
  const retiredSettings =
    renderRoot === undefined || settingsKey === undefined
      ? []
      : (await readdir(renderRoot).catch((): string[] => [])).filter((name) => name !== settingsKey);


  // Shared CSS, in cascade order: the theme's `styles/`, then every chrome part's `style.css`. A page adds its layout's
  // and its components' CSS. Bundles are collected here and written with the site.
  const bundler = createCssBundler({
    themeRoot,
    base: [
      ...registry.styles,
      ...Object.values(registry.chrome).flatMap((unit) => (unit.css === undefined ? [] : [unit.css])),
    ],
    urlBase: site.config.base,
  });
  const bundles = new Map<string, CssBundle>();

  /** Links the page's stylesheets just before `</head>`; the render stage is synchronous, so this happens after it. */
  const usedIslands = new Set<string>();
  const bundledSets = new Map<string, ReturnType<typeof bundler.page>>();
  const withCss = async (rendered: {
    html: string;
    css: readonly string[];
    islands?: readonly { src: string }[];
    skipFontPreloads?: readonly string[];
  }): Promise<string> => {
    for (const island of rendered.islands ?? []) usedIslands.add(island.src);
    // Stylesheets do not change during a build, and most pages use the same set: bundle each set once, not once per page.
    const setKey = rendered.css.join("\0");
    let bundled = bundledSets.get(setKey);
    if (bundled === undefined) {
      bundled = bundler.page(rendered.css);
      bundledSets.set(setKey, bundled);
    }
    const { base, page } = await bundled;
    const used = [base, page].filter((b): b is CssBundle => b !== undefined && b.css !== "");
    for (const b of used) bundles.set(b.path, b);
    if (used.length === 0) return rendered.html;
    const skipped = new Set((rendered.skipFontPreloads ?? []).map((family) => family.toLowerCase()));
    const preloads =
      base === undefined
        ? []
        : optionalFontFaces(base.css)
            .filter((face) => !skipped.has(face.family.toLowerCase()))
            .map((face) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${face.url}">`);
    const links = used.map((b) => `<link rel="stylesheet" href="${site.config.base}/${b.path}">`).join("");
    return rendered.html.replace(/<\/head>/i, () => `${preloads.join("")}${links}</head>`);
  };

  // The site's code file is code, not a site file: it is never copied into the output.
  const files = (await discover(sourceDir, { include: site.config.include, exclude: site.config.exclude })).filter(
    (file) => file.path !== CODE_CONFIG_FILE,
  );

  // Read every reusable render once, before the pool starts: a page served from the cache must not be prefetched.
  const cachedRenders = new Map<string, RenderCacheEntry>();
  if (renderStore !== undefined && settingsKey !== undefined) {
    await Promise.all(
      site.pages
        .filter((page) => page.kind === "doc")
        .map(async (page) => {
          const entry = await renderStore.get(pageKeyOf(page));
          if (entry !== undefined) cachedRenders.set(page.url, entry);
        }),
    );
  }

  // A snippet is not discovered, so a page whose render key missed does not say which include changed. The previous
  // build's hashes name it, so the plan carries the include's own causal chain instead of blaming the page file.
  const includeInputs: Record<string, string> = {};
  if (renderStore !== undefined) {
    for (const path of await includedSnippets(files, sourceDir)) {
      try {
        includeInputs[path] = createHash("sha256").update(await readFile(join(sourceDir, path))).digest("hex");
      } catch {
        includeInputs[path] = "";
      }
    }
  }

  // With the settings unchanged, the pages whose render key missed and the snippets whose bytes changed are the
  // changed inputs; the graph turns them into the outputs that must rebuild and the causal chain for each. With
  // `diagnose`, a build always records a plan, even one that rebuilt nothing, so the file says what happened.
  // Precise dependencies for a large site (#2220): a page whose render key matches is replayed from the slice the previous
  // build stored, so the graph does not read or parse it again. The key is the page's own render key, which already covers
  // the config, data, theme, and the page's whole model, so an unchanged page's analysis is unchanged. Only a warm build
  // with a cache root has slices; a cold build analyzes every page, as before.
  const slices: { keyOf: (page: Page) => string; store: DependencySliceStoreWithPrune } | undefined =
    cacheRoot === undefined || renderStore === undefined || settingsKey === undefined
      ? undefined
      : { keyOf: (page: Page): string => pageKeyOf(page), store: dependencySliceStore(join(cacheRoot, "deps")) };
  const narrowable = renderStore !== undefined && cachedRenders.size > 0 && retiredSettings.length === 0;
  let invalidation: InvalidationPlan | undefined;
  if (narrowable) {
    const changedPages = site.pages.filter((page) => page.kind === "doc" && !cachedRenders.has(page.url));
    const changedSnippets = Object.keys(includeInputs).filter((path) => previousInputs[path] !== includeInputs[path]);
    if (changedPages.length + changedSnippets.length > 0) {
      const graph = await buildDependencyGraph({ root, site, files, ...(slices === undefined ? {} : { slices }) }).catch(() => undefined);
      if (graph !== undefined) {
        invalidation = planInvalidation({
          graph: graph.graph,
          changes: [
            ...changedPages.map((page) => ({ kind: "changed" as const, path: page.source.file })),
            ...changedSnippets.map((path) => ({ kind: "changed" as const, path })),
          ],
        });
        if (graph.slices !== undefined) invalidation = withDependencyCounts(invalidation, graph.slices, graph.graph.edges.length);
      }
    } else if (options.diagnose === true) {
      // Every render was reused and no input changed, so nothing rebuilt: the honest plan is narrow with no outputs.
      invalidation = { complete: false, reasons: [], changes: [], outputs: [], collections: [] };
    }
  }
  if (options.diagnose === true && invalidation === undefined) {
    const graph = await buildDependencyGraph({ root, site, files, ...(slices === undefined ? {} : { slices }) }).catch(() => undefined);
    if (graph !== undefined) {
      invalidation = planInvalidation({
        graph: graph.graph,
        fullReason:
          retiredSettings.length > 0
            ? { kind: "unknown", detail: "A build setting changed, so every output was rebuilt from scratch." }
            : { kind: "unknown", detail: "This build had no reusable render, so every output was rebuilt from scratch." },
      });
      if (graph.slices !== undefined) invalidation = withDependencyCounts(invalidation, graph.slices, graph.graph.edges.length);
    }
  }

  // Reading the site and preparing the build is over; what is left is rendering pages, running the outputs, and writing.
  const dataMs = performance.now() - startedAt;

  let pool: RenderPool | undefined;
  let renderRun: RenderPoolRun | undefined;
  const docPages = site.pages.filter((page) => page.kind === "doc");
  // With one worker, pages render in this process exactly as before. With more, the pool starts rendering the doc
  // pages the html output will ask for while the outputs are still being loaded, then serves them from its results.
  // A pool that renders a page nobody asks for reports nothing: reporting happens when an output asks for the page.
  // The pool closes as soon as every doc page is rendered or cached; later requests use the memoized result, an open
  // pool for pages it never held, and this process once the pool has closed.
  if (workers > 1 && docPages.some((page) => !cachedRenders.has(page.url))) {
    pool = createRenderPool({
      themeRoot,
      siteRoot: root,
      overrides: loaded.config.theme.overrides,
      site: renderSite,
      registry,
      images: socialPages,
      ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
      workers,
    });
    renderRun = new RenderPoolRun({
      pool,
      docPages,
      cachedPages: cachedRenders,
      prefetch: site.config.outputs.html !== false,
    });
  }

  // Outputs may ask for the same page: render it once and report its diagnostics once.
  const renderedHtml = new Map<string, Promise<string>>();
  /** SHA-256 of each rendered document, so an output such as trust does not hash the whole site again. */
  const renderedHtmlHashes: Record<string, string> = {};
  let renderedPages = 0;
  let cachedPages = 0;
  /** Wall time spent rendering pages, and so not attributable to the outputs that asked for them. */
  let renderMs = 0;
  /** Wall time spent waiting for results from the render worker pool. */
  let workerRenderWaitMs = 0;
  const reportedLayouts = new Set<string>();
  /** Reports a page's rendering findings, once per missing layout for record pages only. */
  const reportRendered = (
    rendered: { readonly layout?: string; readonly diagnostics: readonly Diagnostic[] },
    page: Page,
  ): void => {
    for (const diagnostic of rendered.diagnostics) {
      // A collection's pages all share one template layout, and a list's pages share the layout its declaration chose,
      // so one error is enough for them (#234). A file page's layout is its own choice, and each keeps its diagnostic.
      if (diagnostic.id === "render.unknown-layout" && (page.record !== undefined || page.list !== undefined)) {
        const layout =
          rendered.layout ??
          /layout "([^"]+)"/.exec(diagnostic.message)?.[1];
        if (layout !== undefined) {
          if (reportedLayouts.has(layout)) continue;
          reportedLayouts.add(layout);
        }
      }
      diagnostics.report(diagnostic);
    }
  };
  const renderPaged = async (page: Page): Promise<string> => {
    const known = renderedHtml.get(page.url);
    if (known !== undefined) return known;
    const pending = (async () => {
      const cached = cachedRenders.get(page.url);
      if (cached !== undefined) {
        // The memo above keeps the page's html from here on; the stored copy would only double the heap while outputs run.
        cachedRenders.delete(page.url);
        cachedPages += 1;
        reportRendered(cached, page);
        renderRun?.markSettled(page);
        const html = await withCss({
          html: cached.html,
          css: cached.css,
          ...(cached.islands === undefined ? {} : { islands: cached.islands }),
          ...(cached.skipFontPreloads === undefined ? {} : { skipFontPreloads: cached.skipFontPreloads }),
        });
        renderedHtmlHashes[page.url] = createHash("sha256").update(html).digest("hex");
        return html;
      }
      const renderStartedAt = performance.now();
      try {
        let rendered: RenderedPage;
        const prefetched = renderRun?.prefetched(page.url);
        if (prefetched !== undefined) {
          const waitStarted = performance.now();
          try {
            rendered = await prefetched;
          } finally {
            workerRenderWaitMs += performance.now() - waitStarted;
          }
        } else if (renderRun === undefined || renderRun.closing) {
          rendered = renderOnePage(registry, renderSite, page, options.defaultLayout, socialPages);
        } else {
          const waitStarted = performance.now();
          try {
            try {
              rendered = await renderRun.render(page);
            } catch (error) {
              if (!isRenderClosedError(error)) throw error;
              rendered = renderOnePage(registry, renderSite, page, options.defaultLayout, socialPages);
            }
          } finally {
            workerRenderWaitMs += performance.now() - waitStarted;
          }
        }
        renderedPages += 1;
        reportRendered(rendered, page);
        if (renderStore !== undefined && settingsKey !== undefined) {
          await renderStore.set(pageKeyOf(page), {
            html: rendered.html,
            css: rendered.css,
            ...(rendered.islands === undefined ? {} : { islands: rendered.islands }),
            ...(rendered.skipFontPreloads === undefined ? {} : { skipFontPreloads: rendered.skipFontPreloads }),
            diagnostics: rendered.diagnostics,
          });
        }
        const html = await withCss(rendered);
        renderedHtmlHashes[page.url] = createHash("sha256").update(html).digest("hex");
        return html;
      } finally {
        renderMs += performance.now() - renderStartedAt;
        renderRun?.markSettled(page);
      }
    })();
    renderedHtml.set(page.url, pending);
    return pending;
  };

  // Outputs run in memory and the plugins' `outputs` hooks run on what they produced, so every path is checked before
  // anything is written.
  const produced: OutputFile[] = [];
  const owner = new Map<OutputFile, string>();
  if (externalEvidence !== undefined) {
    const file = { path: EVIDENCE_REPORT_PATH, contents: externalEvidence };
    produced.push(file);
    owner.set(file, "external-evidence");
  }
  for (const file of toolBuild.files) {
    produced.push(file);
    owner.set(file, "page-tools");
  }
  const outputsStartedAt = performance.now();
  /** Renders happen inside an output that asks for a page; that time belongs to rendering, not to the output. */
  const rendersBeforeOutputs = renderMs;
  /** Wall time each output spent, not counting the page renders it asked for; parallel outputs overlap, so their sum can exceed the stage's wall time. */
  const outputTimes: { name: string; ms: number }[] = [];
  try {
    const entries = await loadOutputEntries(outputsDir, diagnostics);
    const enabled = entries.filter((entry) => site.config.outputs[entry.output.name] !== false);
    const runs = await runOutputs({
      entries: enabled,
      outputsDir,
      site,
      build: {
        root,
        workers,
        themeRoot,
        renderedHtmlHashes,
        ...(themeSocial === undefined ? {} : { themeSocial }),
        ...(cacheRoot === undefined ? {} : { cacheDir: cacheRoot }),
      },
      workers,
      renderPage: renderPaged,
      renderMs: () => renderMs,
    });
    for (const run of runs) {
      outputTimes.push({ name: run.name, ms: run.ms });
      for (const file of run.files) {
        produced.push(file);
        owner.set(file, run.name);
      }
      for (const diagnostic of run.diagnostics) diagnostics.report(diagnostic);
    }
  } finally {
    await renderRun?.close();
  }
  const poolTimings = pool?.timings();
  const workerTimings: BuildProfileWorkers | undefined =
    poolTimings === undefined
      ? undefined
      : {
          count: poolTimings.count,
          spawnMs: Math.round(poolTimings.spawnMs),
          transferMs: Math.round(poolTimings.transferMs),
          initMs: Math.round(poolTimings.initMs),
          renderWaitMs: Math.round(workerRenderWaitMs),
        };

  // Every page's render is in the output files now; the per-page copies are not needed to write them.
  renderRun?.clear();
  renderedHtml.clear();
  cachedRenders.clear();

  const searchFinding = (diagnostic: Diagnostic): void => diagnostics.report(diagnostic);
  const searchState = await searchBuildOf({ root, site, diagnose: options.diagnose === true, cache: cacheRoot !== undefined, report: searchFinding });

  let hookedOutputs: Awaited<ReturnType<typeof runOutputsHooks>> | undefined = await runOutputsHooks(
    code.plugins,
    produced,
    site,
  );
  for (const d of hookedOutputs.diagnostics) diagnostics.report(d);

  const claimed = new Map<string, string>();
  const pending: OutputFile[] = [];
  for (const file of hookedOutputs.value) {
    const from = owner.get(file);
    const who = from === undefined ? "The outputs hook" : `Output "${from}"`;
    if (!isInside(file.path)) {
      diagnostics.error("output.bad-path", `${who} writes "${file.path}", which is not inside the output folder.`, {
        help: "Use a relative path with `/` separators and no `..`.",
      });
      continue;
    }
    if (claimed.has(file.path)) {
      const first = claimed.get(file.path);
      const name = (output: string | undefined): string => (output === undefined ? "the outputs hook" : `outputs "${output}"`);
      diagnostics.error("output.duplicate-path", `Two files write "${file.path}": ${name(first)} and ${name(from)}.`, {
        help: "Turn one of them off in `outputs`, or rename its file.",
      });
      continue;
    }
    claimed.set(file.path, from ?? "");
    pending.push(file);
  }
  // Only `pending` keeps the files from here on, and it lets go of each as it is written.
  hookedOutputs = undefined;
  owner.clear();
  produced.length = 0;
  const outputsMs = performance.now() - outputsStartedAt - (renderMs - rendersBeforeOutputs);

  const writeStartedAt = performance.now();
  const parent = dirname(out);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, `.${basename(out)}-build-`));
  try {
    // Selective writes (#2220): a file the previous output already holds, byte for byte, is linked into staging instead of
    // written again, so a warm build touches only what changed. The previous manifest names each file's hash, so nothing
    // under the old output is read. A build with no previous output, or a mismatched one, writes every file, as before.
    const previous: PreviousOutput | undefined = await previousOutput(out);
    const writer = selectiveWriter(staging, previous);
    const assets = await copyAssets({
      source: sourceDir,
      out: staging,
      files,
      themeRoot,
      themeFiles: [...new Set([...(options.themeFiles ?? []), ...bundler.assets()])],
      place: writer.put,
    });
    const assetPaths = new Set(assets.files.map((f) => f.path));
    const written = assets.files.map((f) => f.path);

    // Only the islands a page loaded are written, with the files they import.
    const clients = [...Object.values(registry.chrome), ...Object.values(registry.components)].flatMap((unit) =>
      unit.client !== undefined && usedIslands.has(islandUrl(site.config.base, unit.client)) ? [unit.client] : [],
    );
    for (const [path, js] of await buildIslandModules(themeRoot, clients)) {
      await writer.put(path, js);
      assetPaths.add(path);
      written.push(path);
    }

    for (const bundle of bundles.values()) {
      await writer.put(bundle.path, bundle.css);
      assetPaths.add(bundle.path);
      written.push(bundle.path);
    }

    const waiting: (OutputFile | undefined)[] = pending;
    for (let i = 0; i < waiting.length; i++) {
      const file = waiting[i] as OutputFile;
      waiting[i] = undefined;
      // A site's own file wins over a generated one at the same path, silently: a site `llms.txt` replaces the output's.
      if (assetPaths.has(file.path)) continue;
      await writer.put(file.path, file.contents);
      written.push(file.path);
    }

    // The build's one hash goes into the manifest last, so every other file is in place (#1252). The manifest that
    // records the hash is left out of it, and a site file that replaced the generated manifest is left alone.
    const recordsHash = claimed.get(MANIFEST_PATH) === "manifest" && !assetPaths.has(MANIFEST_PATH);
    if (baseline !== undefined && !recordsHash) {
      diagnostics.warn("preview.baseline-unrecorded", "The preview has no manifest, so it cannot be compared with the public baseline.", {
        help: "Turn the manifest output on, and remove any site file at .mizzen/manifest.json.",
      });
    }
    const findings = sortDiagnostics(diagnostics.all);
    if (preview !== undefined) {
      const abs = join(staging, PREVIEW_REPORT_PATH);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, previewReport(site, preview, findings, recordsHash ? baseline?.hash : undefined));
      written.push(PREVIEW_REPORT_PATH);
    }
    const usesAsOf = site.pages.some((page) => page.dates === true);
    if (recordsHash) {
      await recordBuildHash(staging, usesAsOf ? site.config.asOf : undefined);
      // The report names the build it compared, so it is written after the hash and left out of it (#843): the
      // preview's diff then names the build its own manifest records.
      if (baseline !== undefined) {
        const head = await readBuild(staging, staging);
        const diff = await diffReadBuilds(baseline, atPublicBase(head, site.config.base));
        const abs = join(staging, PREVIEW_DIFF_PATH);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, previewDiffReport(baseline, diff));
        written.push(PREVIEW_DIFF_PATH);
      }
    }

    const fileList = [...written].sort(byCodePoint);
    // The write to the store already read and hashed every file, so it hands back the entry's file records and the blob
    // counts; a build with the cache off hashes the files once here, from the same staging folder.
    const cached =
      cacheRoot !== undefined && key !== undefined
        ? await writeCache(cacheRoot, key, staging, fileList, findings)
        : undefined;
    const contents: ContentManifest =
      cached !== undefined
        ? {
            version: CONTENT_MANIFEST_VERSION,
            files: cached.contents.map((file: CacheEntryFile) => ({ path: file.path, sha256: file.sha256, bytes: file.bytes })),
            store: cached.store,
          }
        : await contentManifestOf({ root: staging, files: fileList });

    await commit(staging, out);
    if (cacheRoot !== undefined) await persistSearchIndex(root, searchState.index);
    // The lock is a promise about what this build published, so only a clean build writes it.
    if (options.updateUrls === true && !findings.some((finding) => finding.severity === "error")) {
      await writeUrlsLock(root, model.urls.next);
    }
    if (options.updateBlocks === true && !findings.some((finding) => finding.severity === "error")) {
      await writeBlocksLock(root, model.blocksLock);
    }
    if (settingsDir !== undefined) await writeRenderInputs(settingsDir, includeInputs);
    if (renderRoot !== undefined && settingsKey !== undefined) await pruneRenderCache(renderRoot, settingsKey);
    // A page this build no longer has leaves a slice nothing will read again: drop it, so the store only grows with the
    // site (#2220). The key is every doc page's path, which is what the graph analyzed.
    if (slices !== undefined) {
      await slices.store.prune(
        site.pages.filter((page) => page.kind === "doc").map((page) => page.source.file.replace(/\\/g, "/").replace(/^(\.\/)+/, "")),
      );
    }
    // An entry no page of this build asked for belongs to a record that changed or went away.
    if (settingsDir !== undefined) {
      await pruneRenderEntries(
        settingsDir,
        new Set(site.pages.filter((page) => page.kind === "doc").map((page) => pageKeyOf(page))),
      );
    }
    const report =
      options.report === true && invalidation !== undefined ? formatActionableBuildReport(invalidation) : "";
    // What the write actually did (#2220): files written because their bytes changed, files linked from the previous
    // output because they did not, and files the previous output held that this one drops. The counts are read after the
    // manifest and a preview's reports are in place, so `deleted` names only content the output no longer holds.
    const writes = writer.counts();
    // The stage record is derived from the build's own values, never a second read: each stage names the ports it read
    // and wrote. It is carried only with `--diagnose`, so an ordinary build pays for no record it never writes (#2127).
    const search = searchState.report;
    const stages =
      options.diagnose === true
        ? buildStageReport({
            configPath: CONFIG_FILE,
            config: loaded.config,
            overrides: {
              ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
              ...(basePath === undefined ? {} : { base: basePath }),
              ...(preview === undefined ? {} : { preview }),
              ...(options.audience === undefined ? {} : { audience: options.audience }),
            },
            sourcePath: relative(root, sourceDir).split("\\").join("/") || ".",
            filter: { include: site.config.include, exclude: site.config.exclude },
            filePaths: files.map((file) => file.path),
            pages: site.pages,
            nav: site.nav,
            collections: site.collections,
            theme: { name: registry.theme.name, digest: themeDigest(registry) },
            renderedPages,
            cachedPages,
            outputFiles: fileList,
            diagnostics: findings,
            cached: false,
          } satisfies BuildStageFacts)
        : undefined;
    const writeMs = performance.now() - writeStartedAt;
    const modelMs = Math.max(0, dataMs - configMs - (model.timings.discoverMs + model.timings.frontMatterMs + model.timings.markdownMs + model.timings.htmlMs));
    const profile = options.diagnose === true
      ? buildProfileReport({
          cached: false,
          totalMs: performance.now() - startedAt,
          writeMs,
          stageMs: {
            config: configMs,
            discover: model.timings.discoverMs,
            "front-matter": model.timings.frontMatterMs,
            markdown: model.timings.markdownMs,
            html: model.timings.htmlMs,
            model: modelMs,
            render: renderMs,
            outputs: outputsMs,
          },
          outputMs: outputTimes,
          pages: site.pages.length,
          renderedPages,
          cachedPages,
          ...(workerTimings === undefined ? {} : { workers: workerTimings }),
        })
      : undefined;
    return {
      out,
      files: fileList,
      contents,
      diagnostics: findings,
      renderedPages,
      cachedPages,
      timings: { dataMs, renderMs, outputsMs, writeMs, ...(workerTimings === undefined ? {} : { workers: workerTimings }) },
      ...(invalidation === undefined ? {} : { invalidation: withWriteCounts(invalidation, writes) }),
      ...(report === "" ? {} : { report }),
      ...(stages === undefined ? {} : { stages }),
      ...(profile === undefined ? {} : { profile }),
      ...(search === undefined ? {} : { search }),
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export { optionalFontFaces, optionalFonts } from "./optional-fonts.ts";
export type { OptionalFontFace } from "./optional-fonts.ts";
