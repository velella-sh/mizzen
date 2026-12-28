# Build performance and incremental work

This page records what an ordinary `mizzen build` reuses, how correctness is preserved, and the measured cost on a
fixed fixture. It is a baseline, not a target: the numbers come from one machine and Node version, and a change is
judged by comparing the same command on the same machine.

## What a build reuses

Three caches sit behind `mizzen build` (and `mizzen watch`, which passes `cache: true`):

1. **The whole-build cache** restores the finished output folder when every input is unchanged: the config file and
   its resolved values, every discovered source file, every include a page names, the navigation file, every theme and
   output file, the default layout, the engine version, and the Node/ICU version. A hit is verified file by file
   against the manifest before it is restored.
2. **The page cache** keys each page's Markdown parse by its expanded body, body line, plugins, and engine version, so a
   build that misses the whole-build entry parses only the pages whose content (or an include they use) changed.
3. **The render cache** keys each page's rendered layout HTML by the page model plus a settings digest that covers the
   config, navigation, data, theme, outputs, every page's front matter, the layout, and the engine/runtime. A body-only
   edit therefore re-renders that page and reuses the rest; a title, nav, data, theme, or output change retires every
   page render, because any page can show another page's title.

The dependency graph and invalidation plan turn the pages whose render key missed into the affected outputs, with the
shortest causal chain to each changed input. For example, editing `_snippets/note.md` names the pages that include it,
not the pages that merely sit next to them. The plan is exposed on the build result; `mizzen watch` rebuilds through
the same path.

## The invalidation plan

`mizzen build --diagnose` writes `.mizzen/invalidation-plan.json`, the versioned (`InvalidationPlan`, version `1`)
record of what the build rebuilt. The same JSON schema ships as `schema/invalidation-plan.schema.json`, and the
`InvalidationPlan` type is exported from `@velella/mizzen/contracts`.

- A **warm** build that reused every page but one writes a **narrow** plan: `complete: false`, an empty `reasons` list,
  and one entry per rebuilt output, each with the shortest `direct` and `transitive` chains back to the changed files.
  Every chain step records the node's kind, path, and source position, so a failure points at the line that caused it.
- A **cold** build, a settings change, or a build with no reusable render writes a **complete** plan: `complete: true`,
  one or more `reasons`, and every output listed with `action: rebuild`.
- A build with nothing changed writes an empty narrow plan (`complete: false`, no outputs), because nothing rebuilt.

The plan is deterministic: every list is sorted and every path is relative, so two equivalent builds write the same
bytes. Deleting `.mizzen/cache` costs time, not output, and it changes only whether the plan is narrow or complete.
The full contract, its diagnostics, and its fixtures are in
[incremental outputs](verified-change/incremental-outputs.md).

A cache miss, a corrupt or foreign-format entry, a site with a code file, or an unreadable render is a **miss**: the
build renders the page or builds cold. Nothing is guessed from an incomplete entry. `mizzen build` never needs the
cache to be correct; deleting `.mizzen/cache` costs time, not output.

## Same-build evidence

Before any page renders, the build computes the drift findings and trust entries for its own pages and puts them in
`site.data.drift` and `site.data.trust`, so a theme can show current evidence without a second build or a hand-written
data file. Outputs still run on the raw site: `trust.json` and `drift.json` write their own reports with their own
provenance.

Review lookups are batched: one `git rev-parse` and one `git log --name-only` answer every page in a build, instead of
one git process per page. On `fixtures/docs-site` (594 pages) the trust pass went from 7.7 s to about 0.2 s, and drift
from 0.16 s to 0.16 s. That is where the baseline below improved by roughly 3x: the old numbers were dominated by
process spawns, not by the engine.

The render cache key carries each page's own evidence, not a site-wide digest, so a body edit still retires one page.
A commit changes the repository state and the evidence, which is part of the whole-build key, so no page can render
with the previous HEAD's review date.

## Correctness

The suite proves the two properties that make the caches safe:

- `test/cache.test.ts` — an unchanged build restores identical bytes, and corrupt, foreign-format, or missing entries
  fall back to a build instead of bad output.
- `test/page-cache.test.ts` — a second build parses no pages, changing one page parses only that page, and changing an
  include re-parses only its includers.
