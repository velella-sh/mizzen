# Changelog: @velella/mizzen

Releases of this package are tagged `v<version>`. Add a one-line fragment in `changelog.d/` in any pull request a user would notice; the release tool moves fragments here.

## Unreleased

## 0.2.15 — 2026-12-29

Build, model, search, and output performance improvements. No content migration is needed.

### Added

- Add optional rendered HTML hashes to the output build context, raising the theme contract minor to 1.13.
- Add the optional `parallel` flag on outputs for the bounded output worker pool, raising the theme contract minor to 1.14.

## 0.2.14 — 2026-12-27

This release hardens Mizzen for long-term stability without changing how an existing site builds: it freezes the public contracts and fails an unannounced breaking change, closes the deprecation and debt ledgers, records the security review and official performance baseline, certifies deterministic output across operating systems, Node versions, locales, and time zones, publishes versioned maintenance playbooks and a support and backport policy, and adds `mizzen verify --soak` for a stability candidate run on real sites and continuous builds. An existing `0.2.13` site needs no content migration: every new command, flag, report, and contract is opt-in or internal, and a site that sets none of them writes the same 197 public files, 33 canonical links, two redirect rules, and 31 sitemap URLs as before. See [upgrade notes](docs/upgrade-0.2.14.md) and `fixtures/compat-0.2.13/README.md`.

### Added

