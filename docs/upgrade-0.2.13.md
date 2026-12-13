# Contract changes and upgrade steps for 0.2.13

`0.2.13` makes `0.2.12` cheaper to run and easier to trust without adding a format, provider, service, or theme surface.
A build profile names where a real build spends its time and fails a stage over its committed ceiling, a warm build at
scale replays unchanged dependencies and links unchanged files instead of rewriting them, `mizzen mcp --benchmark`
measures the cost of an MCP session, one search index serves Pagefind, the stored index, and a provider sync, an import
parses each page once, `mizzen build --report` and `mizzen trace show` name the bottleneck, the rebuild cause, and the
next fix, `mizzen reproduce` recovers abandoned state without losing healthy state, `mizzen compat` tests themes,
producers, and consumers against several Mizzen versions, and `mizzen doctor` reports the upgrade window a site is in.
An existing `0.2.12` site needs no content migration: every new command, flag, report, and contract is opt-in, and a
site that sets none of them writes the same 197 public files, 33 canonical links, two redirect rules, and 31 sitemap
URLs as before. That result is recorded in `fixtures/compat-0.2.12/README.md` and checked by
`test/compat-0.2.12.test.ts`.

The package export map is unchanged: `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and
`./package.json` resolve as in `0.2.12`. The theme contract stays major `1` and minor `12`: nothing a theme reads
changed, so a `0.2.12` theme builds the same pages. The build-profile, session-benchmark, search-efficiency,
import-efficiency, actionable-report, recovery, external-compatibility-lab, and upgrade-report contracts start at version
`1`; the invalidation plan only gains two optional blocks. Each change below names the public entry point that proves it.

## Update and check

```sh
npm install --save-dev @velella/mizzen@0.2.13
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Keep the theme you have. Lateen `0.2.8` is the published theme the release compares with. Node 24 or later is still
required.

## Real-profile optimization (`real-profile-optimization`)

- **Public entry:** `mizzen build --diagnose`, `--profile-corpus <file>`, `BUILD_PROFILE_VERSION = 1`, and
  `schema/build-profile.schema.json`, `schema/profile-corpus.schema.json`.
- **What changed:** a diagnose build measures every stage and every output, names the three largest costs, and writes
  `.mizzen/build-profile.json`. `--profile-corpus` compares it with the committed `profile/` corpus and fails a stage,
  recorded output, or whole build over its ceiling. The first profile found two repeated Markdown parses on the real
  docs fixture: `related` now uses a link-only parse and `drift-report` parses each page once instead of twice. The
  bytes a build writes are unchanged.
- **Migration:** none. The profile is written beside the site and is not publishable.
- **Case:** `acc-0213-real-profile-optimization`.
- **Example:**

```sh
npx mizzen build . --diagnose --profile-corpus profile/docs-site.json
```

## Incremental builds at large scale (`large-site-incremental`)

- **Public entry:** the invalidation plan's new `writes` and `dependencies` blocks in
  `schema/invalidation-plan.schema.json`.
- **What changed:** a warm build replays the dependencies of unchanged pages from a persisted slice and links unchanged
  files from the previous output instead of rewriting them. `dependencies` counts the pages parsed again, the pages
  served from the slice, and the graph's edges; `writes` counts the files written, linked, and dropped. Both are absent
  from a whole-build cache hit, where no graph ran. A warm build writes the same bytes as a clean build.
- **Migration:** none. Both blocks are optional additions; a consumer that ignores them keeps working.
- **Case:** `acc-0213-large-site-incremental`.
- **Example:**

```sh
npx mizzen build . --out dist --report
```

## MCP and session efficiency (`gateway-efficiency`)

- **Public entry:** `mizzen mcp --benchmark [--runs <n>]`, `SESSION_BENCHMARK_VERSION = 1`, and
  `schema/session-benchmark.schema.json`.
- **What changed:** the command prints a versioned report for MCP startup, snapshot rebuilds, a long session, and
  concurrent calls, then exits. A refresh walks the source tree once, and concurrent calls share one refresh.
- **Migration:** none. `mizzen mcp` without `--benchmark` serves as before, and `--print-config` is unchanged.
- **Case:** `acc-0213-gateway-efficiency`.
- **Example:**

```sh
npx mizzen mcp . --benchmark --runs 3
```

## Index and sync efficiency (`index-efficiency`)

- **Public entry:** `SEARCH_EFFICIENCY_VERSION = 1`, `readSearchEfficiencyReport`, `readSearchIndex`,
  `readStoredSearchIndex`, and `schema/search-efficiency.schema.json`.