- `test/incremental-build.test.ts` — after a body edit, a snippet edit, or a title change, the incremental output is
  compared with a clean build of the same source **byte for byte**; the test also asserts which pages rendered and
  that the invalidation plan names exactly the affected outputs. A corrupt render entry is a miss.

## Measured baseline

Command (generates its fixture in a temporary folder, prints the table, writes nothing into the repository):

```bash
node scripts/bench-incremental.ts --pages 300
```

The generated site has 300 doc pages, an explicit navigation file, and a shared snippet included by every tenth page.
The theme is the sibling Lateen checkout, the layout is `doc`.

Machine and runtime recorded with the numbers:

| Item | Value |
| --- | --- |
| CPU | Apple M5 |
| OS | macOS 27.2.1 (darwin/arm64) |
| Node | 24.22.2 |
| Theme | `../lateen` at the release candidate |
| Pages | 300 |

Result (milliseconds, one run; the script prints the pages rendered and reused):

| Phase | Wall time | Rendered | Reused |
| --- | --- | --- | --- |
| cold build (no cache) | 1,067 | 300 | 0 |
| first cached build | 1,449 | 300 | 0 |
| no-op build | 140 | 0 | 0 |
| one body edit, incremental | 1,159 | 1 | 299 |
| same edit from scratch | 781 | 300 | 0 |

An unchanged build is the large win: 140 ms against ~1.1 s. A focused body edit re-renders one page but still pays for
the shared outputs that read every page — the search index, sitemap, feeds, twins, sourcemap, and the rest — so its
wall time stays close to a clean build at this size. The render cache narrows **work**, and the suite proves the
output is identical; this fixture does **not** show a wall-clock win for a single edit. Do not quote one.

The same command on `fixtures/docs-site` (594 pages) measured 3.3 s cold, 155 ms no-op, and 3.4 s for a one-page edit,
against 2.8 s for the same edit from scratch: the same shape, with shared outputs dominating, and single-run ordering
noise at this size. The earlier 10.3 s cold figure was almost entirely the per-page git spawns described above. All
runs used the machine above with Node 24.22.2.

## Data sites at scale

A site that generates its pages from thousands of records is measured by a second benchmark, `scripts/bench-data.ts`,
on a generated site (`fixtures/data-large`): a cold build, a build with nothing changed, a build after one record
changed, and the search index on its own. The table below is generated from that benchmark's JSON
(`bench/last-run.json`) by `scripts/perf-doc.ts`, and a test fails when it is out of date. The same page is published
as `site/performance.md`, which also lists what makes a build start over.

The table below is one local machine's. The numbers from CI, the latest scheduled run per case with its budget, runner,
theme version and a link to the run, and the history of the scheduled runs, are on the public page
<https://velella.sh/mizzen/performance/>. That page is built from `bench/history/data-benchmark.json`, which the docs
deploy extends from each scheduled run's `bench-data` artifact (`scripts/bench-history.ts`), so a CI number is quoted
from there with its run and not from here.

Record pages are cached under their own record's hash and the hashes of the records they reference, so editing one
record renders one page. The dependency graph has a node for every record and collection, and the invalidation plan
names the records that moved and the collections whose lists, feeds, and indexes they reach.

A warm build at scale also writes only what changed. A file whose bytes the previous output already holds is linked into
the new output instead of being written again, so a one-record edit writes one page and reuses every other file, and its
inode does not change. The graph itself is replayed from the slices the previous build stored: a page whose render key is
unchanged is not read or parsed again, and only the pages that changed are. Both are recorded in the invalidation plan's
`writes` and `dependencies` blocks and in the benchmark's `writtenFiles`, `reusedFiles`, and `persistedDeps` columns; the
contract is in [incremental builds at large scale](incremental-large-site.md).

Each build times its own stages — data processing, page generation, running the outputs, and writing — so the report
says which one dominates instead of only how long the whole build took. The budgets are in `bench/budget.json` next to
the method that measures them: the median of three runs per case, each run in its own process, wall time for time and
peak RSS for memory. `node scripts/bench-data.ts --check bench/budget.json` prints every measurement beside its budget
and exits 1 when one is over, which is what the `data benchmark` CI job enforces; `--report <saved.json>` checks saved
measurements the same way.