- Document the security review contract at version 2: the `dependency-audit` check joins the report, with its schema, fixtures, and reader diagnostics. Tests: `test/security-review-spec.test.ts`.
- Review the threat model, sandbox, providers, imports, and dependencies for 0.2.14; pin the import destination escape refusal and record the evidence in `docs/release-security-0.2.14.md`. Tests: `test/release-security-0.2.14.test.ts`.
- Verify the final security review from the installed tarball as case `acc-0214-final-security-review`: `mizzen doctor` and `npm audit` run twice with identical results, recording the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/final-security-review.test.ts`.
- Document the official performance baseline contract at version 1 for `bench/budget.json` and `bench/history/performance-baseline.json`: six scope dimensions, four gateway cases, positioned diagnostics, and valid and invalid fixtures. Tests: `test/performance-baseline-spec.test.ts`.
- Implement the official performance baseline: record cold, warm, one-record, memory, search, and gateway baselines in `bench/history/performance-baseline.json`, gate them against `bench/budget.json` through `node scripts/bench-baseline.ts`, and report regressions at stable codes with source locations. Tests: `test/release-performance-0.2.14.test.ts`.
- Verify the official performance baseline twice from the installed package through acceptance case `acc-0214-final-performance-baseline`, which records the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/final-performance-baseline.test.ts`.
- Define the public contract for the API snapshot and `mizzen agent schema`: version 1 documents, the seven frozen contracts, valid and invalid fixtures, and stable diagnostics that reject unknown input. Tests: `test/contract-freeze-spec.test.ts`.
- Freeze the API, schema, CLI, theme, agent, and stability contracts in `test/fixtures/verified-change/contract-freeze/`, observable through the API snapshot and `mizzen agent schema contract`, with `contract.*` diagnostics at their source positions. Tests: `test/release-contract-0.2.14.test.ts`.
- Verify the contract freeze from the installed tarball twice: `acc-0214-contract-freeze` reads the frozen versions, the whole command surface, and both refusals, and records the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/contract-freeze.test.ts`.
- Document the Deprecation Closure contract at version 1: a ledger of every deprecated public entry with its replacement, removal release, and upgrade-guide migration, closed against the stability snapshot with positioned `deprecation.*` diagnostics and valid and invalid fixtures. Tests: `test/deprecation-closure-spec.test.ts`.
- Close every deprecated public entry through `DEPRECATION_CLOSURE_VERSION = 1`: a deprecated entry with no record, a record the snapshot does not deprecate, an unpublished replacement, a mismatched removal version, or a migration the upgrade guide does not name is refused at its JSON Pointer, and the 0.2.14 record is empty because nothing is deprecated. Tests: `test/deprecation-closure-spec.test.ts`.
- Verify the Deprecation Closure from the installed tarball twice: `acc-0214-deprecation-closure` closes the release record, the valid fixture, and every refusal from a clean project, and records the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/deprecation-closure.test.ts`.
- Document the Deterministic Output Certification contract at version 1: a matrix of recorded builds keyed to their operating system, Node version, locale, and time zone, certified only after every record's receipt and whole-output digest are recomputed, with positioned `determinism-certification.*` diagnostics and valid, diverged, and invalid fixtures. Tests: `test/determinism-certification-spec.test.ts`.
- Certify recorded builds across operating systems, Node versions, locales, and time zones through `mizzen reproduce --certify <report>...`: the environment axes may differ while the locked inputs, config, producer, and output digests must agree, and a record whose whole-output digest is not its file map is refused at its JSON Pointer. The build report also records the operating system and architecture, so a matrix can name its cells. Tests: `test/determinism-certification-spec.test.ts`.
- Verify the Deterministic Output Certification from the installed tarball twice: `acc-0214-determinism-certification` certifies the checked-in environment matrix, diverges on a changed output file, keeps the refusal of a self-inconsistent record stable, and records the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/determinism-certification.test.ts`.
- Define the Operations and Maintenance Playbooks contract: one versioned page per scope under `docs/recipes/playbooks/`, the closed front matter reader, the page checker, the schema, and the valid and invalid fixtures. Tests: `test/maintenance-playbooks-spec.test.ts`.
- Add five executable maintenance procedures - development, regression fixes, performance work, incidents, and releases - under `docs/recipes/playbooks/`, each checked for its sections and every command it names, and list them in `CONTRIBUTING.md`. Tests: `test/maintenance-playbooks.test.ts`.
- Verify the maintenance playbooks from the installed tarball as case `acc-0214-maintenance-playbooks`: the five pages pass the contract, `CONTRIBUTING.md` links each one, every named `mizzen` command answers `--help`, and two runs print the same bytes, recording the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/maintenance-playbooks.test.ts`.
- Define the Support and Backport Policy contract, version 1: a closed support matrix of supported releases, the Node.js range, the support period, and security backports, with `SUPPORT_POLICY_VERSION`, `schema/support-matrix.schema.json`, and valid and invalid fixtures. Tests: `test/support-policy-spec.test.ts`.
- Add the support policy matrix and check: `support/matrix.json` and the rendered `SECURITY.md` block define supported versions, security backports, Node.js `>=24`, and the support period, and the check reports stable `support.*` codes with JSON Pointers or `SECURITY.md` positions. Tests: `test/support-policy.test.ts`.
- Verify the Support and Backport Policy from the installed tarball as case `acc-0214-support-policy`: the matrix, `SECURITY.md`, and the refusals give the same report twice, recording the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/support-policy.test.ts`.
- Document the Debt Closure or Scheduling contract at version 1: a ledger of every `shortcut:` marker in scope as resolved or scheduled with an owner and rationale, reviewed against the sources with positioned `debt.*` problems and valid and invalid fixtures. Tests: `test/debt-closure-spec.test.ts`.
- Close or schedule every remaining `shortcut:` marker through `DEBT_CLOSURE_VERSION = 1`: the checked-in 0.2.14 ledger records all 22 with owner `mizzen-maintainers` and a rationale, and a hidden marker, a missing marker, or a resolved entry still in the source fails the review at its source location. `npm run debt` runs the review. Tests: `test/debt-closure-spec.test.ts`.
- Verify Debt Closure or Scheduling from the installed tarball twice: `acc-0214-debt-closure` closes the release ledger against the repository markers, keeps hidden and missing marker refusals positioned and stable, and records the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/debt-closure.test.ts`.
- Document the Stability Candidate in Real Operations contract at version 1: `mizzen verify <dir> --soak <report>` checks a built real site against its manifest and a version 1 soak report from continuous builds, with positioned `stability-candidate.*` findings and valid, skipped, failed, and invalid fixtures. Tests: `test/stability-candidate-spec.test.ts`.
- Run the stability candidate on real sites and continuous builds through `mizzen verify --soak`: the folder must match its manifest, every soak scenario must be passed or skipped, and the verified folder's digest and every passed scenario digest must equal the soak report's reference digest; failures print stable codes with source locations and exit 1. Tests: `test/stability-candidate-spec.test.ts`.
- Verify the stability candidate from the installed tarball as case `acc-0214-stability-candidate`: two pinned real sites are soaked and checked twice with identical output, a failed scenario and a tampered output exit 1 with positions, an unknown soak field exits 2, and the test records the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/stability-candidate.test.ts`.

## 0.2.13 — 2026-12-13

This release makes `0.2.12` cheaper to run and easier to trust without adding a new format, provider, service, or theme
surface: a build profile names where a real build spends its time and fails a stage over its committed ceiling, a warm
build at scale replays unchanged dependencies and links unchanged files, `mizzen mcp --benchmark` measures an MCP
session, one search index serves Pagefind, the stored index, and a provider sync, an import parses each page once, the
build report and trace name the bottleneck, the rebuild cause, and the next fix, `mizzen reproduce` recovers abandoned
state without losing healthy state, `mizzen compat` tests themes, producers, and consumers against several Mizzen
versions, and `mizzen doctor` reports the upgrade window a site is in. An existing `0.2.12` site needs no content
migration: every new command, flag, report, and contract is opt-in, and a site that sets none of them writes the same 197
public files, 33 canonical links, two redirect rules, and 31 sitemap URLs as before. See
[upgrade notes](docs/upgrade-0.2.13.md) and `fixtures/compat-0.2.12/README.md`.

### Added

- The build profile is version 1: `mizzen build --diagnose` writes `.mizzen/build-profile.json`, a strict reader refuses a field version 1 does not name, and the committed `profile/` corpus records a ceiling per stage and output for the real fixture sites. See `docs/build-profile.md`.
- A diagnose build measures every stage and every output, names the three largest costs, and `mizzen build --diagnose --profile-corpus <file>` fails a stage, recorded output, or whole build over its committed ceiling. The first profile found two repeated Markdown parses on the real docs fixture: `related` now uses a link-only parse (2.7x faster over 593 pages) and `drift-report` parses each page once instead of twice.
- `test/verified-change/real-profile-optimization.test.ts` runs `acc-0213-real-profile-optimization` from the installed tarball twice and records the test identifier, commit, and tarball SHA-256.
- A warm build at scale now replays unchanged pages' dependencies and links unchanged files instead of rewriting them, with the work visible in the invalidation plan's new `writes` and `dependencies` blocks.
- `mizzen mcp --benchmark` prints a versioned session benchmark for MCP startup, snapshot rebuilds, long sessions, and concurrent calls; a refresh now walks the source tree once, and concurrent calls share one refresh.
- Publish the Index and Sync Efficiency contract, version 1: `SEARCH_EFFICIENCY_VERSION`, the `SearchEfficiencyReport` types and `search-efficiency.*` codes, `readSearchEfficiencyReport`, `readSearchIndex`, and `readStoredSearchIndex`, with valid first and incremental reports, an invalid report, a stored index, and their expected pointers. The report says what one build made of its provider-neutral index, how Pagefind read it, the previous index, and the change the next sync sends.
- Read the search index once and reuse it: Pagefind no longer runs again when its exact documents are unchanged, because the build caches the files it wrote by a digest of those documents and returns them byte for byte; the published `pagefind/` bytes stay the same as 0.2.12. `.mizzen/search-index.json` stores the provider-neutral index the next sync reads as `previous`, and `mizzen build --diagnose` writes `.mizzen/search-efficiency.json` with the index digest, Pagefind mode and records, previous digest, and added, updated, deleted, and unchanged counts. `diffIndex` keeps one digest per document instead of a second copy of both indexes, `visibleIndex` reuses its digest when an audience drops nothing, and the `syncSearch` receipt records the `previousDigest` it diffed against.
- Verify Index and Sync Efficiency from the installed package: case `acc-0213-index-efficiency-3` packs and installs the tarball, builds two clean sites with the installed binary, and requires byte-identical `.mizzen/search-index.json` and `.mizzen/search-efficiency.json`; a third build reads the stored index as `previous` and changes nothing; the installed `syncSearch` sends every document once, writes nothing on the repeat, and returns byte-identical receipts, recording the test identifier, commit, and tarball SHA-256.
- Document the Existing Importer Efficiency contract, version 1: the versioned `ImportEfficiencyReport` that `mizzen import <name> <dir> --efficiency` prints, with `schema/import-efficiency.schema.json`, its strict reader, and valid and invalid fixtures. See [Import efficiency](https://github.com/velella-sh/mizzen/blob/main/docs/verified-change/import-efficiency.md).
- Verify Existing Importer Efficiency twice from the installed tarball as case `acc-0213-import-efficiency`, confirming one parse and one front-matter split per page, no temporary file, and reads that add up, and recording the test identifier, commit, and tarball SHA-256.
- Document the Actionable Observability contract, version 1: one `ActionableReport` that names the bottleneck, the rebuild causes, the next fixes, and every located failure, rendered by `mizzen build --report` and `mizzen trace show`, shipped as `ACTIONABLE_REPORT_VERSION`, `schema/actionable-report.schema.json`, and valid, invalid, and build fixtures whose unknown keys are refused at their own JSON Pointer.
- Connect reports to the bottleneck, the rebuild cause, and the fix without hidden telemetry: `mizzen build --report` projects the warm build's invalidation plan into the widest rebuild, every changed input with its position, and the graph entry or input to inspect, while `mizzen trace show` names the slowest stage, every recorded reason, each failed or refused event with its source position, and the next fix; `--json` carries the same version 1 report under `actionable`.
- Verify Actionable Observability twice from the installed tarball as case `acc-0213-actionable-observability`: two warm rebuilds of one edit report the same actionable build report, two reads of one trace report the same actionable trace report and refuse an unknown field, and the case records its test identifier, commit, and tarball SHA-256.
- `mizzen reproduce` now writes `.mizzen/recovery.json` and, when it moves state, `.mizzen/recovery-receipt.json`, with a versioned contract and both JSON schemas.
- `mizzen reproduce` recovers abandoned cache locks and staging, corrupt or incompatible cache entries, half-finished build output, and interrupted migration journals into `.mizzen/recovery/` without deleting healthy state.
- `mizzen reproduce --recover` cleans a project with no build report, and `mizzen reproduce --rollback <receipt>` restores the quarantine while preserving any path that changed since.
- Publish `EXTERNAL_COMPATIBILITY_LAB_VERSION` and the external consumer compatibility contract: one input that names the Mizzen versions to test against and the themes, producers, and consumers to test, with `schema/external-compatibility-lab.schema.json`, stable `external-compatibility.*` codes for every refusal, and valid and invalid fixtures. Tests: `test/external-compatibility-lab-spec.test.ts`.
- Test themes, producers, and consumers independently against several Mizzen versions with `mizzen compat <file>`: a conformance report as canonical JSON and a compatibility matrix as Markdown built from the same document, one `compatible`, `incompatible`, or `skipped` cell per consumer and version, and a stable `external-compatibility.*` code with its declaration's source position for every real incompatibility. Tests: `test/external-compatibility-lab.test.ts`.
- Verify the external consumer compatibility lab twice from the installed tarball as case `acc-0213-external-compatibility-lab`, recording the test identifier, commit, and tarball SHA-256.
- Publish the Low-Touch Upgrades contract, version 1: `UPGRADE_REPORT_VERSION`, the `UpgradeReport` types, the six scopes an upgrade can touch, the stable `upgrade.*` codes, `schema/upgrade-report.schema.json`, and valid and invalid fixtures. Tests: `test/upgrade-report-spec.test.ts`.
- Report low-touch upgrades through `mizzen doctor`: a new `upgrade` check reads the version a site pins in `package.json`, reports `upgrade.package-behind` or `upgrade.package-ahead` at the dependency line, refuses a version it cannot read with `upgrade.package-unparseable`, and includes the full `UpgradeReport` in `--format json` so the window is reviewed from one deterministic document. A site that pins nothing sees no change. Tests: `test/upgrade-report-doctor.test.ts`.
- Verify low-touch upgrades from the installed tarball as case `acc-0213-upgrade-simplification`: a site pinned one release behind prints the same upgrade window twice, a site pinned at the installed version needs nothing, and an unreadable pin fails at its own line, recording the test identifier, commit, and tarball SHA-256. Tests: `test/verified-change/upgrade-report.test.ts`.

### Changed

- Import each page once: the shared stage splits a page's front matter once and parses it once, and the link rewriter and block reader read the same tree instead of parsing it two or three times; a source read cache reads a file from disk at most once, so an importer that reads a page twice pays for one read. `mizzen import <name> <dir> --efficiency` reports the parses, splits, reads, cache hits, and temporary files one import spent.

## 0.2.12 — 2026-12-09

This release hardens `0.2.11` without adding a new format, provider, service, or theme surface: a comprehensive security
review runs in `mizzen doctor` and closes a private-block leak in the Markdown twin, the data benchmark budget can only
tighten toward its ratchet, a soak run proves a long-lived process reproduces the reference bytes and leaves nothing
behind, the public exports are frozen against a removal or signature change the stability contract did not announce, an
independent implementation cross-checks producer and consumer conformance, an upgrade or migration writes one lossless
assurance record, a first-time guide's commands are proved and reported at the block a reader copies, module boundaries,
complexity, coverage, and runtime dependencies are gated in CI, and a release candidate is validated on pinned real
sites. An existing `0.2.11` site needs no content migration: every new command, flag, report, and contract is opt-in,
and a site that sets none of them writes the same 197 public files, 33 canonical links, two redirect rules, and 31
sitemap URLs as before. See [upgrade notes](docs/upgrade-0.2.12.md) and `fixtures/compat-0.2.11/README.md`.

### Added

- Document the comprehensive security review contract, version 1: the threat model of assets and trust boundaries, the eight checks a release exercises, the stable `security-review.*` codes, and valid and invalid fixtures.
- Run the comprehensive security review from `mizzen doctor`: the new `security` check scans the bytes a build just wrote for a credential or this machine's own folder, runs a self-contained probe that proves a private page, record, and block stay out of a public build, probes the host's sandbox boundary, and exercises redaction and the provider boundary — each failure a stable `security-review.*` code at the file it names. Remediating a finding the review caught, a `:::private` block is now blanked from the Markdown a page publishes, not only its HTML: the twin and `llms-full.txt` keep the block's line count and offsets, so a span still points at the same place and no private content reaches an agent-facing output.
- Verify the security review twice from the installed tarball as case `acc-0212-security-review`, recording the test identifier, commit, and tarball SHA-256.
- Publish the performance budget ratchet contract: `DATA_BENCHMARK_RATCHET_VERSION`, the `DataBenchmarkRatchet` types and `benchmark.ratchet-*` codes, `readDataBenchmarkRatchet`, `checkRatchet`, and `ratchetOfBudget`, with valid, loosened, and unknown-key fixtures and the committed `bench/ratchet.json` and `bench/ratchet-large.json` beside their budgets.
- Enforce the performance budget ratchet from `scripts/bench-data.ts --check`: a committed budget may only tighten, and a limit raised or a case dropped is a `benchmark.ratchet-loosened` or `benchmark.ratchet-dropped` finding at the budget key's line and column, reported before any build and blocking a release; `--write-ratchet` writes the tightened ratchet back after a faster build.
- Verify the performance budget ratchet from the installed tarball: the compiled `runtime/benchmark.js` passes the committed budget, refuses a loosened one at its key, and two runs agree byte for byte.
- Prove a site stays reliable while it keeps running: `mizzen soak` repeats a build, drives one long-running watch session, runs more concurrent gateway calls than the in-flight limit allows, and recovers from a planted crash, then writes the versioned `SoakReport` to `.mizzen/soak.json` and a replayable trace to `.mizzen/soak.trace.json`, and exits `1` when any scenario left state, a process, or a resource behind. `--cycles` and `--concurrency` set how hard the run works. Case: `acc-0212-soak-reliability`.
- Document the API Stability and Deprecation contract, version 1: one versioned snapshot of the exports a release publishes — a CLI command phrase, a checked-in schema file name, or an SDK export with its normalized signature — and a compatibility report that refuses a removal or a signature change the baseline public stability snapshot never deprecated and announced. The frozen types ship from `@velella/mizzen/contracts` (`API_SNAPSHOT_VERSION`), the JSON schema as `schema/api-snapshot.schema.json`, with valid and invalid fixtures.
- Freeze the public exports: `snapshotPackage` reads a built package's `exports` subpaths, its checked-in schemas, and the caller's command lines into the versioned `ApiSnapshot`, resolving each barrel re-export to the signature of the module that declares it, so two runs write byte-identical bytes. `checkApiCompatibility` joins a candidate with a baseline snapshot and the baseline stability document, and refuses a removal or a signature change the baseline never announced, naming the code and the snapshot position. A change the stability contract deprecated, replaced, and reached its removal version passes.
- Verify API Stability and Deprecation from the installed artifact: `acc-0212-api-freeze` compiles the package into a temporary folder and deep-imports the compiled `dist/api/snapshot.js` from a clean project, running the checked-in fixtures twice. Two snapshots of one package are byte-identical, the compatible candidate returns exactly its expected report, and the breaking, early, changed-signature, and missing-replacement candidates each return their own code and position.
- Document the independent producer and consumer conformance contract, version 1: two new `mizzen conformance` kinds, `producer` and `consumer`, judged by an implementation written from the note rather than the engine's own parser, with the checked-in valid and invalid fixtures under `test/fixtures/verified-change/independent-conformance/`.
- Run the `producer` and `consumer` conformance kinds through an independent implementation and cross-check it against the engine, so a case passes only when both agree and fails with `change-conformance.disagreement` when they do not; a valid change and bundle, a tampered entry, a restricted bundle, a version mismatch, and an invalid producer input are checked in.
- Verify the independent producer and consumer from the installed package: `acc-0212-independent-conformance` installs the tarball in a clean project and runs `mizzen conformance` over the independent cases twice, requiring byte-identical output and recording the case id, commit, and tarball SHA-256.
- Publish `MIGRATION_ASSURANCE_VERSION` and the `MigrationAssurance` contract: one versioned record that says whether a change kept every address, the content behind it, the published order, and a way back to the state before it, with `schema/migration-assurance.schema.json` and stable `assurance.*` codes.
- Prove an upgrade or a migration is lossless through the two public entry points: `mizzen diff <a> <b> --assurance <file>` compares two builds and `mizzen import <name> <dir> --assurance <file>` compares a migration, each writing the record and exiting `1` when an address, content, order, or rollback target is lost.
- Verify lossless upgrades and migrations from the installed package: case `acc-0212-migration-assurance` runs both `mizzen diff --assurance` and `mizzen import --assurance` twice from the packed tarball.
- Document the Documentation Acceptance contract, version 1, that `docs-acceptance.json` and `.mizzen/docs-acceptance.json` carry: a manifest naming each guide fence (`test`) and the repository test that proves its command, and a report giving one outcome per check — `passed`, `failed`, or `not-run` — sorted by page then id. Both are closed version 1 documents that refuse an unknown key, a wrong version, and a check declared twice instead of guessing. The frozen types ship from `@velella/mizzen/contracts` (`DOCS_ACCEPTANCE_VERSION`) and the JSON schema as `schema/docs-acceptance.schema.json`, with valid, invalid, and partial fixtures.
- Run the documentation acceptance and surface it through `mizzen check site`: `node scripts/docs-acceptance.ts --root site` resolves the manifest's checks against the guide's real `test` fences, runs the repository test that proves each one, and writes the deterministic `.mizzen/docs-acceptance.json` report. `mizzen check site` reads that report and reports a failed proving test as `docs-acceptance.failed` at the block's own line, an unverified block as `docs-acceptance.not-run`, and a manifest with no report as `docs-acceptance.no-report`, so a guide that no longer works fails CI where a reader would copy it.
- Verify the documentation acceptance from the installed package: `acc-0212-docs-acceptance` packs the tarball, records its SHA-256, installs it into a clean project with no checkout on the path, and runs `mizzen check site` twice from the installed binary over a first-time guide. A guide whose commands are proved passes clean and writes the same bytes twice; a report that marks a block failed is an error at that block's own line; and a manifest with no report is `info`, so the site still builds. The case records its test identifier, commit, and tarball SHA-256 for the release.
- Document the maintainability gates contract, version 1, for `npm run test:coverage` and the boundary tests: the four gates for module boundaries, file complexity, line coverage, and runtime dependencies, the committed budget they are checked against, the stable `maintenance.*` codes, and valid and invalid fixtures.
- Enforce module boundaries, file complexity, meaningful test coverage, and dependency rules in CI: `node scripts/gates.ts` reads `maintenance/budget.json` and the tree, decides the four gates, and fails on a new boundary edge or cycle, an oversized file, a module under its coverage floor, or an undeclared runtime import, each with a stable `maintenance.*` code and its source line; `npm run test:coverage` runs it against the lcov report and writes `coverage/maintainability.json`.
- Verify the maintainability gates from the installed tarball: the shipped `dist/gates/run.js` decides the four gates from a tree and its budget twice with byte-identical reports, and a boundary edge, a value cycle, an oversized file, and an undeclared runtime import each exit 1 with their code and line; the case records the test identifier, commit, and tarball SHA-256. Case: `acc-0212-maintainability`.
- Publish the production validation contract: `PRODUCTION_VALIDATION_VERSION`, the `ProductionValidation` types and `production-validation.*` codes, `readProductionValidation`, and `schema/production-validation.schema.json`, with valid and invalid fixtures under `test/fixtures/verified-change/production-validation/`.
- Add `mizzen verify --validation <report> [--out <file>]`: it evaluates the pinned sites and workflows a production validation report records — each site built, verified, rebuilt and diffed, or packed — and fails when a site no longer builds to the recorded hash, a workflow's diagnostics change, a pack changes, or a case cannot run, so a release candidate is validated on real sites rather than tidy fixtures.
- Verify the production validation report from the installed tarball: the packed release reproduces the committed report over its pinned sites twice with identical bytes, refuses a tampered report with a stable code, and the pinned sites answer for review coverage from committed data so their build hash no longer depends on git or the working directory.

## 0.2.11 — 2026-12-08

This release makes the pipeline itself observable and cheap without adding a new format, provider, service, or theme
surface: every build stage declares the ports it reads and writes, the site configuration is resolved once from one
schema with positioned errors, a page body is parsed into one `MarkdownDocument` that the twin, diffs, imports, and edits
share, collections are processed one record at a time, unchanged artifacts are stored once by content and linked, the
whole-build cache proves it restores the reference bytes under every hazard, `npm test` runs in three measured tiers, a
recorded Node and OS matrix plus NFC path canonicalization prove two runtimes write the same bytes, and a committed
footprint budget gates advisories and tarball size. An existing `0.2.10` site needs no content migration: every new key,
contract, and command is opt-in, and a site that sets none of them writes the same 197 public files, 33 canonical links,
two redirect rules, and 31 sitemap URLs as before. See [upgrade notes](docs/upgrade-0.2.11.md) and
`fixtures/compat-0.2.10/README.md`.

### Added

- Write `.mizzen/build-stages.json` from `mizzen build --diagnose`: the versioned `BuildStageReport` names each of the eight stages' independent inputs and outputs and the stable codes it reported, so a hidden dependency shows up as a port no other stage declares. Case: `acc-0211-pipeline-boundaries`.
- Resolve the site configuration from one schema: validation, defaults, and resolution share `schema/config.schema.json`, every config error names its exact line and column including keys that contain `/` or `~`, and the config stage produces one resolved value the model reads instead of loading the file again.
- Parse a page body once into a `MarkdownDocument`: the body, every top-level block with its id, exact source span, Markdown, and a fingerprint of its normalized source, read from `@velella/mizzen/contracts` with `MARKDOWN_DOCUMENT_VERSION`; rendering, the Markdown twin, diffs, imports, and heading edits read the same blocks, so the twin, the HTML, and `blocks.lock.json` name the same blocks. Case: `acc-0211-markdown-document`.
- Process a collection's records one at a time: a `filter` and a `dedupe` keep only a working array and a key set, and an aggregation folds each record into one accumulator per group instead of collecting the rows it summarized; `mizzen data transform --json` reports each collection's read kind and each step's `streaming` or `blocking` mode under `iterators`. Case: `acc-0211-data-iterators`.
- Reuse unchanged artifacts across builds: the whole-build cache keeps each file's bytes once in a content-addressed store under `.mizzen/cache/artifacts/`, links a restored file instead of copying it, and returns `BuildResult.contents`, which `mizzen build --diagnose` writes to `.mizzen/contents.json` with `CONTENT_MANIFEST_VERSION`. Case: `acc-0211-artifact-store`.
- Prove the whole-build cache restores the reference bytes under fuzzed bytes, an injected crash, concurrent runs, symlinks, and a corrupt or foreign entry: `mizzen reproduce --cache-proof` writes the versioned `CacheProofReport` to `.mizzen/cache-proof.json` with a stable `cache-proof.*` code per hazard, and exits `1` on a hazard that would publish anything else. Case: `acc-0211-cache-proof`.
- Split `npm test` into unit, contract, and package tiers that each run as their own invocation with a measured duration, and write `.mizzen/test-suites.json`, the versioned `TestSuiteReport`; a failing test is reported once with `test-suite.failed` and its source position, and `node scripts/test.ts <tier>` runs one tier.
- Record the Node and OS matrix with `mizzen verify <dir> --runtime <file>` — the whole-build hash and every written path with its code-point length and normalization form — and compare a run against it, so Node 24 and 26 on Linux, macOS, and Windows prove they wrote the same bytes; source paths are canonicalized to Unicode NFC before they become an output name, URL, source position, or build hash. Case: `acc-0211-runtime-matrix`.
- Add a dependency and package footprint gate: `npm run footprint` runs `npm audit` and `npm pack --dry-run`, rolls both into the versioned `DependencyFootprint`, and fails on a finding with a stable code — an advisory above its allowance, a tarball over its file, packed, or unpacked limit, a required entry missing, or a file that leaked into the package — against the committed `footprint/budget.json`.

## 0.2.10 — 2026-12-07

This release hardens `0.2.9` without adding a new format, provider, service, or theme surface: sandbox boundaries are
enforced by the operating system before a command runs, a warm build writes only the outputs a change affects and keeps
the clean build's bytes, the site is processed in bounded memory at scale, stable `producer`/`consumer` SDK subpaths
replace `dist/` deep imports, the CLI renders from one registry, a change-to-publish receipt chain verifies offline, the
version and theme-contract tables are generated and gated, three getting-started workflows ship, and the shipped
importers are measured against pinned real-world sites. An existing `0.2.9` site needs no content migration: every new
key, contract, and command is opt-in. See [upgrade notes](docs/upgrade-0.2.10.md) and
`fixtures/compat-0.2.9/README.md`.

### Added

- Enforce the filesystem and network boundary with an operating-system control before a command runs, and record the control in a `SandboxReceipt`; a host that cannot apply it refuses the run instead of recording an unconfined result. Case: `acc-0210-sandbox-enforcement-3`.
- Write `.mizzen/invalidation-plan.json` from `mizzen build --diagnose`: the versioned `InvalidationPlan` naming every output a warm build rebuilt and the shortest causal chain to each changed input. A warm build's bytes equal a clean build's. Case: `acc-0210-incremental-outputs`.
- Process the site in bounded chunks so peak memory no longer grows with the square of the page count: the `related` output keeps each page's five best relations instead of every pair, and a record page looks its source record up by id through an index. The output is byte-identical, and a 50,000-record benchmark joins the 1,000 and 10,000 ones. Case: `acc-0210-streaming-scale-3`.
- Expose stable producer, consumer, evidence, and permissions entry points as `@velella/mizzen/producer` and `@velella/mizzen/consumer`, so a clean project imports them by subpath with no `dist/` deep import; an unknown input field is refused at its JSON Pointer with the contract's own `unknown-key` code. Case: `acc-0210-public-sdk`.
- Render `mizzen --help`, the parser's unknown-command gate, and `mizzen agent schema cli` from one shared registry, preserving the existing help, JSON diagnostics, and exit codes; the help bytes are pinned by a checked-in fixture and `schema/cli.schema.json` describes the surface document. Case: `acc-0210-cli-foundation-3`.
- Verify the change, check, approval, and publish proposal chain offline: `mizzen conformance` runs a `chain` case kind and `mizzen trace replay --chain <chain.json>` verifies a chain against the trace that recorded the run, with a stable code and position for a missing phase, a check with no event, a refused approval, or a publish path the trace never edited. The chain ships its closed version 1 contract and `schema/receipt-chain.schema.json`. Case: `acc-0210-receipt-chain`.
- Generate the version and theme-contract tables from code and gate them with `mizzen check site`, which reports `docs-truth.stale-table`, `docs-truth.unknown-table`, and `docs-truth.unclosed-table` at their source line; `node scripts/docs-truth.ts --write` regenerates them. Case: `acc-0210-docs-truth-3`.
- Add three getting-started workflows under `docs/recipes/` — a basic site, a data-driven site, and a verified change — each starting from `mizzen init --starter` with the version 1 `starter.json` contract (`schema/starter.schema.json`). Case: `acc-0210-adoption-recipes`.
- Evaluate pinned public documentation sites with `mizzen import --corpus <manifest>` and compare them with a committed baseline, and write the migration proof card from `mizzen import <name> <dir> --proof-card <file>`. Case: `acc-0210-real-world-corpus`.

## 0.2.9 — 2026-12-05

This release adds trusted agent operations, verified change proofs and portable evidence contracts, cross-repository federation and propagation, documentation importers (Sphinx, Read the Docs, Jekyll, Hugo, Nextra, Docsify, Astro Content Collections, Jupyter notebooks), API reference formats (GraphQL, AsyncAPI, TypeDoc, Rustdoc, Javadoc), hosting/redirect/version/Algolia migrations, and offline export. An existing `0.2.8` site needs no content migration: every new key, contract, and command is opt-in. See [upgrade notes](docs/upgrade-0.2.9.md) and `fixtures/compat-0.2.8/README.md`.

### Added

- Import saved Jupyter notebooks with `mizzen import jupyter`: preview Markdown pages, code and captured text, extract static images, and report omitted output at its notebook position. Case: `acc-030-jupyter-notebooks`.
- Add `apiReference.format: graphql` to build deterministic reference pages from pinned GraphQL SDL schemas with type links, deprecations, source positions, and surface diffs. (#1570)
- Generate deterministic AsyncAPI reference pages, aligned JSON, and surface coverage with positioned diagnostics for unresolved references.
- Add `apiReference.format: typedoc` to import TypeDoc 2.0 JSON snapshots with signatures, inheritance, source spans, symbol links, and baseline signature diffs. (#1572)
- Import locked rustdoc JSON into stable reference pages and compare snapshots to report removed Rust APIs.
- Import pinned Javadoc JSON snapshots into distinct overload-preserving reference pages with symbol link and tag diagnostics.
- Track translation reviews by source hash in `translation-review.json` and `mizzen surface --json`, including the status and provenance of locale fallbacks.
Theme contract 1.9 adds optional translation review metadata to page sources.
- Added `mizzen import version-archive` and `@velella/mizzen/version-archive` to migrate archived documentation versions with canonical URLs, banners, and equivalent-page links (#1577).
- Add `mizzen import hosting` and `@velella/mizzen/hosting-config` to preview and translate Netlify (`netlify.toml`) and Vercel (`vercel.json`) build, base, header, and redirect settings into `mizzen.yml` with positioned semantic-difference reporting.
- Define the versioned Verified Change Envelope contract, its canonical bytes, positioned diagnostics, and the conformance fixtures for valid, missing-base, and invalid-scope changes.
- Define the Stable Source Identity contract and check in the fixture host with its expected reports.
- Define the Versioned Evidence Vocabulary contract and check in the fixture with its expected reports.
- Add a small, self-contained Sphinx source fixture with a captioned toctree, an image, a figure, and one unsupported `raw` directive, with its expected mapping and diagnostic checked in.
- Add a small, self-contained Jekyll source fixture with a custom collection permalink, a local image, a plugin-dependent page, and its expected inventory.
- Publish the ChangeEnvelope schema with the package and its canonical parser from the compiled module, deriving ids for the envelope and both snapshots and refusing a missing base, an escaping scope path, or a mismatched id with stable positioned diagnostics.
- Resolve namespaced repository, commit, path, symbol, block, and record references, and reject colliding namespaces and ambiguous paths at their source spans.
- Read every evidence state with its reason, source, and snapshot, and keep an absent signal unknown instead of zero or verified.
- Define the Portable Knowledge Bundle contract and fixtures: a source snapshot, graph, evidence, visibility, content hashes, and artifact references, with canonical bytes and positioned problems.
- Define the public capability descriptor and its versioned preflight result.
- Run the Verified Change Envelope acceptance case (acc-030-verified-change-spec) from the compiled package and packaged schema: two independent producers give byte-identical envelopes, and a missing base or invalid scope is refused.
- Verify Stable Source Identity from the packed, installed package.
- Verify the Versioned Evidence Vocabulary from the packed, installed package.
- Add the canonical Portable Knowledge Bundle writer and offline verifier: sorted content-addressed entries, a digest over the manifest, and a refusal of tampered, missing, executable, or private-in-public entries.
- Resolve client capabilities to a compatible path or a versioned preflight refusal.
- Run the Portable Knowledge Bundle acceptance case (acc-030-knowledge-bundle-spec) from the compiled package: two writes give byte-identical files, an independent consumer verifies every referenced hash offline, and a tampered, missing, or executable entry is refused without executing content.
- Verify the Portable Capability Descriptor from the packed, installed package.
- Publish the Portable Policy Decision contract: one versioned allow/deny with actor, resource, policy fingerprint, snapshot, approval reference, positioned diagnostics, and a representative fixture whose denials carry no refused source or value.
- Define the versioned Verification Receipt contract, its canonical bytes, positioned diagnostics, and the fixtures for a valid receipt, a changed artifact byte, and a missing required check.
- Define the SARIF 2.1.0, JUnit, and LCOV evidence contract and fixtures: every report names its source and snapshot, every result normalizes to one evidence state, and a broken report or unresolved source stays invalid.
- Replay one fixed policy and snapshot into portable allow/deny decisions with actor, resource, policy fingerprint, snapshot, and approval reference; a denial carries a stable machine-readable code and no refused source or value, and the canonical report is deterministic in any request order.
- Create and validate versioned Verification Receipts offline with derived proof, check-output, and artifact digests, required check ids, and deterministic ordering.
- Define the versioned provenance interoperability contract: map source identity, builder, snapshot, and artifact SHA-256 digests to an in-toto Statement v1 with a SLSA provenance v1 predicate, shipping the input schema, positioned diagnostics, conformance fixtures, and the exact field claims the fixture exercises.
- Define the public offline change attestation contract: an optional detached Ed25519 signature over a canonical change envelope or verification receipt, bound to its payload hash and target snapshot and verified against a trust policy that pins the public key.
- Define the version-1 public change conformance contract and its fixture manifest: valid, invalid, tampered, visibility-restricted, and version-mismatched cases each name their public check, expected outcome, and stable codes. The schema ships at `schema/change-conformance.schema.json`.
- Run the Portable Policy Decision acceptance case (acc-030-policy-decision-spec) from the compiled package: one fixed policy and snapshot replay to the checked-in decisions, a reversed request list gives byte-identical canonical text, every denial omits the refused source and value, and an invalid policy is refused.
- Run the Versioned Verification Receipt acceptance case (acc-030-verification-receipt-spec) from the compiled package: the checked-in receipt is reproduced byte-for-byte and a changed byte or missing required check is refused.
- Map provenance inputs to canonical in-toto/SLSA statements from the compiled module: subjects sorted by artifact name, the repository and snapshot recorded as resolved dependencies, and invalid, duplicate, or empty artifact digests refused with stable positioned diagnostics.
- Sign and verify offline change attestations with deterministic Ed25519: a pinned key signs the canonical envelope or receipt bytes and its target snapshot, a trusted signature verifies with no network or clock, a wrong key, changed payload, or other snapshot is refused with a positioned code, and missing input is reported as unsigned instead of trusted.
- Run public change conformance from an installed manifest with `mizzen conformance <manifest.json> [--format markdown|json]`: every declared valid, invalid, tampered, visibility-restricted, and version-mismatched fixture is executed through the public parsers, and a missing fixture or a case this build cannot execute fails instead of passing silently.
- Run the provenance interoperability acceptance case (acc-030-provenance-interop) from the compiled package: an independent reader verifies every recorded in-toto/SLSA claim, artifact order cannot change the bytes, and malformed, duplicate, or empty artifact inputs are refused with positioned diagnostics.
- Run the Offline Change Attestation acceptance case (acc-030-change-attestation) from the compiled package: a pinned signature over the fixed envelope verifies as trusted, a wrong key, changed payload, or other snapshot is refused with the checked-in codes, unsigned input is reported as unsigned, signing twice gives the same bytes, and a verification receipt is bound to its proof hash and snapshot.
- Run the Public Change Conformance acceptance case (acc-030-change-conformance) from the compiled package: a clean project outside the repository runs the checked-in manifest in Markdown and canonical JSON, every required fixture id appears, a restricted bundle's bytes never reach the report, and a missing fixture or an unexecuted case fails the run.
- Define the Independent Producer SDK contract and fixtures: explicit snapshots and evidence in, canonical envelope and bundle bytes with positioned problems out.
- Define the Independent Read-only Consumer SDK contract and fixtures: read one bundle directory, verify every byte, and diff two snapshots with a fixed field and entry order.
- Add the Independent Producer SDK: assemble, validate, and write a canonical ChangeEnvelope and Portable Knowledge Bundle from explicit snapshots and evidence, with no engine pipeline.
- Implement the Independent Read-only Consumer SDK: read a Portable Knowledge Bundle directory, verify every entry byte offline, and diff two snapshots in a fixed field and entry order.
- Define the public local extension manifest contract: version 1 capabilities, requested permissions, and a SHA-256 entry digest, with the discovery and preflight result types and a fixture covering valid, excess-permission, mismatched-integrity, traversal, absolute, and missing cases.
- Define the versioned public stability and migration contract: the surface snapshot, the semver and deprecation policy, the version-0 migration, and the positioned diagnostics for an unannounced breaking change.
- Implement SARIF, JUnit, and LCOV evidence normalization offline: read the three reports without starting their tools, bind every result to a source and snapshot, and keep malformed, unsupported, or unresolved input invalid with positioned diagnostics.
- Run the Independent Producer SDK acceptance case (acc-030-producer-sdk) from the compiled package: an external project builds the checked-in change and bundle, passes byte-level conformance, verifies the written bundle offline, and gets a positioned diagnostic for an invalid input.
- Verify the Independent Read-only Consumer SDK through the installed package: acc-030-consumer-sdk reads, verifies, and diffs the checked-in snapshots from a clean project, and the tampered, missing, version-mismatch, absent-manifest, and non-JSON cases fail with their recorded codes.
- Discover local extension manifests from configured paths and preflight them without execution: version, name, entry, capabilities, requested permissions, and a SHA-256 entry digest are checked, excess permissions and mismatched bytes are refused, and traversal or absolute entries never reach the filesystem. Results are deterministic across configured path order.
- Add the versioned stability snapshot reader, the version-0 migration, and the compatibility check that refuses an unannounced breaking change.
- Verify SARIF, JUnit, and coverage evidence through the installed package: acc-030-evidence-report-interop reads the checked-in reports from a clean project, and a broken report, an unsupported version, an unresolved source, or a mismatched snapshot stays unverified.
- Run the Local Extension Manifest acceptance case (acc-030-extension-manifest) from the compiled package: the checked-in valid extension is discovered ready, an excess permission and a mismatched SHA-256 are refused before execution, traversal and absolute entries are refused, and the configured paths give the same result in either order.
- Verify the stability contract from the compiled package: the version-0 fixture migrates to the checked-in snapshot, the compatible report is byte-stable, and an unannounced or early removal fails.
- Define the public Shareable Change Proof Card contract and fixtures: version 1 fixes the canonical JSON and SVG fields for the repository, base and target snapshots, public scope, receipt-derived verification status, receipt link, and positioned diagnostics, with checked-in success, tamper, failed-check, and artifact cases.
- Define the Shareable Verified Semantic Diff contract: a public version 1 input over a verified change and its actual snapshots, a deterministic JSON report and HTML page that link every change to its source, evidence, and receipt, unchanged paths and headings, and positioned diagnostics that keep private paths and absolute references out of public output.
- Define the public Claim Coverage Map contract and fixtures: version 1 fixes the claims-to-evidence JSON and HTML shape, the covered-only-through-verified-citation rule, public withholding, positioned diagnostics, and the mixed, duplicate-claim, and unknown-public cases.
- Emit the Shareable Change Proof Card from a real envelope and a versioned verification receipt: the builder derives verified status from the receipt digest, required checks, artifact bytes, subject id and snapshot, writes deterministic canonical JSON and SVG, and drops the card to unverified when either artifact changes without printing a private page or local path.
- Implement the Shareable Verified Semantic Diff: build a deterministic public JSON report and HTML page against the actual snapshot bytes a Verified Change Envelope names, compare Markdown by heading section, list unchanged paths and headings, link every change to its source, evidence, and receipt, and mark a change incomplete when its evidence is removed while withholding private paths and absolute references.
- Build the Claim Coverage Map: version 1 maps public claims to positioned source spans and versioned evidence, raises coverage only through a verified citation, keeps broken and uncited claims unknown, withholds private claims, and writes deterministic JSON and HTML.
- Define the public contract for the Unknown Evidence Map: unknowns carry a source span, sorted scope, stated reason, and the one evidence id that resolves them, with public filtering and a versioned reconciliation rule.
- Define the versioned Decision Provenance Story contract: a public JSON document and HTML page that follow a decision through its supersession chain, publish each predecessor's source sections and the semantic diff that replaced it, and report a removed source or a withheld record as an explicit state instead of a shorter history.
- Run the Shareable Change Proof Card acceptance case (acc-030-change-proof-card) from the compiled package: an external project builds the checked-in canonical JSON and SVG from a real envelope and versioned receipt, a changed envelope, required check, or artifact byte drops the card to unverified with its recorded code, and the public artifact keeps a private page and a local receipt path out of both formats.
- Run the Shareable Verified Semantic Diff acceptance case (acc-030-verified-diff-share) from the compiled package: the checked-in report and page are reproduced byte-for-byte, each change links to its source, evidence, and receipt, order cannot change the bytes, and removing a change's evidence marks the installed report incomplete with the recorded diagnostic.
- Verify the Claim Coverage Map through the installed package: case `acc-030-claim-coverage-map` compiles the package, imports `evidence/coverage.js`, and confirms the checked-in JSON and HTML, the covered-only-through-verified rule, public withholding, and the positioned duplicate-claim diagnostic.
- Implement the Unknown Evidence Map: unknown entries carry their source span, sorted scope, reason, and needed evidence id; only a verified record resolves one, public filtering keeps private unknowns out of the JSON and HTML, and reconciliation names added, removed, resolved, reopened, changed, and stable entries.
- Build the Decision Provenance Story from parsed decision records: follow a superseding decision back to its predecessor, publish the predecessor's source sections and the semantic diff in context, decision, rationale, alternatives, links, and evidence, and keep a removed record or a withheld audience as an explicit missing or withheld step in deterministic JSON and HTML.
- Verify the Unknown Evidence Map through the installed package: case `acc-030-unknown-evidence-map` compiles the package, imports `evidence/unknown-map.js`, and confirms the two fixture snapshots resolve only through verified evidence, the checked-in JSON and HTML bytes, the reconciliation, public withholding, and the positioned duplicate-unknown diagnostic.
- Run the Decision Provenance Story acceptance case (acc-030-decision-provenance-story) from the compiled package: an external project follows the checked-in chain to its predecessor, builds the canonical JSON and HTML, reports a removed record as an explicit missing step with its positioned code, and keeps private text and a withheld record out of both formats.
- Define the public Source-guided Documentation Tour contract and fixtures: version 1 fixes the docs-to-source JSON and HTML shape, stable `stop-<id>` links, the snapshot-bound current and stale rule, public withholding, positioned diagnostics, and the mixed, moved, duplicate-stop, and unknown-public cases.
- Define the public contract for the Change Impact Story: predictions and observations match on kind and target, a node is confirmed only by verified evidence, unmatched predictions and observed differences stay visible, and public filtering keeps withheld targets out.
- Define the versioned Agent Handoff Proof contract: a shareable JSON document with the task, proposed change, evidence, checks, remaining work, and a filtered trace, plus the offline verify and replay path a fresh consumer reads without the previous process state.
- Build the Source-guided Documentation Tour: version 1 turns public docs stops into stable `stop-<id>` links and source-span links, marks a stop `stale` when its recorded snapshot is not the current one, withholds private stops, and writes deterministic JSON and HTML.
- Implement the Change Impact Story: matched predictions and observations become public impact nodes with the observed span, only verified evidence confirms them, unmatched predictions and observed differences stay visible, the diff adapter turns a controlled API change into page and section observations, and withheld targets never reach the JSON or HTML.
- Build the Agent Handoff Proof: turn a parsed trace into a shareable JSON document with the task, change receipts, evidence, checks, and remaining work, withhold every reference the reader's audience may not see, carry the filtered trace for offline replay, and verify or replay it from a canonical digest with no producer state.
- Define the public Citation Quality Lab contract and fixtures: version 1 fixes the per-claim answer score, block-citation resolution against a snapshot, explicit unknowns, public withholding, positioned diagnostics, and the mixed, bad-citation, duplicate-answer, and unknown-public cases.
- Add the Shareable Migration Proof Card contract: `MIGRATION_PROOF_CARD_VERSION` ships from `@velella/mizzen/contracts`, and `docs/verified-change/migration-proof-card.md` fixes the public input (a real import's accuracy and coverage reports plus the paths a card may name), the canonical JSON output, the derived `complete` flag, public withholding, and the positioned diagnostics. The checked-in fixture is a plain import with one unsupported file that needs a person, so no reader can read it as complete.
- Verify the Source-guided Documentation Tour through the installed package: case `acc-030-source-guided-tour` compiles the package, imports `graph/tour.js`, follows every public stop to its real source span, checks the checked-in JSON and HTML, surfaces the stale stop after a moved source path, withholds private stops, and reads the positioned duplicate-stop diagnostic.
- Verify the Change Impact Story through the installed package: case `acc-030-change-impact-story` compiles the package, imports `propagation/impact-story.js` and `diff/impact.js`, confirms the checked-in JSON and HTML bytes, turns a controlled API change into observations, keeps a withheld target out, and reports the positioned invalid-fixture diagnostics.
- Run the Agent Handoff Proof acceptance case (acc-030-agent-handoff-proof) from the compiled package: a fresh consumer builds the checked-in proof bytes, verifies and replays the handoff with no prior process state, and confirms the staff-only check, internal page, private diff, and local paths are absent while a dropped check fails verification.
- Score externally supplied answers claim by claim against snapshot-bound block evidence, reject a plausible answer whose citation is stale, missing, or does not quote the block, and publish the deterministic JSON and HTML citation quality report.
- Generate the Shareable Migration Proof Card from a real import: `src/import/proof-card.ts` recomputes file, block, link, and asset fidelity from the importer's accuracy and coverage reports, publishes every public manual item with its source and line, derives `complete` so one unresolved item can never read as a full migration, withholds items outside the public path list, and replaces a note that quotes a machine-local path. The same reports in any order give byte-identical canonical JSON.
- Add case `acc-030-citation-quality-lab`: the installed package reproduces the checked-in citation quality JSON and HTML, rejects the plausible bad-citation answer at zero percent, and positions the duplicate-answer diagnostic.
- Verify the Shareable Migration Proof Card through the installed package: case `acc-030-migration-proof-card` compiles the package, imports the fixture with the real plain importer, rebuilds its accuracy and coverage reports, and reproduces the checked-in canonical card byte-for-byte. The one unsupported file stays visible as an unresolved manual item and keeps `complete` false, reordering the reports cannot change the bytes, a manual item outside the public path list is withheld, and a machine-local manual source is refused with `migration-proof-card.report` without leaking the path.
- Define the public release evidence pack: one versioned document binding a release to its in-toto/SLSA provenance, docs and code checks recorded by output hash, and the tarball and attestation files it carries by relative path and SHA-256, with offline verification and positioned diagnostics.
- Define the public contract for the Public Reproducibility Comparison: two isolated build records are reproduced only when every locked input, the config, the tools, and every output digest agree, the first divergence is attributed to its category and path, and public filtering keeps a withheld path out of the JSON and HTML.
- Define the v1 multi-repository trust map contract: two namespaced bundles, private and public variants, and positioned diagnostics.
- Implement the public release evidence pack: assemble the canonical pack from release outputs with the existing provenance mapper, read it offline under the contract rules, and verify downloaded bytes and policy-required checks so a changed tarball or a lost required check is refused with a positioned diagnostic.
- Implement the Public Reproducibility Comparison: two isolated builds are compared by locked input, config, tool, environment, and output digests, the first divergence is attributed to its category and path, an environment-only difference stays visible without failing identical bytes, and a withheld path is counted instead of rendered.
- Build the multi-repository trust map: combine two namespaced bundles and filter private and public variants.
- Define the versioned Verification Timeline contract: one HTML page and one JSONL document from a parsed trace, covering the task, change, check, approval, and publish-proposal events, with explicit gaps for a missing receipt or an invalid approval.
- Define the public contract for the Public Proof Explainer: versioned claims, limitations, and missing or unexecuted receipt checks, with representative fixtures and positioned diagnostics.
- Verify the public release evidence pack through the installed package: compile the package, read the checked-in pack from the built module, and confirm that a changed tarball or a removed required check is refused.
- Run the Public Reproducibility Comparison acceptance case (acc-030-reproducibility-challenge) from the compiled package: two isolated builds compare as reproduced, a changed pinned input and a changed host time zone are attributed to their category, a private differing path is withheld, and the invalid fixture gives its positioned codes.
- Verify the multi-repository trust map through the installed package: case acc-030-organization-trust-map.
- Build the Verification Timeline: project a parsed trace into an ordered HTML page and JSONL document, keep every recorded event including refusals and skipped work, filter references the reader's audience may not see, and emit explicit gaps for a missing receipt or an invalid approval.
- Implement the Public Proof Explainer: derive proved, failed, missing, and unexecuted claims from a versioned receipt, keep explicit limitations, filter public rows, and write matching canonical JSON and Markdown.
- Run the Verification Timeline acceptance case (acc-030-verification-timeline) from the compiled package: build the checked-in JSONL and HTML bytes, keep the missing receipt and refused approval visible as gaps, replay the same event order, and confirm the staff-only check, internal page, private publish proposal, and local paths are absent.
- Verify the Public Proof Explainer through the installed package: case acc-030-proof-explainer, with valid, missing, and unexecuted checks, matching written and JSON results, and the recorded diagnostic for an invalid receipt.
- Define the Sphinx import contract: the folder it accepts, the file kinds it maps, the directives it converts, the toctree navigation it generates, and the positioned `import.*` diagnostics an unsupported directive produces.
- Add the Read the Docs configuration import contract: `READTHEDOCS_CONFIG_VERSION` ships from
`@velella/mizzen/contracts`, and `docs/verified-change/readthedocs-import.md` fixes the parsed host configuration (docs
folder, builder, pinned tools, and every setting with its line and state), the positioned diagnostics, and the
multilingual fixture. Only the Sphinx folder and builder map; every other hosting setting is reported, not dropped.
- Define the version-1 Jekyll import contract: the file kinds, URL rules, diagnostic codes, checked-in fixture, and expected mapping.
- Implement the Sphinx importer: read `conf.py` as text, convert reStructuredText pages, toctrees, admonitions, code blocks, images, and figures, generate the navigation, copy assets, and report an unsupported directive at its source span while keeping its text visible.
- Add `mizzen import readthedocs`: parse a Read the Docs v2 configuration into the public `ReadTheDocsConfiguration`
document, map `sphinx.configuration` and `sphinx.builder` to Markdown pages and their URL shape, turn each
`locale/<code>/LC_MESSAGES` gettext catalog into that page's translation and a `languages` entry, and report every
hosting setting Mizzen cannot carry — formats, submodules, the build image, pinned tool versions, and unknown keys — at
its own line so the accuracy report never calls the migration full.
- Import Jekyll Markdown, front matter, collections, permalinks, and static assets, keeping each page's exact URL and reporting plugins, Liquid tags, layouts, and unknown permalink placeholders at their source spans.
- Add a small, self-contained Hugo source fixture with a taxonomy, a page bundle image, and mapped and unmapped shortcodes, plus its expected inventory.
- Define the public contract for the Nextra import (`NEXTRA_IMPORT_VERSION` 1): `readNextraSiteOf` reads `pages/` and
its `_meta.json` files into a deterministic page order with each page's source and destination URL, reports every
component as converted, common, or custom with its line, and refuses a broken meta file at the line JSON names. The
checked-in Nextra fixture and `expected.json` pin the success and failure cases.
- Run the Sphinx import acceptance case (acc-030-sphinx-import) from the compiled package: preview and import the checked-in multi-page fixture, report the unsupported `raw` directive at its span, and build the generated project with the theme.
- Verify the Read the Docs configuration import through the installed package (`acc-030-readthedocs-import`): the test
compiles the package into a temporary folder, parses the checked-in `.readthedocs.yaml` into the pinned public document,
imports the multilingual fixture with the real readthedocs importer, and checks that the accuracy output names every
unsupported hosting setting at its line plus the reStructuredText page and the page outside the docs folder that need a
person.
- Verify Jekyll Import through the installed package: the compiled importer keeps the fixture's pages, post, and collection URLs, copies the image, reports the plugin and Liquid tags as manual items, writes identical projects twice, and builds the exact URLs.
- Define the version 1 Hugo import contract: the parsed site configuration, the converted page document, the taxonomy and shortcode data, and the expected fixture results.
- Implement the Nextra import (`mizzen import nextra`): pages under `pages/` keep their path with a `.md` extension, a
standalone `Callout` becomes a directive, theme imports are removed, `_meta.json` titles and order become the generated
navigation, `public/` and page-adjacent assets are copied, and every other component, expression, and `_meta` key is
reported at its line. The importer is listed beside the other source importers in the CLI, README, and import guide.
- Import Hugo content bundles, front matter, taxonomies, and assets: resolve page-bundle and static files, map `figure`, `ref`, and `relref` to Markdown, and report every unmapped shortcode, front matter key, and setting at its source line.
- Verify the Nextra import through the installed package (`acc-030-nextra-import`): the test compiles the package into a
temporary folder, reads the checked-in Nextra source into the pinned page order, source and destination URLs, folders,
and common-versus-custom component report, runs the real nextra importer for the converted pages, both copied assets,
and the `_meta` navigation, and checks that the accuracy output names every unsupported `_meta` key and component at its
line.
- Define the public contract for Docsify Import, including the `window.$docsify`
configuration parser that reports every unsupported setting with its position
instead of guessing.
- Define the public contract for the Astro content collections import (`ASTRO_COLLECTIONS_VERSION` 1):
`readAstroCollectionsOf` reads `src/content/config.ts` and `src/content/<collection>/` into declared collections,
records, drafts, and references, checks the schema subset it can read, and reports every unsupported construct, schema
violation, and missing reference at its line. The checked-in Astro fixture and `expected.json` pin the success and
failure cases.
- Verify Hugo Import from the compiled package: parse the pinned configuration, write the migrated pages, bundle, and static files, rewrite asset references, and inspect an unmapped shortcode in the accuracy report.
- Implement Docsify Import: `README.md` becomes the home page, the sidebar and
navbar become the generated navigation, the cover page joins the home page, a
route alias becomes a redirect, and an author-owned file under `_media` moves
to `assets/` so the built site still serves it.
- Verify Docsify Import through the installed package: the compiled module maps
the fixture, writes byte-identical projects, and builds every route.
- Preview or convert compatible Netlify, Vercel, and Cloudflare Pages redirect files with `mizzen import redirects`. The report points to rules that need manual review before any file is written.
- Additive ask render props raise the theme contract minor.
- Additive editorial state and queue fields raise the theme contract minor.
- Extend the theme-facing contract with the deploy manifest, host adapter, receipt, and preview comment types, raising the theme contract minor version.
- Define the versioned gateway session contract for agent, client, project, pinned snapshot, capabilities, and policy lock, with a positioned diagnostic for every missing or incompatible field.
- Give an agent a stable identity (agent id, client, and credential reference) whose session id and audit attribution do not depend on the prompt.
- Define the versioned sandbox execution profile with filesystem, network, environment, and resource limits, and refuse an invalid profile before anything is created or spawned.
- Define the versioned durable task state with goal, next step, snapshot, policy, checkpoint, receipt, lease, cancellation, and effects, and refuse an incomplete state before resume.
- Refuse an ambiguous repository, unknown change, or missing snapshot in a versioned multi-repository change-set manifest before any work starts.
- Pin each gateway session to one build snapshot and an explicit as-of value, so a repository change never silently moves reads, search, edit proposals, or verification onto a newer build.
- Bound gateway sessions, in-flight calls, and the wait queue, and answer overload with a retryable outcome while keeping active session state.
- Resolve a gateway session's identity through the configured credential verifier and bind it when the session opens, so later request metadata cannot change the authenticated actor.
- Bind delegated approval grants to the agent and to the person or service it acts for, and record both the actor and delegator in every audit line.
- Distinguish read, proposed edit, execute, and proposed publication in the gateway policy, each through its own capability.
- Keep every tool of a session on the build it opened with, serving reads, search, and resources from that retained snapshot instead of the moving project.
- Serve MCP over loopback HTTP with `--bind` (and `--port`), and require a `--credentials` file before a non-loopback address can listen at all.
- Honour expiry and revocation on approval grants for fresh connections and resumed sessions, with explicit time inputs.
- Classify read content as public, internal, restricted, or secret, and omit a field whose classification the reader's policy denies.
- Declare a versioned risk level for every gateway operation, and let a reserved operation require its own scope.
- Run each sandboxed command in a temporary workspace with a read-only source snapshot and a writable overlay, so a change never reaches the source before approval.
- Write each durable step's checkpoint and output digest through an atomic replacement, so an interrupted write preserves the previous healthy checkpoint.
- Choose durable retry eligibility from stable error codes and bounded backoff from an explicit seed, so replay reproduces the same schedule.
- Serve only the project a gateway owns: a session naming another project is refused without echoing it, and policy-hidden pages stay out of reads, search, resources, and error metadata.
- Bind an approval to its actor, action, resource, and snapshot, so a gated operation stays blocked until the exact matching approval is recorded.
- Report a policy denial as a stable code, policy reference, needed scope, and safe next action that names no restricted resource or value.
- Refuse sandbox reads and writes outside the workspace allowlist, including traversal, absolute paths, and source symlinks.
- Keep sandbox networking closed by default; a run reaches only a host and port the profile names exactly.
- Pin a session to its policy version and digest, and replay the same policy and inputs to the same allow or deny outcome.
- Pass only the environment names a sandbox profile allows, and keep host credential files out of the workspace and output.
- Apply sandbox deadline, output, CPU, memory, and disk budgets, and report a reached limit as its own result instead of a crash.
- Require a live, owned lease for durable task progress, refuse a competing owner, and take over an expired lease with the next generation.
- Bind durable retries to stable step and tool-call idempotency keys, so a repeated request records no duplicate edit, proposal, or receipt.
- Check least privilege and audit attribution end to end with two synthetic agents that have different scopes and delegating identities.
- Terminate run-owned processes and remove the temporary workspace after success, deadline, or cancellation while caller files stay intact.
- Bound sandbox stdout, stderr, and artifacts by size and type, and escape control sequences and active markup before a report or UI displays them.
- Resume a durable task after a process crash from its last healthy checkpoint, skipping every step that already succeeded.
- Record a sandbox execution receipt with profile and snapshot digests, exit status, resource use, and output digests, and verify it offline without rerunning the command.
- Cancel a durable task at a checkpoint boundary, keep its completed steps recoverable, and record one terminal cancelled status.
- Verify end-to-end sandbox containment: filesystem and network denials and resource budgets are recorded, and a later allowed run starts clean and unaffected.
- Migrate an earlier durable state through a versioned conversion, and keep the original file byte-identical when the conversion fails.
- Detect checksum and schema corruption in a durable state, fail explicitly, and suggest the last healthy checkpoint instead of reporting success.
- Bind every repository change to its repository id, pinned commit, build hash, and snapshot, so two repositories with the same folder or display name never merge.
- Verify durable recovery across disconnect, crash, retry, and corruption end to end: final outputs and the deterministic receipt match an uninterrupted run.
- Order cross-repository verification and publication proposals by their dependency graph, and report a cycle at the dependency edge before any edit.
- Build an isolated context pack per repository and link only explicitly cited evidence the reader's clearance admits; a denied link contributes no path or content.
- Publish the installed client contract in `initialize`: contract and protocol versions, transports, every tool with its capability requirement and input schema, answer formats, and per-capability fallbacks, so a client can check compatibility before it runs a tool.
- Define the versioned workflow pack manifest with identity, version, parameters, checkpointed steps, capabilities, policy, outputs, and evidence requirements, and refuse an incomplete or incompatible pack before any step runs.
- Negotiate the client contract and capability set at initialize: a newer client or session contract is refused with `contract-unsupported`, and every capability the client lacks is reported as a named fallback before any tool runs.
- Prepare one atomic proposed transaction per repository, preserving partial failure status and leaving every original source intact.
- Run initialize, discovery, read, edit proposal, error, and disconnect as recorded conformance scenarios; a gateway-only scenario is skipped, not failed, until #1780 lands.
- Expose gateway sessions and task run receipts through `mizzen agent session` and `mizzen agent task receipt`, so a client without MCP reads the same JSON.
- Name the fallback for clients without streamed answers or multi-repository support, so an older client gets a supported path instead of an unclear failure.
- Add a redacted gateway health report with fixed healthy, degraded, and unhealthy samples; an unhealthy or unauthenticated session is never reported as ready.
- Verify dependent changes together in their pinned workspaces: a required missing patch, a skipped check, or a failed behavior check marks the whole set unready.
- Invalidate an old cross-repository proposal and its dependents when a base commit, build, or snapshot changes, so nothing applies to the new snapshot until it is replanned and checked.
- Pin each workflow pack's manifest digest and origin digests in a reviewed lock, and refuse a changed input or source until the lock is rebuilt.
- Keep a session's policy lock across a reconnect: the same session reopens on its pinned snapshot, and a server that no longer serves the pinned policy refuses it instead of reinterpreting it.
- Generate a linked pull-request proposal per repository with title, scope, evidence, and dependency references, leaving creation and merge to an approved host action.
- Run client-neutral compatibility harnesses through one adapter boundary, keeping each harness's observed result separate.
- Negotiate the highest protocol version a client and server share, and refuse a client with no shared version with the upgrade path before any session or task state changes.
- Check a workflow run's parameters, pinned snapshot, and resource allowance before the first step, and keep a secret value out of every prompt, report, and diagnostic.
- Resume a partially failed cross-repository change set from its per-repository checkpoint: skip verified applied work, propose or verify only the rest, and keep dependents blocked on failure.
- Publish the client compatibility matrix as versioned JSON and a Markdown table that agree on outcomes and keep a skipped harness visible.
- Run a workflow pack through the durable task checkpoints, so every step binds its declared inputs, tool, budget, outputs, and checkpoint, and a resume applies only the steps that remain.
- Document a consumer-defined workflow pack with the public manifest, schema, lock, an original two-step fixture, its expected output, and the exact location of an invalid field.
- Discover installed and explicitly configured local workflow packs through `mizzen workflow list`, verify one against its reviewed lock with `mizzen workflow verify`, and run one from a caller-supplied steps file with `mizzen workflow run`, in stable order and without a registry.
- Verify a three-repository API change end to end: the product API, SDK, and docs produce three linked proposals, and one failed behavior check marks the whole set unready.
- Require evidence and executable acceptance checks for every declared workflow output, so finishing the last step without proof is never reported as workflow success.
- Declare page, block, repository, and session scale corpora with CPU and memory budgets that fail on a missing, mismatched, or over-budget measurement.
- Define the versioned audit event schema: actor, delegator, action, resource, policy, snapshot, receipt, and outcome, with no sensitive payload by default.
- Check a candidate against the published `0.2.8` package, including the MCP client configuration, and record every additive change before release.
- Ship a verified API-change workflow pack that plans SDK and documentation proposals from surface evidence and proves them with their required checks.
- Ship a redacted incident workflow pack that proposes troubleshooting and a workaround with evidence links, and records the required approval before proposing publication.
- Ship a release-preparation workflow pack that plans the version, changelog, migration, and documentation changes, and refuses any release claim that links to no executable acceptance case.
- Prove an installed custom workflow pack survives a crash: resume and full replay produce the same outputs, acceptance proof, policy, receipt, and results digest.
- Update the gateway graph incrementally: one changed file invalidates only its dependents, the result matches a clean build, and sessions keep reading their pinned prior snapshot.
- Schedule concurrent gateway work fairly: a bounded worker pool alternates short reads with larger tasks, so a mixed workload stays within budget and reads complete.
- Charge CPU, memory, storage, and request quotas per identity and project, refusing over-quota work without spending another scope's budget.
- Include content, pinned snapshot, capabilities, and policy lock in cache identity so a differently authorized session cannot reuse a restricted cached answer.
- Consume multi-repository manifests and their context packs in bounded chunks, keeping stable repository order and withholding the same evidence as a whole build.
- Inject reproducible seeded interruptions into checkpoint, lock, and audit writes; surviving files still validate and replay deterministically.
- Keep a recoverable copy of a durable state lock before migration, preserved on retry and after a failed intermediate step.
- Serve authorized reads on a healthy pinned snapshot when an optional writer or provider fails, with an explicit degraded status in CLI health and gateway reads while unauthorized reads stay rejected.
- Link every audited read, proposed edit, execution, and proposal to its session, task, direct actor, and delegated identity.
- Redact audit resource, reason, and metadata at export, and record every retention deletion with a receipt instead of rewriting the surviving events.
- Document the 0.2.9 contract changes and executable upgrade steps for gateway sessions, policy and sandbox, durable tasks, workflow packs, providers, editorial workflow, visibility, and offline export.
- Fail the release check on a missing benchmark measurement or scale-corpus budget violation, and report corpus dimensions next to their budgets.
- Query the audit ledger by actor, task, repository, outcome, and time range as JSON or Markdown.
- Export audit spans and measurements to OpenTelemetry only with explicit enablement and an https endpoint; a missing or failed collector reports a reason and changes nothing.
- Record duration, provider-reported tokens, tool calls, and resource use per audit task, and keep an unknown measurement unknown instead of zero.
- Map all 190 features of the 0.2.9 plan to a stable acceptance id and a committed test, and fail when a test is missing.
- Report denial, failure, and budget breach as local machine-readable alerts; missing or retained data reports unknown instead of a false recovery.
- Define the versioned external answer provider contract with model, endpoint, credential reference, and capabilities.
- Expose a versioned playground manifest built from the existing OpenAPI operation model, with servers, parameters, body, responses, and security descriptors, without changing the reference pages.
- Define the provider-neutral search index with versioned stable document ids, URL, block, locale, documentation version, facets, and resolved visibility, and filter an index for an audience without leaking a restricted title.
- Verify audit integrity end to end: a modified event, a rehashed record, or a silent deletion is invalid, and no public export carries a fixture secret.
- Index retrievable evidence from the same built content snapshot the HTML and Markdown twins use.
- Validate declared path, query, header, and body values against the operation schema before a request is built, reporting each failure at its own field.
- Expose bearer, API key, OAuth, and OIDC security descriptors to the playground and keep submitted credentials in runtime memory until the authorized send step.
- Diff two search indexes by stable document id and send only additions, updates, and deletions, so an unchanged page writes nothing and a removed page is deleted from the provider.
- Expose the public Ask Docs question interface with locale, version, and snapshot pins and one stable answer shape.
- Resolve playground server templates from explicit values or declared environment variables, rejecting a value outside the allowed set while the build keeps only templates and public defaults.
- Generate deterministic curl, JavaScript, and Python samples from a validated playground request, with placeholder credentials.
- Add interactive example declarations with a versioned front matter key and a positioned diagnostic for an invalid one.
- Local authoring sessions now pin the site root, agent identity, access policy, and file snapshot, and never open a network listener by default.
- Validate every answer citation at page, block, source span, and snapshot, and discard unsupported text.
- Define the playground host adapter: an approved request returns status, headers, body, and duration, while a static build creates no transport and makes no network request.
- Lock interactive example runtimes, dependency versions, and file digests in .mizzen-interactive.json; a normal build reads the lock and resolves nothing.
- Publish each interactive example's allowed files at content-addressed URLs with provider manifests, refusing out-of-scope paths and symlinks.
- The local authoring studio now lists permitted page URLs, source paths, blocks, collections, and assets, and omits paths outside the session policy.
- Return an explicit unknown with a next place to check when retrieval or citations leave no evidence.
- Classify playground failures as CORS, network, timeout, status, media type, or schema with stable human- and machine-readable codes, and never report an invalid response as a valid schema result.
- Generate a StackBlitz payload from an example's allowed files and pinned settings, with no private file or credential.
- Generate a CodeSandbox payload from the same locked snapshot, with an active link only when the page opts in.
- Run a declared example under its approved sandbox profile and expose the execution receipt with the pinned runtime inputs.
- Bound conversation history by a token budget and pin it to the snapshot, locale, and version of the question.
- Join a playground result to the declared status and media type, cap text and binary responses, and describe a binary body as a verified download instead of embedding its bytes.
- Keep interactive example manifests and embeds byte-identical across offline builds, in a stable file order.
- Expose loading, ready, failed, and unsupported renderer states, with a failed example's own source position in the payload, page JSON, and a diagnostic.
- The local authoring studio now resolves a block id to its file and exact source span, and marks a removed block or a moved span stale.
- Expose accessible playground form and result data: labelled controls with stable ids, field-attached errors, tab order, and a status always written as text as well as tone.
- Emit a static explanation, escaped code listing, and frame descriptor so an example stays usable without JavaScript or a provider.
- The local authoring studio now exposes the front matter schema's fields and positioned findings, and refuses an invalid front matter edit before it can replace healthy source.
- The local authoring studio now validates an asset's type, size, name, and destination, adds it safely, and denies an unapproved overwrite, escaping path, or symlink.
- The local authoring studio now detects an external file change before saving, refuses the stale write, and returns the current hash, span, and text to resolve the conflict.
- Verify a built playground operation end to end: resolve a server, validate a request with authorization, render code samples, execute a mock host call, match the declared response, and keep the fixture secret out of artifacts and logs.
- Verify one pinned example end to end: both embed manifests, the local sandbox run and receipt, and no restricted file or network request.
- The local authoring studio now saves a block edit by rewriting only its exact source span, keeping front matter, whitespace, and every other block byte for byte.
- Define the draft, in-review, changes-requested, approved, and scheduled editorial states with an explicit transition table, a positioned refusal that leaves the state intact, and `editorial.lock.json` as the public input.
- Declare page, collection, and block visibility as public, private, or an audience list; the public build contains only public content, and `:::private` or `:::audience{name="…"}` narrows a block.
Theme contract 1.2 adds the page visibility and site access fields, so a theme can read them without requiring the new minor.
- Filter indexed evidence by reader identity and visibility before any provider call, answer, or citation.
- Resolve a sync's write credential only from an injected runtime source, refuse a pasted secret in the target, redact the secret from receipts, and filter documents by the destination's audience policy before indexing.
- The local authoring studio now builds an incremental local preview with a page diff after a valid save, and keeps the last healthy preview when a build reports an error.
- The local authoring studio now applies the session policy and identity to reads, saves, and publish proposals, writes one receipt per save, and never merges or deploys.
- Resolve content owners, required reviewers, approval counts, and approver roles from `_data/editorial-policy.yml` by most-specific source path, and leave a page unapproved while a required reviewer is missing.
- Redact credential-shaped provider input and make answer logging opt-in without ever recording the question.
- Evaluate known-answer, unknown, locale, and version cases offline, failing a plausible answer with a wrong citation.
- Sync the provider-neutral index to Algolia explicitly with an injected transport and a credential-reference environment variable, and return a receipt that never carries the write key.
- Sync the provider-neutral index to Typesense, translating facets into filterable string-list fields and refusing a collection whose schema does not match before writing any document.
- Sync the provider-neutral index to Meilisearch with filterable facet fields, wait for every write task, and keep a failed or unfinished task a failed sync.
- Map answer, unknown, and correction outcomes onto the existing feedback signal, with the raw question opt-in only.
- Expose loading, answer, unknown, and error renderer states with followable citations and escaped provider markup.
- Record retryable search sync receipts: retry only transient provider failures under a bounded policy, verify the destination with a test query, and record counts, digests, attempts, and the query result without a credential.
- The local authoring studio is now exported from the package entry, so a client reads a page, edits a block, and receives a preview through the public API.
- Bind editorial review comments to a page, a block, and a source span, and keep a comment open or stale when its block changes or disappears instead of resolving it silently.
- Verify Ask Docs end to end from the installed interface with a fake provider, build hash, citations, and visibility.
- Verify all three provider adapters end to end with fake hosts, a changed and removed page, a simulated network error, and an offline Pagefind build that needs no provider.
- Apply the required approval count, reviewer list, and approver roles before recording an approval, and refuse author or owner self-approval and unauthorized identities.
- Publish `.mizzen/access.json`: a versioned map from each visible page and collection to its audiences and policy digest, so a host can enforce access without reading engine internals.
- Define the versioned deploy manifest with base path, build hash, file digests, redirects, headers, visibility, and environment, and refuse an unverified or inconsistent build in deployment preflight.
- Read the publish schedule from page front matter or `editorial.lock.json` and publish a page in a public build only when it is approved and the explicit `--as-of` day has reached its schedule.
- Write `editorial-queue.json` and, when the policy asks, `editorial-queue.html` with each reviewed page's owner, state, approval count, comment counts, and schedule, withholding every private review comment.
- Build an audience variant with `--audience <name>` (repeatable): each variant publishes only its permitted content, names its route and cache boundary in the access manifest, and never shares a cache entry with the public default.
- Connect a host-verified identity and its audiences to the access manifest with `decideHostAccess`, which answers 200, 401, 403, or 404 without adding an authentication service to Mizzen.
- Define the versioned consumer-host deploy adapter for create, update, verify, rollback, and delete, resolving credentials only from an explicit runtime environment and refusing unverified builds and unapproved destructive steps.
- Remove an expired page from its route, navigation, search records, feeds, and sitemap, and keep its old address as a redirect to the explicit destination or as a tombstone.
- Show draft and scheduled pages only in an explicit, authorized preview build, and treat a page's preview request as a request rather than permission for a public build to publish it.
- Record the actor, time input, reason, and content snapshot on every editorial transition, and replay the same transitions to the same state, history, and build output.
- Filter navigation, Pagefind search, related content, and suggestions by audience, so an unauthorized reader never sees a private page title or entry.
- Keep page JSON, source maps, feeds, sitemap, llms.txt, raw data, and the API free of private pages, records, and links in every audience variant.
- Verify the whole editorial lifecycle through the public build and CLI entry: a page moves from draft through requested changes and approval to a scheduled publish, self-approval and early publication are blocked, expiry redirects, and no private review comment reaches a public artifact.
- Declare safe 401, 403, and 404 outcomes: a denied response carries only a status and a stable code, never a confidential title, body, or page count.
- Give every variant its own cache key and `_headers` boundary: an audience or preview variant is `private, no-store` with `Vary: Authorization`, so one reader never receives another reader's cached bytes.
- Map a deploy manifest to GitHub Pages files, base paths, and settings, with a transport seam that verifies every expected public page path and asset.
- Map Netlify previews to a deploy manifest and record only the preview URL the host returns, so a failed upload or verification stays a failed outcome.
- Rebuild previews under the same audience and redaction rules, and let the next build and host check drop a removed page or role, including references that used to point at it.
- Map Vercel deployments with explicit project, target, and alias settings, keeping the credential out of both the manifest and the build output.
- Map Cloudflare Pages deployments and routes to the manifest's base path, with a failed URL verification recorded as a failed, retryable receipt.
- Bind a preview receipt to the host-returned URL, commit, build hash, and task, and let diffs and reports read that URL only after verification.
- Define the locked external source bundle, its `bundle.json` manifest, and the first Notion fixture, and refuse a missing, inconsistent, or format-mismatched bundle offline.
- Verify audience isolation end to end: representative variants agree across HTML, search, page JSON, and source maps, and a host with no verified identity serves only public content.
- Generate one stable pull-request preview comment from a verified receipt, with the preview URL, changed pages, coverage, and failed checks, ready for an authorized consumer to update in place.
- Require an approval bound to the intended preview and last known build hash for rollback and delete, and refuse operations that target production or a different snapshot before calling the host.
- Import Notion export pages, hierarchy, blocks, and assets, and report each unsupported block at its pinned page and line.
- Import Confluence spaces, pages, and attachments, and keep a custom macro as an unresolved item with its page, line, name, and remedy.
- Check the release candidate's private pages, private blocks, remote bind, credentials in sync receipts, and uncited provider output, with a recorded result per check.
- Verify every deploy host adapter against a fake host through the compiled package and a real build artifact, where a missing credential or an unexecuted verification never becomes a passing result.
- Import GitBook content, hierarchy, navigation, and valid links, and report unsupported variant semantics instead of hiding them.
- Import ReadMe pages, categories, and API reference pages, and count an operation the export lost in migration fidelity data.
- Copy permitted assets under stable digest names, rewrite image, download, and embed references to the copy, and refuse an invalid, changed, escaping, or unauthorized asset with a diagnostic.
- Record the published `@velella/lateen@0.2.8` run against the candidate and the renderer contract it consumes, so the theme claim is backed by an exact package version and a consumer harness.
- Map internal links and anchors to destination URLs, keep old source paths as redirects, and report a broken anchor at its page and line.
- Map recognized source restrictions to public, private, or audience visibility, and keep an unknown permission private instead of public.
- Define the snapshot-bound offline export manifest: the audience, locale, version, formats, ordered pages, derived metadata, and the canonical snapshot hash that pins them. The additive export records on the theme-facing output contract raise the theme contract minor.
- Reuse the shared accuracy report for external migrations: page, block, link, and asset totals on both sides, with each unresolved finding navigable at its page and line.
- Build print-ready HTML from the ordered document: a title page, a table of contents, one logical printed page per source page, and printable replacements for controls and embedded media.
- Derive a document title, language, version, and a page-and-heading bookmark outline from site metadata and navigation, and print it in the table of contents without a local path or clock value.
- Embed every local image and font a page references with its SHA-256 digest and a `<path>.license` sidecar, reading only the site tree and never the network; a missing asset fails the export before anything is written.
- Ship a documentation-migration workflow pack that previews the import, reports fidelity, proposes link repairs, builds the target, and refuses a complete-migration claim while content is unresolved.
- Verify all four external fixtures import and build twice from the compiled package with byte-identical output, no network, and every unresolved item accounted for.
- Render the PDF from the verified print HTML with core fonts, document metadata, a bookmark outline, internal destinations, external link annotations, and a receipt that pins the HTML digest and the renderer.
- Rebase internal page and heading links to their exported section or anchor in print, PDF, and bundle pages, keep external destinations absolute and marked, and rewrite local asset references to their bundled paths.
- Build the reproducible offline HTML folder: an index, one page per manifest entry at a stable path, relative navigation, a shared stylesheet, and embedded assets, with two exports producing identical bytes.
- Add a local search index and client to the offline bundle, and keep the visible contents and links working without JavaScript or any search service.
- Bound an export by page count and asset bytes, process pages and assets in deterministic chunks, and report a page, asset, or budget failure with an export.* diagnostic that writes no bundle and no successful receipt.
- Verify both export formats from the compiled package twice, comparing every digest and checking metadata, internal links, document structure, and the absence of private fixture content.
- Verify byte-identical builds and exports, durable crash recovery and terminal replay, and an edit rollback that preserves a later independent edit.
- Record the Node version beside the candidate commit and tarball digest in the release acceptance summary, so the publish evidence names the environment every case ran in.
- Map each stage of the 0.2.9 demo to its acceptance ids and committed tests, and record the candidate commit, Node version, tarball digest, and receipts the run must capture.

### Fixed

- Refuse traversal and percent-encoded write paths before the file system is read, and keep denied paths out of error messages.
- Check a runner's allowed arguments before it starts, so a granted command cannot receive an argument its policy does not name.
- Classify unsupported protocol versions, malformed payloads, and disconnects with stable MCP error codes, and keep stacks and credentials out of every answer.

## 0.2.8 — 2026-11-28

This release adds a compiled tool module for a page, control over the table of contents, social image templates a theme can ship, theme contract version numbers, and the data-site gaps an organization site needs. An existing `0.2.7` site needs no content migration: every new key is optional, and the only output that differs from `0.2.7` is the redirect page. The [upgrade notes](docs/upgrade-0.2.8.md) show each change with an example, and `fixtures/compat-0.2.7/README.md` records the compatibility check against the published `0.2.7`. Each item names the acceptance case in `release/scope.json` that proves it.

### Added

- Add the tool island. A page's `tool:` accepts an object form with `module`, `data`, `network`, `maxBytes`, and `allowImpure`: the build compiles the module for the browser with a content hash in its name, refuses CommonJS, `node:`, unattributed JSON, cyclic, and escaping imports, checks that the module is pure and inside its byte budget, copies its data files byte for byte, and hands the layout a `tool` prop. `mizzen tool check <module>` builds the module, imports it in Node with no DOM, runs it per `--input kind=path`, and validates each result against the new `tool-result.schema.json`. The string form of `tool:` is unchanged. See [Tool island](/tool-island/). Case: `acc-tool-island`.
- Add table of contents control. `{.no-toc}` leaves one heading out; `toc: { min, max }` in `mizzen.yml` or a page's front matter sets the listed levels, and `toc: false` turns the table off for a page. A page's `index.json` carries `toc` on the page and on an excluded heading only where it is used. An out-of-range level is `toc.range` and an unknown heading flag is `toc.flag`. See [Table of contents control](/toc/). Case: `acc-toc-flags`.
- Let a theme ship social image templates, tokens, and fonts: the manifest exports `social` with `resolve(options)` returning tokens and fonts, the `social-images` output looks in the site's `_templates/social/` and then the theme's folder, fills `token(<name>)` in attribute values, loads the theme's fonts after the site's, and uses the theme's `default.svg` when `social` names no template. See [Social images from a theme](/social-images/). Case: `acc-social-theme-template`.
- Export `THEME_CONTRACT_MAJOR`, `THEME_CONTRACT_MINOR`, and `TOOL_CONTRACT_VERSION` from `@velella/mizzen/contracts`. The theme contract is now version 1.1, and a per-file hash test guards the theme-facing contract files. A theme can declare the range it needs (`contract: { major, minMinor? }` in its manifest), and Mizzen reports `theme.contract-unsupported` when the major differs or the minor is newer than its own. See [Theme contract versions](/theme-contract/). Case: `acc-contract-version`.
- Close the data-site gaps of an organization site: `records` reads a dot path inside a local or `npm:` JSON or YAML source, a collection's `source` may be a list of files read as one collection, and a redirect page forwards the old address's query string and fragment to its target. Case: `acc-org-site-gaps`.

### Changed

- Fix the data benchmark: the gate compares CPU time, a one-record rebuild is faster, and the results are published from data. See [Performance](/performance/). Case: `acc-benchmark`.
- Fix the docs site deploy: build Lateen's stylesheet (`npm run ui:build`) and pin Lateen to `v0.2.5`, so the published site is no longer unstyled. The home page now uses Lateen's showpiece layout.
- Sign the GitHub Release: it now carries the tarball that was tested and published to npm, its `SHA256SUMS`, and a build provenance attestation made with the job's OIDC token, verified with `gh attestation verify` in the same workflow. The repository also runs OpenSSF Scorecard weekly and publishes the result. Tests: `test/ci-workflows.test.ts`.
- Release comparison: the baseline is the published `0.2.7` package. A changed public file passes only when `fixtures/compat-0.2.7/intended.json` names it with a reason; the report lists each one. Tests: `test/compat-0.2.7.test.ts`.

### Fixed

- Keep the public `Page.toc` field optional so existing theme fixtures and consumers can still construct pages. Mizzen continues to populate the resolved setting on the pages it builds.

## 0.2.7 — 2026-11-25

This release makes the engine a living source of truth for code, documentation, and agents: it shows what the product exposes that no page documents, runs the examples and records proof, ties each behavior to tests and ingested evidence, remembers why a decision was made, composes knowledge across repositories, proposes downstream tasks when a change lands, drafts evidence-first pages, and lets a consumer verify a published site offline. An existing `0.2.6` site needs no content migration; every new key, contract, and command is opt-in. The [upgrade guide](site/upgrade.md) lists the schemas and the compatibility result, and `release/scope.json` records the public acceptance case or test for each of the 100 features.

### Added

- Add opt-in executable documentation. Fences marked `test` can carry a stable id, a shared session, hidden setup and teardown, a file snippet, a runbook step, and expected stdout and stderr. `examples.execute` runs them during a build with a content-addressed cache, a bounded runner that denies the network and classifies time, memory, output, filesystem, and command violations, and a type-check against the imports' real exports. `mizzen examples lock` pins the runtime, packages, fixtures, and limits in `.mizzen-env.json`; `mizzen examples record` writes per-fence evidence with exit code and environment hash. Example status appears in `examples.json`, each page's `index.json`, and a verification proof. Existing sites that never opt in keep their bytes.
- Add public product surface coverage: a versioned adapter contract for symbols, commands, config keys, OpenAPI operations, data fields, and versions, with a source span on every item and an adapter rejected whole when its result is not the contract; built-in adapters read the package entry's exports, the running CLI's commands and flags, the config schema and resolver, the pinned OpenAPI document, the public data fields (a private field is never an item), and the declared versions; documentation evidence from links, inline code, directives, and file:line references distinguishes complete, partial, and missing documentation; `mizzen surface` reports the gaps with their kind, id, source, and introduction version, keeps a documented exclusion apart from a gap, compares two reports without a file rename counting as a regression, and exposes the counts and percentages by area in JSON, `mizzen check`, `surface.json`, and each page's `index.json`. See [Public surface coverage](/public-surface/). Tests: `test/surface-contract.test.ts`, `test/surface-adapters.test.ts`, `test/surface-coverage.test.ts`.
- Add product behavior contracts: authored `behavior` front matter with a stable id, title, normative statement, and per-entry source span; duplicate ids rejected with both locations; links to the public surface inventory, tests and expected outcomes, and public or pinned evidence; introduced/changed/deprecated/removed versions with a versioned query; supported, experimental, deprecated, and removed statuses with validated replacements; explicit os, language, and runtime environments; an evidence policy that leaves a claim without its required evidence `unverified`; drift for a changed signature, test, or evidence with the documentation and tests shown together; and a public `behavior.json` plus `behavior/index.html` matrix that withholds private behaviors and evidence values. Stable behavior references and the lookup shape for Decision Memory are documented. See [Product behavior contracts](https://github.com/velella-sh/mizzen/blob/main/docs/behavior-contracts.md). Tests: `test/behavior-contract.test.ts`, `test/behavior-report.test.ts`, `test/behavior-drift.test.ts`, `test/behavior-matrix.test.ts`, `test/behavior-cli.test.ts`, and the `behavior-contracts` acceptance case.
- Add decision memory: versioned decision records (ADRs) with an id, title, status, explicit date, and source are read and refused at their span when incomplete; the lifecycle keeps proposed, accepted, superseded, deprecated, and rejected with a supersession cycle refused; a decision links the APIs, behaviors, collections, and pages it affects and cites commits, pull requests, RFCs, and tests, marking an unresolved reference `unknown`; validity is by version or snapshot, and a "why" query returns the decision in effect at that version or snapshot with its rationale and rejected alternatives; the context compiler adds only the decisions in effect as active rules, and the same access policy covers the records and their citations. `mizzen decisions` reports the records and answers `why`; the `decisions` output writes `decisions.json` and a matrix page; `why_decision` answers over MCP. See [Decision memory](/decisions/). Tests: `test/decisions-parse.test.ts`, `test/decisions-lifecycle.test.ts`, `test/decisions-why.test.ts`, `test/decisions-context.test.ts`, `test/decisions-access.test.ts`, `test/decisions-e2e.test.ts`.
- Add explicit knowledge status: pages and records declare `unknown`, `unsupported`, `unverified`, `not-applicable`, or `out-of-scope`, with a scope limited to a surface, behavior, platform, or version, and a subject that declares nothing stays `missing` apart from all five. The status, scope, and public citations travel into the graph, the context packs, and the proofs; `mizzen knowledge` reports the counts and locations of unknowns, documentation gaps, and unsupported cases and compares two reports; a task criterion resting on an unknown or unverified claim is never proved; a private rationale or citation is redacted in public output; and one evaluation case answers a question whose evidence is missing. See [Explicit unknowns](/explicit-unknowns/). Tests: `test/knowledge-status.test.ts`, `test/knowledge-graph-pack.test.ts`, `test/knowledge-report.test.ts`, `test/knowledge-proof.test.ts`, `test/knowledge-eval.test.ts`.
- Pin external test, CI, and benchmark evidence by SHA-256 and evaluate page claims and behaviors offline.
- Query independent, locked knowledge snapshots across repositories and assemble attributable context offline: a versioned `federation.json` manifest of projects, namespaces, snapshot roles, and source locks that refuses a duplicate id or path; `knowledge.bundle.json`, one repository's graph, public surface, behavior contracts, and authorized evidence with a tool version and a SHA-256, in which private data is left out rather than redacted; `mizzen federation fetch`, which pins every bundle in `federation.lock.json` while a normal build reads only that lock and the local bytes; fully qualified project/snapshot ids, so two same-named nodes stay distinct; composition in which a cross-project edge exists only from an explicit reference and the graph and digest do not depend on retrieval order; `mizzen federation query`, one query that reaches a behavior, page, or evidence with namespaced citations; a pinned or compatible channel that selects a snapshot from the lock and version rules rather than publishing time, and reports a removed target instead of resolving elsewhere; `mizzen federation pack`, one shared budget with every omission attributed to its project; a cross-project evidence chain that preserves each link's digest; a missing optional bundle that yields a `partial` result while every known-good snapshot keeps its place; one access policy over the bundle, query, and pack, so a project the caller may not read never leaks through a node, an omission, or a name; and a project refresh that invalidates only the units that depend on it and equals a full recomposition. `mizzen federation`, the `federation` config key, `src/contracts/federation.ts`, and an offline three-repository fixture. Tests: `test/federation-compose.test.ts`.
- Detect semantic changes that affect declared consumers and prepare evidence-backed downstream tasks: a versioned `propagation.json` consumer manifest of surface, behavior, collection, page, symbol, decision, and evidence dependencies with a version policy and an approval policy, validated at its own JSON Pointer; a diff of two locked snapshots into versioned semantic events for surface, behavior, decision, and evidence changes, each with its source span and SHA-256, while an internal change that preserves the public surface emits nothing external; matching that selects only the consumers whose declared dependency changed; a preview of the downstream snapshots, pages, and task ids a release affects, before anything is published; compatible, breaking, and review severity against the consumer's version range; a task proposal with consumer-relative scope, executable acceptance criteria, change rationale, decision links, and only the evidence that repository is authorized to read, with the upstream source untouched; an approval policy under which a required approval holds a `pending-approval` receipt until an accepted approver is named; deterministic receipts that make reprocessing and an already-resolved impact a no-op while the earlier receipt stays retrievable; per-consumer `missing-bundle` and `permission` results that keep every successful consumer's result; `mizzen propagate check|diff|preview|propose|apply|receipt|verify`; `src/contracts/propagation.ts`, `src/propagation/`, two JSON Schemas, and an installed-package acceptance case. Tests: `test/propagation-contract.test.ts`, `test/propagation-e2e.test.ts`.
- Add coverage-driven authoring: every documentation gap becomes a registered authoring task that names the public surface item, its introduction version, and the evidence a draft must cite; a fixed rule set recommends a reference, guide, example, or runbook and records why; the evidence-first outline covers behavior, prerequisites, an example, limitations, and references and names every section that still needs evidence; the task and its context pack export for an external agent, and the returned draft is validated through one public parser; every normative claim must cite the surface, a behavior, or evidence, and an uncited claim, a dropped explicit unknown, a changed limitation, or a location conflict is refused before preview; a preview builds the page in a temporary copy and shows the HTML, the source diff, the citations, and the write gate, and the repository access policy plus an approval decide whether the page is written; verification checks examples against their recorded output, cited behaviors against the evidence policy, links, documentation coverage after a simulated merge, and the build, and prepares a pull-request proposal only with a proof, the remaining unknowns, and no publish or merge permission. A single-repository fixture traces an undocumented API from gap to task, draft, citations, example execution, proposal, and a merge that closes the gap. See [Coverage-driven authoring](https://github.com/velella-sh/mizzen/blob/main/docs/coverage-driven-authoring.md). Tests: `test/authoring-tasks.test.ts`, `test/authoring-page-type.test.ts`, `test/authoring-outline.test.ts`, `test/authoring-export.test.ts`, `test/authoring-citations.test.ts`, `test/authoring-unknowns.test.ts`, `test/authoring-location.test.ts`, `test/authoring-preview.test.ts`, `test/authoring-verify.test.ts`, `test/authoring-e2e.test.ts`, and the `coverage-driven-authoring` acceptance case.
- Add detached site attestations, Ed25519 signing, and offline verification of bundle files and public evidence against a consumer trust policy.

### Changed

- Publish versioned check reports from `_data/report-set.json`, with static run and comparison pages, trend data, and a public JSON endpoint. Collect doctor runs through `@velella/mizzen/reports`.
- Add a reproducible 0.2.6 compatibility check: the release comparison now defaults its baseline to the published `0.2.6` package, builds the compatibility site with that package and a candidate tarball, and reports URL, effective-configuration, CLI, contract-surface, and public-output differences in one review report; the published `0.2.6` package predates the page-head wiring, so only the head tags the candidate adds are normalized. A preliminary review is recorded in `fixtures/compat-0.2.6/`. Tests: `test/compat-0.2.6.test.ts`.
- Add `ComponentProps.inline`: true when a component was written as a text directive (`:name[label]{...}`), false for a leaf or container directive, an alert, or a component rendered with `renderComponent`. The Markdown stage marks a text directive's `<sl-component>` with `data-inline`. Tests: `test/render-component.test.ts`.
- Give the pages the engine generates a description: the blog archive and author pages, the API reference index, and each operation page now carry a `description` (the operation's or the document's own text, else a plain summary), so every page has one `description`, `og:description`, and `twitter:card`. Tests: `test/head-generated.test.ts`.
- Fix the page head: the build now prints Open Graph and Twitter tags, `og:image` for a page whose generated social image is written, a canonical link, and JSON-LD (`TechArticle`, `BreadcrumbList`, `ItemList`, a collection's `seo.jsonLd`) on every page, and a record's `seo` fields reach the head. `headMeta` was never called by the build; it is now the single owner of the head, so a page has one canonical link, one robots tag (a preview's `noindex` wins), and one description. The document title is the page's title, as before. Tests: `test/head-wiring.test.ts`.
- Update the docs site for Lateen 0.2.5: new pages [Lateen 0.2.5](/theme/) and [Presets and Theme Studio](/presets/), the site now uses the `mizzen` preset, and the upgrade, configuration, data API, and public fields pages mention what the theme adds.
- Add opt-in pinned example results. `mizzen examples record` captures dated per-fence evidence in `.mizzen-examples.json`, and builds expose it through `Page.examples` with stale detection and publish matching entries in `examples.json`. Existing sites keep their totals-only report and output bytes.
- Add `RecordPos.source` and `RecordPos.editable` to every collection record's position: the source the config names (a path, an `https:` URL, a package address, or a SQLite or NDJSON file) and whether `file` is a real local file the author can edit. A record read from a pinned download, a locked extraction, or a package keeps `.mizzen/data/<sha>` in `file` and now has `editable: false`; the NDJSON line is documented as a line of the stored result. Tests: `test/data-record-source.test.ts`.
- Add `renderComponent(name, props?, html?)` to `LayoutProps` and `ComponentProps`: a unit renders another component by name through the current registry, so `theme.overrides.components` apply, and the component's CSS sidecar and island join the page as if the content had used it. An unknown name is a `render.unknown-component` warning; units that render each other without end stop with `render.component-depth`. Both fields are always set by the engine. Tests: `test/render-component.test.ts`.
- Document how themes derive static data API links, including the deployment base, version policy, and publication rules, from the existing layout contract. Site builds are unchanged.

## 0.2.6 — 2026-11-19

This release makes agents first-class clients of the engine: versioned tasks, compiled context, recoverable MCP, atomic edits with proofs, tracing, evaluations, and readiness reports. An existing `0.2.5` site needs no content migration. The [upgrade guide](site/upgrade.md) lists the additions and the measured compatibility result.

### Added

- Add deterministic agent evaluations: versioned case and suite contracts with located validation problems; ten capability cases covering discovery, answer, context, edit, transaction, verification that is proved, verification that is fabricated, handoff, permission, and a conflict marked unavailable with its reason; a published five-component rubric with security as a critical, non-aggregate failure; per-case SHA-256 pins of the fixture, config, compiled pack, and recorded agent output; a runner seam whose default adapter is clock-free, offline, and replays recorded outputs while driving the engine's compiler, transaction writer, independent verifier, and handoff reader; a versioned report with a deterministic run id; baseline recording and comparison that marks a changed pin incomparable instead of a regression; a CI gate; `mizzen eval [suite] --format text|json --out --baseline`; an opt-in live adapter and scheduled workflow outside the engine; and an offline installed-package acceptance test. Tests: `test/evals-suite.test.ts`.
- Add human and agent interaction to tasks: one focused clarification question before any edit, recorded safe defaults with approval for risky ones, stage-scoped approvals, explained refusals with a recovery action, resumable checkpoints that never repeat an applied edit, public handoffs to a person or another agent without conversation history, feedback linked to the task and evidence, and expiry when the snapshot or approval policy changes. Tests: `test/interaction-e2e.test.ts`.
- Add the machine-readable `mizzen agent` CLI: `agent capabilities` reports task, pack, edit, verify, replay, and eval (with an explicit fallback for the unavailable eval), `agent schema` prints a command's input and output schemas and exit codes, and `agent task` registers from a file or stdin, previews and dry-runs without writing, runs idempotently with ordered versioned events and a cost/budget report, keeps JSON stdout separate from diagnostics, and resumes or cancels a paused task by id with a consistent conflict on a finished task. State lives under `.mizzen/agent/`; the installed-package smoke test exercises the whole journey with public JSON. Tests: `test/cli-agent.test.ts`.
- Add secure agent traces: a versioned schema with ordered events and parent references; safe input hashes and result references instead of bodies; links from context, edit, and verification events to the pack, patch, span, transaction, and diff; per-subtask token and call cost that agrees with the task budget; decisions, refusals, and approvals with a reason and policy, never chain of thought; nondeterministic timing separated from replay; search and summaries that link to evidence; an authorized export with redacted paths and credentials; bounded retention that keeps proof-critical events; read-only replay that reports result differences; a handoff for the next agent; and an offline installed-package replay that leaves file hashes unchanged. Tests: `test/trace-cli.test.ts`.
- Enforce a versioned least-privilege access policy: public read-only by default, semantic read restrictions for pages, blocks, collections, and fields, writes checked against both an allowed path and a scope with traversal and symlink refusal, named check-runner grants, per-capability approvals with stale-answer expiry, subtask delegation that can only narrow, network destinations limited to explicit stages, consistent redaction, and audit lines for every allow or deny. The policy reaches the graph and pack queries, edit apply, and every MCP read and edit tool; a policy is loaded with `--policy <file>`. Tests: `test/permissions-policy.test.ts`.
- Add `mizzen readiness`: scan a built folder against the public version 1.0.0 rubric across structure, navigation, context, examples, verification, permissions, and maintenance, with weights, prerequisites, located findings, remediation, and `unknown` for missing evidence. Write a versioned JSON report with a verifying digest, an SVG or Markdown badge, a comparison with an earlier report, and a gate over thresholds and critical rules. Add `mizzen check --agents` to score the staging build after a check. Reports drop private pages, absolute paths, tokens, and credentials before publication, and score `examples.evaluation` only from a matching `mizzen-readiness` suite, version, and build snapshot, including a real `mizzen eval --build <sha256>` report. Tests: `test/readiness-cli.test.ts`.
- Add task verification plans and version 2 proofs: every acceptance criterion maps to a check, fixture, and expected evidence, or to a human review that never passes automatically. Claims cite files, spans, records, checks, or reviews; missing evidence is named. Checks run with timeout, memory, path, and network limits. Verification reproduces the build hash, proves changes stayed in scope, verifies examples at their source span, and checks URLs, block references, and redirects before and after. `mizzen edit verify` consumes a proof plus public input in a fresh process, withholds success for failed, unrun, or missing evidence, and version 1 edit proofs still verify. Receipts bind the commit, tarball SHA-256, and CI result, and swapping the package or an input invalidates them. Tests: `test/verification-proof.test.ts`.
- Add versioned, content-addressed maintenance triggers: drift findings, stale pages, and data impact become idempotent tasks only when the snapshot and source changed. Tests: `test/maintenance-e2e.test.ts`.
- Add task proposals that carry goal, constrained scope, and acceptance, decide between a deterministic mechanical repair and an agent, and exclude any page, file, or write the site policy denies. Tests: `test/maintenance-e2e.test.ts`.
- Add budgeted maintenance context naming changed sources, affected pages, required checks, and every omission, so a model sees exact evidence before acting. Tests: `test/maintenance-e2e.test.ts`.
- Add external maintenance patches: validated against task, snapshot, scope, and policy, applied to text in memory only, refused when a source moved, and reported as a no-op when the change is empty or a person already made it. Tests: `test/maintenance-e2e.test.ts`.
- Add previews with the unified diff, required checks, affected published outputs, and a write gate that distinguishes dry-run, approval, allow, and deny without touching a source file. Tests: `test/maintenance-e2e.test.ts`.
- Add independent verification: every required check must pass, each claim must cite a changed file and a passed check, scope is proved, a version 2 proof is built and then verified again from public inputs. Tests: `test/maintenance-e2e.test.ts`.
- Add pull-request recipes as data with branch, title, body, evidence, impact, authorized files, and `publish: false`/`merge: false`; a later run updates the same open pull request instead of opening a duplicate. Tests: `test/maintenance-e2e.test.ts`.
- Add maintenance state that records a failure with stage and code, keeps the last good snapshot, source hashes, proposal, and pull request, and resumes only on an explicit retry. Tests: `test/maintenance-e2e.test.ts`.
- Add an end-to-end fixture where an API rename produces a task, a preview, one failed verification, a proved proposal, and a local recipe, with no network call and no merge. Tests: `test/maintenance-e2e.test.ts`.
- Add consistent behavior across MCP clients: a versioned adapter contract with located validation, capability detection from the `initialize` hello before any tool runs, explicit fallbacks (synchronous receipts, page offsets, propose-only editing) reported in `_meta.mizzen`, deterministic client configuration generated from one shared descriptor, environment references and redaction so no secret reaches a file, log, or trace, version compatibility with a clear upgrade error, and an installable client skill with a versioned manifest and SHA-256 checksum. Two client profiles are exercised through the public `mizzen mcp` entry point: the same reads and proposals, with the limited profile refused a write and paginated by offset. Tests: `test/clients-profiles.test.ts`.
- Add task-aware context compilation: a task contract becomes a ranked request, the knowledge graph selects entry points and closes their dependencies, and sourced fragments carry file, span, block or record id, and build snapshot. Tests: `test/context-e2e.test.ts`.
- Add fixed-budget packing with stable priority, whole-fragment admission, exact fragment/template/safety accounting, and omitted inputs explained as budget, permission, scope, or irrelevance. Tests: `test/context-e2e.test.ts`.
- Add per-criterion answerability with exact evidence shortages and concrete scope, approval, or evidence requests, plus deterministic pack diff, refill, cache refresh, and targeted invalidation. Tests: `test/context-e2e.test.ts`.
- Add `mizzen pack --task <file>`, which reads a task contract and `blocks.lock.json` and prints the compiled Markdown or JSON; private collection fields and denied principals never reach an entry, fragment, omission, or lineage report. Tests: `test/context-e2e.test.ts`.
- Add a versioned source and documentation knowledge graph: nodes and edges for pages, blocks, headings, links, includes, API operations, code symbols, snippets, collections, records, fields, transforms, joins, derived values, claims, evidence, checks, and lineage, each with its source span and stable identity. Tests: `test/graph-query.test.ts`.
- Add bounded graph queries for neighbors and the shortest evidence path, with snapshots, resumable partial results, audience redaction, and incremental refresh over page and collection units. Tests: `test/graph-query.test.ts`.
- Add `mizzen graph` and the `query_graph` MCP tool, which answer with the same schema and node ids. Tests: `test/graph-query.test.ts`.
- Add a recoverable MCP runtime: the handshake announces a contract version, task capabilities, and limits, and older clients keep the same core answers. Tests: `test/mcp-runtime.test.ts`.
- Add asynchronous pack, proof-verification, and task-replay operations with operation ids, progress measured in real work, cancellation at safe boundaries, bounded event queues, and recovery by operation id after a stdio disconnect. Tests: `test/mcp-runtime.test.ts`.
- Add stable snapshot-bound cursors to `search_docs` and `query_graph`, and a clear error for a cursor from another snapshot. Tests: `test/mcp-runtime.test.ts`.
- Make `apply_edit` idempotent with an optional key: the same key returns the same receipt, a different payload is refused, and a reconnect never applies the edit twice. Tests: `test/mcp-runtime.test.ts`.
- Add independent read, context, edit, and verify deadlines; machine-readable failures with code, stage, retryability, task, and source; and bounded, redacted responses that never carry a stack trace or a local path. Tests: `test/mcp-runtime.test.ts`.
- Pin every session to one site snapshot, signal when the site changes, and keep concurrent sessions' operations, receipts, and results apart. Tests: `test/mcp-runtime.test.ts`.
- Add deterministic multi-agent coordination: split a parent task into owned subtasks with distinct scopes, acceptance criteria, budgets, and dependencies; block overlapping writers before both start; lease a subtask's scope against one snapshot with owner-only renewal, release receipts, and lost-owner recovery that checks activity and state and never deletes a live edit. Schedule dependents only after prerequisite evidence, reject dependency cycles at split time, report duplicate work with reasons and an explicit merge or keep-separate decision, and aggregate only authorized per-subtask packs and proofs without mixing snapshots. Merge results in dependency order with stable ids so finish time never changes the diff, escalate unresolved conflicts to the parent or a human with both diffs and evidence instead of letting the last writer win, hand a subtask to a replacement with its checkpoint, lease, pack, check state, and applied transactions, and reconcile shared token and tool-call usage with the trace. The two-agent demo edits a guide and an example in parallel, rejects a deliberate overlapping claim, and produces the same files as a serial run. Tests: `test/coordination-demo.test.ts`.
- Add a versioned task contract and lifecycle: deterministic task, request, and snapshot identities; semantic scope validation before execution; executable acceptance criteria; independent context, tool-call, and time budgets; ordered state events with deterministic replay; expiry and revocation; explicit v0-to-v1 migration; and related-task discovery that redacts unreadable content. Tests: `test/tasks-e2e.test.ts`.
- Add atomic multi-file edit transactions: a versioned contract that pins the task, snapshot, patches, scope, invariants, and preconditions; span-safe combining and overlap reporting; all-or-nothing writes with hash-checked optimistic concurrency; semantic page, block, symbol, and record reservations; real-path and symlink boundaries; custom and JSON-schema invariants; content validation before activation; dry-run previews; actionable conflict reports; approved rebase onto a fresh snapshot; receipt-based rollback that preserves later independent edits; and proof and audit records written only after the whole transaction succeeds. Tests: `test/cli-edit-transaction-multi.test.ts`.

### Fixed

- Harden 0.2.5 data inputs and build reports: invalidate extraction locks for replaced sources while preserving unrelated entries, enforce stored API byte limits, prevent aggregate key collisions, accept valid SQL quoting, and fingerprint config rule values. Tests: `test/data-api-compat.test.ts`.

## 0.2.5 — 2026-11-19

This release makes data a first-class build input. Collections can read an API, a SQLite database, or NDJSON; rules
transform, join, and summarize them; a `public` allowlist decides what leaves the engine; and `data explain`,
`data transform-diff`, `data refresh`, and `mizzen reproduce` make a value, a rule change, and a build checkable. A
`0.2.4` site needs no content migration; every new key and command is opt-in. The
[upgrade guide](site/upgrade.md) covers the additions and the measured compatibility result.

### Added

- **API collection sources.** A collection whose `source` is an `https://` URL declares `records` and a `pagination`
  mode (`page`, `offset`, `cursor`, or `next`). `mizzen data fetch` reads every page, stores the combined list under
  `.mizzen/data/`, and pins the list and each page's URL, size, and SHA-256 in `mizzen.lock.json`; `--check` compares
  without writing. Limits, retries, allowed next-page origins, and an environment-variable credential are part of the
  config, and a failed page leaves the previous lock and store untouched. A build reads only the stored list and opens
  no connection.