- **What changed:** Pagefind no longer runs again when its exact documents are unchanged: the build caches the files it
  wrote by a digest of those documents and returns them byte for byte, so the published `pagefind/` bytes stay the same.
  `.mizzen/search-index.json` stores the provider-neutral index the next sync reads as `previous`, and
  `mizzen build --diagnose` writes `.mizzen/search-efficiency.json` with the index digest and the added, updated,
  deleted, and unchanged counts.
- **Migration:** none. A site that does not sync a provider writes the same public files.
- **Installed-package proof:** `test/verified-change/index-efficiency.test.ts` (`acc-0213-index-efficiency-3`).
- **Example:**

```sh
npx mizzen build . --out dist --diagnose
```

## Existing importer efficiency (`import-efficiency`)

- **Public entry:** `mizzen import <name> <dir> --efficiency`, `IMPORT_EFFICIENCY_VERSION = 1`, and
  `schema/import-efficiency.schema.json`.
- **What changed:** an import splits and parses a page once and reads a source file from disk at most once, so the link
  rewriter and block reader read the same tree. `--efficiency` prints the parses, splits, reads, cache hits, and
  temporary files one import spent. The imported pages are byte-identical.
- **Migration:** none.
- **Case:** `acc-0213-import-efficiency`.
- **Example:**

```sh
npx mizzen import docusaurus ../old-docs --efficiency
```

## Actionable observability (`actionable-observability`)

- **Public entry:** `mizzen build --report`, `mizzen trace show`, `ACTIONABLE_REPORT_VERSION = 1`, and
  `schema/actionable-report.schema.json`.
- **What changed:** one `ActionableReport` names the bottleneck, the rebuild causes, the next fixes, and every located
  failure. `build --report` projects the warm build's invalidation plan into the widest rebuild and each changed input
  with its position; `trace show` names the slowest stage, every recorded reason, and each failed or refused event at its
  source position. `--json` carries the same report under `actionable`. Nothing is sent anywhere.
- **Migration:** none. The existing report and trace fields keep their meaning.
- **Case:** `acc-0213-actionable-observability`.
- **Example:**

```sh
npx mizzen build . --out dist --report
npx mizzen trace show trace.json
```

## Recovery without state loss (`recovery-assurance`)

- **Public entry:** `mizzen reproduce`, `--recover`, `--rollback <receipt>`, `RECOVERY_VERSION = 1`,
  `RECOVERY_RECEIPT_VERSION = 1`, `schema/recovery.schema.json`, and `schema/recovery-receipt.schema.json`.
- **What changed:** `reproduce` recovers abandoned cache locks and staging, corrupt or incompatible cache entries,
  half-finished build output, and interrupted migration journals into `.mizzen/recovery/` without deleting healthy state,
  and writes `.mizzen/recovery.json` and, when it moves state, `.mizzen/recovery-receipt.json`. `--recover` cleans a
  project that has no build report; `--rollback <receipt>` restores the quarantine and preserves any path that changed
  since.
- **Migration:** none. A project with nothing to recover writes no receipt.
- **Case:** `acc-0213-recovery-assurance`.
- **Example:**

```sh
npx mizzen reproduce . --recover
npx mizzen reproduce --rollback .mizzen/recovery-receipt.json .
```

## External consumer compatibility lab (`external-compatibility-lab`)

- **Public entry:** `mizzen compat <file>`, `EXTERNAL_COMPATIBILITY_LAB_VERSION = 1`, and
  `schema/external-compatibility-lab.schema.json`.
- **What changed:** one input names the Mizzen versions to test against and the themes, producers, and consumers to
  test. The command writes a conformance report as canonical JSON and a compatibility matrix as Markdown from the same
  document, one `compatible`, `incompatible`, or `skipped` cell per consumer and version, with a stable
  `external-compatibility.*` code at its declaration's source position for every real incompatibility.
- **Migration:** none. It is a new command.
- **Case:** `acc-0213-external-compatibility-lab`.
- **Example:**

```sh
npx mizzen compat compatibility.json
```

## Low-touch upgrades (`upgrade-simplification`)

- **Public entry:** `mizzen doctor`, `UPGRADE_REPORT_VERSION = 1`, and `schema/upgrade-report.schema.json`.
- **What changed:** a new `upgrade` check reads the version a site pins in `package.json` and reports
  `upgrade.package-behind` or `upgrade.package-ahead` at the dependency line, refuses a version it cannot read with
  `upgrade.package-unparseable`, and includes the full `UpgradeReport` in `--format json`, so the window is reviewed from
  one deterministic document. A site that pins nothing sees no change.
- **Migration:** none. A site pinned one release behind gets a finding that names the guide it should read.
- **Case:** `acc-0213-upgrade-simplification`.
- **Example:**

```sh
npx mizzen doctor . --format json
```