The budget may only tighten. `bench/ratchet.json` holds the highest number each budget row may carry, and
`node scripts/bench-data.ts --check bench/budget.json --ratchet bench/ratchet.json` fails — before any build runs — when a
budget raised a limit (`benchmark.ratchet-loosened`) or dropped a case or metric the ratchet names
(`benchmark.ratchet-dropped`), naming the line and column of the key. A change that makes a build faster lowers the budget
and writes the tightened ratchet back with `--write-ratchet`, so the next checkout can only tighten further. The rule,
its codes, and the fixtures are in [performance budgets](performance-ratchet.md).

<!-- bench:start (generated by scripts/perf-doc.ts; do not edit) -->

Measured by `scripts/bench-data.ts` on Apple M5 (darwin/arm64), Node 24.22.3, the median of 3 runs per row, each build in its own process so the peak memory is that build's own. The site is `fixtures/data-large`, generated from a fixed seed; the theme is the sibling Lateen checkout.

| Records | Case | Time | Budget | Peak memory | Budget | Index | Pages rendered | Pages reused |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | cold build, no cache | 3.3 s | 13.0 s | 442 MB | 650 MB | – | 1,011 | 0 |
| 1,000 | nothing changed | 0.8 s | 2.0 s | 303 MB | 420 MB | – | 0 | 0 |
| 1,000 | one record edited | 4.2 s | 16.0 s | 570 MB | 900 MB | – | 1 | 1,010 |
| 1,000 | search index alone | 0.1 s | 1.0 s | 196 MB | 400 MB | 931 KB | – | – |
| 10,000 | cold build, no cache | 44.1 s | 140.0 s | 3,825 MB | 8,000 MB | – | 10,101 | 0 |
| 10,000 | nothing changed | 4.7 s | 10.0 s | 435 MB | 800 MB | – | 0 | 0 |
| 10,000 | one record edited | 44.0 s | 165.0 s | 3,981 MB | 8,000 MB | – | 1 | 10,100 |
| 10,000 | search index alone | 1.4 s | 8.0 s | 514 MB | 1,000 MB | 3,665 KB | – | – |

Where each build's own time went, as the pipeline measured it: **data** is reading the site and building its model, **page generation** is the theme rendering pages, **outputs** is running them, and **write** is the output folder and the cache.

| Records | Case | Data | Page generation | Outputs | Write |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1,000 | cold build, no cache | 697 ms | 904 ms | 689 ms | 1.0 s |
| 1,000 | one record edited | 1.5 s | 9 ms | 1.4 s | 1.3 s |
| 10,000 | cold build, no cache | 7.2 s | 11.4 s | 13.7 s | 11.1 s |
| 10,000 | one record edited | 9.3 s | 28 ms | 21.2 s | 13.5 s |

The budgets are what the `data benchmark` CI job enforces; the measurements are one machine's, and a slower runner is why a budget is about twice the number next to it. A whole-build cache hit runs no stage, so it has no row in the stage table.

<!-- bench:end -->

Read the one-record rows for work, not for time: a one-record edit renders one page and reuses the rest, but it still
builds the site model and every output that reads all pages, and writes the whole output into the cache, so at these
sizes it is not faster than a cold build. Memory used to grow with the square of the page count, because the `related`
output kept a score for every pair of pages; it now keeps only each page's five highest relations, so peak memory grows
with the record count by a bounded amount per record and a 50,000-record build stays within a few gigabytes. The
`bench-large` job builds that 50,000-record fixture once and gates its peak memory; see
[streaming-scale](verified-change/streaming-scale.md).

## Workers, output concurrency, and memory

`--workers auto` uses one worker per logical CPU (`availableParallelism()`); the default remains `--workers 1`, where
nothing starts a thread. With more than one worker:

- The render pool serializes the site model once and shares the bytes with every worker, sends a page by URL when the
  page is already in the worker's copy, and resolves each site's navigation lists once per worker instead of rebuilding
  their leaves for every page. The pool closes as soon as every doc page has rendered or come from the per-page render
  cache; an output that still asks for a page gets the memoized result, a page the pool never held (such as an app
  page) goes through the pool while it is open, and it is rendered lazily in the main thread once the pool has closed.