- **SQLite and NDJSON collection inputs.** A collection can read a local `.sqlite`, `.sqlite3`, or `.db` file through
  one configured read query, or an `.ndjson`/`.jsonl` file of one JSON object per line. `mizzen data extract` writes
  the canonical result under `.mizzen/data/` and records its query id, row count, and SHA-256 in the lock; `--check`
  verifies without writing. A build refuses a missing, stale, or mismatched extraction instead of reading the source,
  and equivalent SQLite and NDJSON rows produce the same result bytes.
- **Collection transforms.** A collection's `transform.steps` rewrites records before validation and publication with
  `select`, `remove`, `rename`, `default`, `cast`, `normalize`, `map`, `date`, `unit`, `filter`, and `dedupe`. Steps run
  in order, an absent path does nothing, and `validate: before-and-after` checks the raw record too. `mizzen data
  transform [name] [dir] --limit <n> --json` previews the output and every finding without writing.
- **Collection joins.** A collection's `join` enriches its records from other collections on a key, with `inner` or
  `left` type, per-source `fields`, `onConflict`, `onNull`, `onMissingKey`, and `many` handling. The primary record keeps
  its id, order, and URL; a chain of joins is allowed and a cycle is rejected. A secondary file is part of the build
  key, so an incremental build matches a full one.
- **Aggregate collections.** A collection whose `source` is another collection and that declares `aggregate` publishes
  groups by one or more fields, with optional month or year buckets, `count`, `count-distinct`, `sum`, `average`, `min`,
  and `max` metrics, `where`, `missing`, and `empty` policies. Group ids and order are independent of source row order,
  and a summary is a normal collection for lists, records, feeds, search, and the API.
- **Public fields.** A collection's `public` allowlist names the dot paths every public output may publish. The record
  keeps every field internally, so transforms, joins, permalinks, and filters still read it; pages, twins, page JSON,
  collection indexes, search, feeds, changelog, and the static API apply the same view. `id` is always public, an
  absent policy publishes every field as before, and a public setting or template that names a private field fails
  with `data.public-reference`.
- **Field lineage.** `mizzen data explain <collection> <id> --field <path> --json` reports one field's versioned
  (`format: 1`) chain from its source hash and row, through schema renames, transform rules, joins, and aggregates, to
  every page URL and static API path that publishes it. `--public` prints permitted metadata only and refuses a field
  the collection's `public` policy does not allow. The command writes nothing.
- **Transformation rule diff.** `mizzen data transform-diff <baseline> <proposed> [dir] --collection <name>
  --format text|json --check` runs two configs over the same locked input and reports records added, removed, or
  changed by id, both values per field, the step that last wrote it on each side, and the affected outputs. Both
  configs and the input are hashed; unequal input hashes are a target error. Exit `0` is unchanged, `1` a change under
  `--check`, and `2` an invalid or incomplete comparison.