- The outputs marked `parallel: true` run in a bounded worker pool beside the main-thread outputs: the built-ins are
  `code-meta-check`, `drift-report`, `footnote-check`, `link-check`, `related`, `search`, and `sourcemap`. They return
  only files and report through `ctx.report`; they never call `ctx.renderPage`. The pool has at most `--workers`
  threads and is skipped for sites whose serialized model is under 64 KiB, where starting threads would cost more than
  the work. Results merge in output order, so files, duplicate-path ownership, diagnostics order, and exit codes are the
  ones a one-worker build writes. Each output worker and each parallel output sees `ctx.build.workers` as `1`, and
  main-thread outputs beside the pool receive the remaining budget (`max(1, workers - pool workers)`), so a
  social-image output does not start another full pool on top.
- `mizzen build --diagnose` records the pool's `workers` timings in the profile when a render pool starts: `count`,
  `spawnMs`, `transferMs`, `initMs`, and `renderWaitMs` (a fully cached build starts no pool and omits the object).
  `node scripts/bench-data.ts --workers <n|auto>` records the same object inside the benchmark's `timings.workers` when
  a render pool starts (a whole-build cache hit has none).
  `--profile` collects a V8 CPU profile in the main process and therefore runs one worker; it refuses `--workers`
  above 1 instead of reporting an incomplete per-output table.

Measured on the generated 1,000-record data fixture (`scripts/bench-data.ts --records 1000 --runs 1 --cases cold
--workers N` on a 10-core Apple M5, Node 24.24.0; one cold build per row, so wall times and memory are one sample):

| Workers | Build wall | Render stage | Outputs stage | Render init | Peak RSS |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 4.5 s | 1.41 s | 856 ms | – | 608 MB |
| 2 | 3.7 s | 1.15 s | 286 ms | 463 ms | 1,319 MB |
| 3 | 4.1 s | 1.51 s | 289 ms | 822 ms | 1,647 MB |
| 4 | 4.2 s | 1.10 s | 297 ms | 708 ms | 1,501 MB |

The outputs stage drops by about two thirds once independent outputs run on worker threads; `renderMs` and the build
wall time move with machine load and worker count, and the pool initialization is the clear replacement cost visible in
`workers.initMs`. Peak memory is the real cost on this fixture: it rises from about 600 MB with one worker to 1.3–1.6 GB
with two to four workers, because the render pool and the output pool each hold worker isolates and deserialized site
copies while they overlap (the single-run memory figures vary with GC). The benchmark budgets in `bench/budget.json`
are measured with the default single worker; a 4-core CI runner that uses `--workers auto` should expect roughly
1.5 GB of peak RSS at 1,000 records and needs headroom for that when choosing worker count. The committed fixture's
one-worker measurements stay within the existing budgets.

## Limits

- Rendering is skipped only when the settings digest, the page model, and the page's own evidence are unchanged. A page
  that reads another page's body (through a theme component, not through front matter or `site.data`) is outside that
  contract; so is a theme that aggregates evidence across pages instead of reading its own entry, which the shipped
  panel and banner do not do.
- A site with `mizzen.config.ts` plugins or outputs that read arbitrary files always builds cold, because what those
  files import cannot be keyed.
- The render cache stores one settings generation. Changing the theme, data, or a title retires it; the next successful
  build prunes the old generation.
- Timing numbers are per machine. The 300-page benchmark above has no asserted budget; the data benchmark does
  (`bench/budget.json`, enforced by the `data benchmark` CI job). Shipped bytes are budgeted in Lateen's own
  `docs/performance.md`.

## Font preloads

A stylesheet face with `font-display: optional` is preloaded, because a font like that is used only when it is there
at the first paint. A theme that replaces a shipped family still declares the face as a fallback, but it can ask the
engine to leave that family out of this page's preload links through `LayoutProps.hints.skipFontPreload(family)`. The
name compares without case; the family that was not replaced keeps its preload, and a site without the hint gets the
same links as before. The hint is per page and part of the render cache entry, so a cached page suppresses the same
families it did when it was rendered.