- **Scheduled data refresh.** `mizzen data refresh [dir] --collections <a,b> --report <file>` fetches the selected
  sources, validates the whole site and its quality rules, and writes one deterministic `mizzen-refresh/1` report with
  the stage, lock hashes, source status, record counts, and changed ids. A failed stage restores the previous lock
  bytes. The checked-in recipe runs the refresh with `contents: read`, builds and diffs the result, and lets only a
  final `contents: write` job commit `mizzen.lock.json` and `.mizzen/data/` and update one review pull request.
- **Diagnose and reproduce builds.** `mizzen build --diagnose` writes `.mizzen/build-report.json` with the input hashes,
  effective config and reference date, tool and theme versions, environment, and every publishable output hash.
  `mizzen compare <a> <b>` groups differences under inputs, config, tools, environment, or outputs and flags an
  unexplained output difference. `mizzen reproduce <report> [dir] --check` preflights a recorded build, and
  `--out` rebuilds without the cache and exits `1` when the output hash differs.

### Changed

- A collection source with `records` and `pagination` is fetched and locked as one record list; a source without them
  keeps the previous byte-for-byte behavior and is parsed by its extension.
- Transforms, joins, and aggregates run before a collection's schema, dates, derived values, lists, feeds, and API
  outputs, and their configuration is part of the build key. Changing a rule refreshes exactly the output it affects,
  and an incremental build writes the same bytes as a full one.
- `mizzen data fetch` and `data extract` are the explicit network and database commands. A build still opens no
  connection and reads only the content-addressed store and lock.
- Generated reports are versioned: lineage reports use `format: 1`, refresh reports use `mizzen-refresh/1`, and build
  reports use format `1`.

### Fixed

- Rule-diff diagnostics stay within the documented diagnostic ids, so a consumer that allowlists ids does not reject
  an incomplete comparison.
- A refresh that fails at fetch, validation, or quality restores the previous `mizzen.lock.json` bytes instead of
  leaving a partially updated lock.

### Compatibility

- `0.2.4` Markdown, front matter, configuration, navigation, CLI commands, and flags remain supported. A 0.2.4 site
  builds at the same URLs with its existing theme; the new keys and commands are opt-in.
- The release compatibility test builds the committed compatibility site with the published `0.2.4` engine and the
  `0.2.5` tarball in separate empty projects and compares every public file and canonical link. The 0.2.4 baseline is
  in `fixtures/compat-0.2.4/baseline.json`; the recorded result is in [the upgrade guide](site/upgrade.md).
- Node 24 or later is required, as in 0.2.4.
- Generated JSON reports the engine as `0.2.5`; consumers should read `version` from `@velella/mizzen`, not pin an
  older literal. Document-format versions are separate and did not change with the engine version.
- Builds still open no network connection. `data fetch`, `data refresh`, `published-site check`, and the network
  commands are explicit.

## 0.2.4 — 2026-11-18

This release turns migration, change review, and data operations into normal parts of a build. Existing `0.2.3`
docs and data sites need no content migration; the new features are opt-in. The
[upgrade guide](site/upgrade.md) covers the additions and the compatibility checks.

### Added

- **Site migrations.** `mizzen import plain|docusaurus|mkdocs|starlight|vitepress <dir>` inventories an existing
  site, previews the conversion, writes a Mizzen project, rewrites internal links, and reports per-file and per-block
  accuracy and coverage. Manual items are tracked, `--fail-on-manual` gates CI on them, and a preview cannot leave a
  source path outside the generated project. Docusaurus versions, locales, and `static` files; MkDocs Material
  admonitions, tabs, and snippets; Starlight autogenerated sidebars and locales; and VitePress `base` and `rewrites`
  are carried over, with a bilingual and a subpath fixture proving the result builds.
- **Stable block ids.** A declared `{#id}` or a content-derived id is carried through HTML (`data-block`), Markdown
  twins, `blocks.lock.json`, and the source map. A block keeps its id after edits, reordering, heading changes, and a
  move to another page; a previous heading anchor stays an alias, and a duplicate id, a removed block, or a link to a
  removed block is reported with its source position. `mizzen build --update-blocks` writes the lock.
- **Semantic change review.** `mizzen diff` matches blocks by their stable id, ignores whitespace and shifted line
  numbers, and reports headings, code and its language, table cells, link and image destinations, record values,
  pure moves, edits after a move, and uncertain matches. Every change carries its before and after source span, and
  `--change-type` filters one kind. JSON reports `schemaVersion: 1`.
- **References that survive renames and moves.** A stored reference names the page's source path, the block id, and
  the format version. `resolveReference` reaches the block's current URL after a permalink change or a block move,
  reports a recorded removal separately from an unknown id, and works in the site, `get_block_source --block`,
  `mizzen pack`, and `mizzen references check` for a batch.
- **Collection schema versions.** A collection records its schema version; an incompatible field change is diagnosed
  and can fail the build, a migration is previewed before it writes, and older data can be upgraded through a rename
  and a type change while the public output remains stable.
- **Data quality rules and snapshots.** Configurable rules report missing fields, coverage and record-count drops,
  outliers, key numbers outside their thresholds, and stale sources against the build's as-of date. Exceptions are
  documented and dated, severities follow the CI policy, and the JSON report groups findings by collection and rule.
- **Record lifecycle.** Records can be retired, replaced, merged, or restored under one collection policy, with
  earlier URLs kept, and the sitemap, search, feeds, API outputs, and relation links following the replacement.
- **Data change impact.** Before publishing, a record change lists every page, list, feed, and API output it affects
  and why, and the prediction is compared with the real build diff; output published outside the predicted scope is
  flagged.
- **Pull request previews and rollback.** `mizzen build --preview-canonical` publishes a preview under its own base
  with `noindex`, provenance, a diagnostics report, a diff against the latest public build, and a manifest. A preview
  bundle carries its base and build hash, and the local host swap-and-rollback recipe is tested.
- **First project samples.** `mizzen init --starter` ships a technical catalog, a periodic report, and a mixed
  Markdown/data sample, each with a guide; the release smoke test builds all three from the installed package.
- **Measured build performance.** A repeatable benchmark records time and peak memory for 1,000- and 10,000-page
  sites in cold, warm, one-record, and search cases; `docs/performance.md` is generated from the saved run. `mizzen
  build --report` names each rebuilt page, the changed input, and the shortest dependency chain, `--workers` renders
  the same bytes with one or more workers, and a budget gates time, memory, and index size.
- **Text directives.** An inline `:name[label]{key=value}` becomes the theme component of that name, with the label
  as its children, so a term link or symbol reference sits inside a paragraph the way a block directive sits between
  them. A name the theme does not draw still reaches it, and the render step reports an unknown one as before.
- **Theme overrides.** `theme.overrides.layouts` and `.components` name site modules relative to the site
  root; each replaces one theme unit while every other unit keeps the theme's. A replacement may add a `<file>.css`
  sidecar beside it. A missing file, a path that leaves the site, or a name the theme does not have is an error rather
  than a silent fallback.

### Changed

- The blog, OpenAPI reference, code annotations, and docs version routing now run in the ordinary build: `blog`
  publishes post, archive, author, pagination, and Atom routes; `apiReference.source` writes an index and one
  searchable page per operation with navigation, twins, and sitemap entries; `annotations={…}` reaches the theme in
  one `data-code` attribute and `mizzen check` reports a bad entry at its fence; and `_data/versions.yml` serves the
  default release at the unprefixed URL while every versioned URL stays reachable.
- Imported component syntax from Docusaurus, Starlight, and VitePress is converted to Markdown instead of being left
  for the build to reject.
- Internal links in imported projects name the page's destination URL under the source site's base and content
  root, so a migrated site serves the same links.

### Fixed

- A removed block's links are reported once per inline link fragment, with the referring file and line, instead of
  once per page.
- A site-download preview writes one folder with its manifest, so a base-path preview and its rollback use the same
  bytes.
- Data quality baselines stay intact when config or collection loading fails, and a data migration source outside the
  site is refused on every platform.

### Compatibility

- `0.2.3` Markdown, front matter, configuration, navigation, CLI commands, and flags remain supported. A 0.2.3 site
  builds at the same URLs with its existing theme; new features are opt-in.
- The release compatibility test builds the published `0.2.3` fixture with the `0.2.3` engine and the `0.2.4`
  tarball in separate empty projects and compares every public file and canonical link. See
  [the upgrade guide](site/upgrade.md) for the recorded result.
- Generated JSON reports the engine as `0.2.4`; consumers should read `version` from `@velella/mizzen`, not pin an
  older literal. Document-format versions are separate and did not change with the engine version.
- Builds still open no network connection. `mizzen published-site check`, `network`, `data fetch`, and the new
  migration commands are explicit.

## 0.2.3 — 2026-11-18

This release makes a site's claims checkable after publishing, connects records across projects, and adds
authoring features for content that a docs team repeats. An existing docs or data site needs no content migration;
everything below is opt-in. The [upgrade guide](site/upgrade.md) covers the optional additions and the one
compatibility fixture.

### Added

- **Published-site checks.** `mizzen published-site check --sitemap <url>` fetches every URL a published sitemap
  lists and reports its status, canonical URL, and redirect destination as text or JSON. `--domain` limits the
  hosts it may request and `--redirects` supplies the expected final address for each old path. The check is a
  recipe for CI; a build still opens no network connection.
- **Network sitemap discovery.** `mizzen network sitemap` writes a sitemap index for the public projects in a
  `network.lock.json`, and the root `robots.txt` can point at it. Projects outside the lock, duplicate entries,
  and an index that points at itself are refused.
- **Cross-site record links.** A link written as `[[project:collection/id]]` resolves to the record's current page
  from the locked project inputs, so a renamed record does not require rewriting every referring page. A removed
  record and an unknown id name the referring file and line. No build request is made.
- **Record relations.** A list of ids in a field named by `references` resolves to the related records in record
  templates and list queries, in declared order. Changing a related record invalidates the pages, lists, feeds,
  and JSON that show it, and an incremental build gives the same bytes as a full build.
- **Report archive.** A run is identified by its configured fields and pinned inputs, the latest and archived
  report views keep stable URLs as later runs are published, and an earlier report can be rebuilt from its locked
  inputs. A filterable gallery shows the runs with their dates and commits.
- **Claim evidence.** A collection can name an `evidence` field whose claims map values to sources. The source is
  rendered beside the value with `:evidence[…]`, published with the same id and URL in the page JSON, and
  validated with the record. Private fields never reach an output.
- **Documented command checks.** A `test` fence meta says which code blocks are runnable examples. The
  `examples-report` output records each result, a failure points at the fence's file and line, and
  `examples.failOnFailure` makes `mizzen check` exit 1. A recipe wires the report into CI.
- **Page tools.** A page selects a browser tool with `tool:` front matter; the `page-tools` output copies it to the
  page's site-relative path and the theme receives the asset URL. A page without `tool:` loads no tool.
- **Blogs.** The `blog` config block plus post front matter writes post, archive, and author routes, pagination,
  search metadata, and an Atom feed. It never implies a blog from a folder name.
- **API reference.** A pinned OpenAPI document builds searchable, stable operation pages with navigation and
  source-position diagnostics. The input is a file in the repository; the build reads nothing else.
- **Code annotations.** `annotations={…}` on a code fence attaches notes to exact source lines. The notes are
  accessible HTML, keep their source positions, and stay byte-for-byte in the Markdown twin.
- **Code snippets.** A fence or include can read a line range from a source file, with the exact origin of every
  line and a diagnostic for a missing file or range. A change to the source rebuilds its consumers.
- **Shared content.** `::include` accepts parameters, nests, and reports the file and line of the fragment and the
  call site. A change to a fragment invalidates every page that includes it.
- **Math.** Inline and block math are rendered to deterministic MathML through the same source positions,
  diagnostics, and Markdown twins as other text; no runtime, stylesheet, or font is downloaded.
- **Documentation versions.** `mizzen versions snapshot <vN>` copies the current pages and navigation into a `vN/`
  folder, refuses a name that exists or is not newer, and writes nothing with `--dry-run`. Default routing and the
  existing versioned URLs are unchanged.
- **Component imports.** Docusaurus MDX, Starlight MDX/Markdoc, and VitePress containers and Vue components convert
  to readable Markdown or HTML, with a report for every pattern that has no exact equivalent. No Vue or MDX is
  executed.
- **Plugin contract.** A content validator, a Markdown transform, and custom outputs can be declared in
  `mizzen.config.ts`. Plugins declare the version, settings, and files they read, so a cached build misses when one
  changes; executable examples and a compatibility test pin the hooks.
- **API contract checks.** A page that cites a public TypeScript symbol or member is compared with the source.
  `drift.json`, `mizzen check`, and `mizzen doctor` report a changed signature, a removed symbol, or an unchecked
  claim; the config's `drift` key chooses whether a failure warns or fails.

### Fixed

- Published-site checks stop at off-domain redirects, reject non-2xx redirect destinations, and report malformed
  redirect locations instead of throwing.
- OpenAPI reference reading reports cyclic YAML aliases instead of overflowing the stack.

### Compatibility

- `0.2.2` Markdown, configuration, navigation, CLI commands, and flags remain supported. New features are opt-in:
  a site without their keys builds the same pages at the same URLs.
- The release compatibility test installs the published `0.2.2` and the release tarball in separate empty
  projects and builds the same 0.2.2 fixture with a fixed render fixture. All 197 public files, every canonical
  link, `_redirects`, and the sitemap URLs match; the only normalized value is the engine version stamp in
  `agent.json`. See `fixtures/compat-0.2.2/README.md`.
- The same fixture builds with the published `@velella/lateen@0.2.2` theme. Canonical links, theme assets, the
  Mermaid diagram, and redirect targets keep the configured base path.
- Existing CLI commands and flags are unchanged; new commands and flags are listed in [Command line](site/cli.md).
  Existing schemas gain optional fields, and the package exports gain optional contract types.
- Generated JSON reports this engine as `0.2.3`; consumers should read `version` from `@velella/mizzen` rather
  than pinning a literal. Document-format versions are separate.
- Follow the [upgrade guide](site/upgrade.md) before enabling the new authoring or publishing features.

## 0.2.2 — 2026-11-17

This release extends data publishing and adds tools for comparing builds, reading a site through MCP,
and finding stale documentation. Existing docs sites need no content migration; see the
[upgrade guide](site/upgrade.md) for optional additions and a collection migration example.

### Added

- **Collection feeds** publish Atom, RSS, and JSON Feed from declared collections, with stable entry ids,
  selected fields, and per-page alternate links.
- **Social share images.** `social.template` draws a 1200 by 630 PNG per page from an SVG template and
  declared fonts. Open Graph metadata points at it; rendering is deterministic across operating systems.
- **Data SEO.** Collection `seo` maps record fields to titles, descriptions, canonicals, `noindex`, dates,
  and JSON-LD. Record and list pages get structured data, real translations get hreflang links, and large
  sitemaps split into an index and per-collection files.
- **Recorded snapshots.** `mizzen data snapshot`, `data fetch`, and `data verify` pin or check a collection's
  source in `mizzen.lock.json`. `:snapshot[…]` displays provenance; raw JSON, CSV, and checksums publish
  downloadable data, with `raw.private` exclusions or `raw: false`.
- **Dated data.** `asOf` and `--as-of` set an explicit reference date; `dates.calendar` chooses Gregorian or
  Jalali formatting. Partial dates preserve their precision, date formats support English, Persian, and
  Arabic, and derived counts and bands use the reference date rather than the clock.
- **Calendar feeds.** `calendars` publishes deterministic RFC 5545 files, optional grouped calendars,
  reminders, per-record downloads, and calendar links for themes. Feed `window.days` selects entries in
  an explicit as-of window; independent parser tests check the calendar files.
- **Versioned static data API.** `api` publishes selected collections and fields as JSON, NDJSON, record
  files, schemas, and OpenAPI, with optional CORS/cache headers. Multiple versions can coexist with
  deprecation metadata; `mizzen api check --against` detects removed collections, fields, versions,
  and changed field types. A size budget warns without truncating output.
- **Recorded data history.** `mizzen data changes` lists pending events, `--write` appends them to
  `data-changes/<collection>.jsonl`, and `--check` detects unrecorded changes. Collection `changelog`
  selects fields and labels; a first import is one event. History becomes a read-only collection, and
  `:::changes`, optional history pages, and feeds display it using the data's snapshot date.
- **Several projects under one domain.** `network`, `network.lock.json`, and `mizzen network
  check|update|sitemap` provide pinned project metadata, cross-project links, shared search, and a sitemap
  index without making one build depend on another project's availability.
- **Analytics and verification.** Optional `analytics` settings add a deferred provider script and
  outside-origin reporting; `verify` adds search-engine ownership tags or files.
- **Stale page detection.** `covers` front matter, `mizzen stale mark`, and `docs-review.lock.json` record
  reviewed files. `mizzen stale` compares their contents without git history, a clock, or network access.
  Checks, page JSON, the theme, MCP, and a pull-request recipe expose stale state and changed files.
- **`mizzen mcp`** serves search, pages, exact source spans, diagnostics, packs, and records over stdio.
  It is read-only unless `--allow-edits` enables proof-backed edits; `--print-config` prints client setup.
- **`mizzen diff`** compares built folders or `--base <ref>` as text, JSON, or Markdown: added, removed,
  changed, and moved pages, section changes, broken URLs, files, records, and pending history events.
  `--fail-on` selects failures; a recipe comments on pull requests.
- **Theme starters.** `mizzen init --starter` copies a theme's starter into an empty folder, `--list`
  lists starters, and `--lang` selects optional languages.
- **Data-site documentation and example.** The quick start and references cover collections, templates,
  lists, search, feeds, SEO, social images, stable URLs, snapshots, dates, calendars, the API, history,
  and the theme contract. The agent Skill includes record editing and URL-lock workflows.

### Changed

- **Incremental data builds** track record-level dependencies and cache renders by record and referenced
  data. Editing one record re-renders its page and affected lists; `dev` and `watch` report reuse.
  Layouts that read unrelated records' fields without a list dependency are outside that cache contract.
- **Bounded build memory** releases rendered pages and written output files as the build progresses.
  Shared hreflang/sitemap lookups reduce repeated work; search indexing, time, and memory have measured
  budgets, and the performance page is generated from benchmark results.
- **CI and release checks** separate correctness, coverage, and scheduled performance work. Package smoke
  tests run on Linux, macOS, and Windows and exercise installed tarballs, deterministic data builds,
  verification, self-diff, MCP, and contract imports. Tags trigger provenance-enabled npm publishing
  only after verification and the full benchmark; prerelease suffixes use `next`, not `latest`.
- **Published contracts and schemas** include the new publishing, calendar, network, analytics, and stale
  types. A tarball listing test checks every schema and each schema reference in the docs.

### Fixed

- Collection Atom feeds include an author, and generated links do not advertise outputs that were not written.
- MCP edits have their own call timeout rather than inheriting the shorter read-tool timeout.
- CLI help, README command tables, documentation, and doctor guidance agree on the data, network, diff,
  and stale-page commands; the changelog configuration describes its label properties.

### Compatibility

- `0.2.0` and `0.2.1` Markdown, configuration, navigation, CLI commands, and flags remain supported.
  New publishing features are opt-in; adding the engine does not turn `_data` files into collections.
- The compatibility test compares all 594 docs-fixture HTML files against the actual `0.2.0` engine
  using a fixed render fixture. There are no intended HTML differences; theme appearance is tested separately.
- Existing schema files and fields remain available. Generated documents that carry an engine version
  now report `0.2.2`; consumers should read the exported `version`, not pin an older literal.
  Document-format versions are separate and do not change just because the engine version changes.
- Existing `changes.xml` and `changelog.xml` feeds retain their shapes. Data locks without snapshots
  remain valid. Commit the lock files of any new features you enable, and review published data fields.
- Follow the [upgrade guide](site/upgrade.md) before enabling collections or other publishing features.

## 0.2.1 — 2026-11-16

This release adds data sites: a collection of records read from a data file, validated, and built into pages, lists,
search, and URLs that do not move. The data contract is exported from `@velella/mizzen/contracts`; a theme can type
against it.

### Added

- **Collections** read records from a `_data` YAML, JSON, or CSV file, an installed npm package, or a locked HTTPS URL,
  with the position of every record and field, size limits, and `mizzen data fetch [--check]` with `mizzen.lock.json`.
  `:data[path]` and `::data-table` show data inside an ordinary page, and the cache and dependency graph track which
  pages read which data.
- **Data validation** checks each record against a JSON Schema and points at the failing field with a suggested fix,
  and checks unique ids, references between collections, and date fields. `onInvalid` decides whether a bad record
  stops the build, and the findings appear in `check` and `doctor`.
- **Search over data** writes per-collection `search` metadata, filters, sort keys, and aliases into the Pagefind index,
  `search-facets.json` with the search results URL parameters, and a compact `data/<name>.index.json` that is split
  into chunks when large.
- **Stable URLs** build slugs from fields (`{name|slug}`), resolve collisions with `disambiguate`, and keep
  `urls.lock.json`. A changed URL is an error until `mizzen build --update-urls` accepts it and writes a redirect;
  `aliases`, `onRemoved`, `urls.json`, and `mizzen urls check` cover earlier addresses and removed records.
- **Named views** build extra pages of one record from their own templates, kept out of navigation, search, and feeds.
- **List pages** turn an ordinary page into a filtered, sorted, grouped, and paginated list of a collection's
  records with `list` front matter: a reference date instead of the clock, one page per group value, `:count`
  on ordinary pages, `LayoutProps.list`, and a Markdown twin for every page.
- **Data pages** build one page per record from a collection's Markdown template: `:field[…]`, `:::if`,
  `:::each`, and `:::records` directives, front matter and URL patterns filled from fields, Markdown fields,
  per-language pages, collection navigation, `record:` links, data-file edit links and agent instructions, and
  span edits that refuse to make a record unparseable or invalid.

## 0.2.0 — 2026-11-13

This release makes the engine's claims checkable: the CLI reports what it actually does, an agent edit is
committed with its proof and audit record or not at all, trust and drift come from the build that wrote
the page, incremental work reuses only inputs it can prove unchanged, and a task pack explains every
selection, omission, and token it spent.

### Added

- **`mizzen doctor`** checks the config, content, output paths, runtime, and toolchain, and reports each
  check independently, including SARIF output and `--format json`.
- **`mizzen pack --request`** compiles a versioned task request from a file or stdin: task kind and
  intent, include/exclude/locale/version constraints, required references, and a hard token budget.
  Packs publish selection, omissions, source positions, trust evidence, and token accounting.
- **Machine-readable edit results** for `edit apply` and `edit verify` (`--format json`), including
  refusals, the failed check, and the paths a proof covers.
- **An edit provenance ledger** (`<patch>.audit.jsonl`) and an atomic source + proof + audit commit, so
  a failed step never produces a successful provenance record.
- **Same-build trust and drift evidence** in `site.data` for every page, with explainable levels,
  reviewer coverage, signal provenance, exact source spans, and explicit unknown/unavailable states.
- **Incremental builds** keyed by config, content, navigation, theme, outputs, and engine version, with a
  per-page Markdown cache, a dependency graph, a deterministic invalidation plan, and bounded worker
  scheduling. A cache miss, corrupt entry, or site code file falls back to a full build.
- **`mizzen watch`** coalesces bursts losslessly, survives watcher failures, and follows renames and
  atomic saves.
- **A portable Agent Skill** in `skills/mizzen`, installed with `npx skills add velella-sh/mizzen`, so a
  compatible coding agent has the engine's pipeline, contract, and edit workflows at hand.

### Changed

- CLI help, the README, and generated `AGENTS.md` guidance list only commands that exist.
- A packed install no longer inherits a `lateen` checkout beside the source tree.
- Example execution is isolated with resource limits, and skipped or unrun examples no longer count as
  passing evidence.
- Cache writes and audit appends are concurrency-safe; abandoned locks are reclaimed only when their
  owner is gone.

### Fixed

- Includes, theme assets, edit writes, and proof paths are confined through real paths, including
  symbolic links.
- Malformed trust counts, review evidence, drift severities, version bounds, token estimates, and
  diagnostic fields are reported instead of clamped or silently accepted.
- Git-history evidence, proof verification, worker rendering, and pack input have explicit bounds.
- Version bounds are compared without numeric overflow, and pack budgets honour estimator margins.
- Review lookups read the repository state once per build instead of once per page: on the 594-page
  fixture the trust pass fell from 7.7 s to about 0.2 s, and a cold build from 10.3 s to about 3.3 s.

### Compatibility

- The CLI commands and flags from 0.1.0 keep working. `--allow-unchecked` is required only for a patch
  that carries neither `expected` nor `beforeHash`.
- Generated JSON now carries the engine version `0.2.0`. Consumers that pinned the literal `0.1.0`
  string, including the old hard-coded engine check in the test suite, should read the exported
  `version` instead.
- The trust, drift, pack, and edit JSON documents gained fields; existing fields keep their names and
  meanings. A consumer that validates against the bundled schemas should update to the 0.2.0 schemas.

## 0.1.0

First release: the `mizzen` CLI and library, compiled to JavaScript with type declarations, plus the JSON schemas.
