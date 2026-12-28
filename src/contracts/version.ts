/** The theme contract major version: bumped when a theme-facing contract type changes incompatibly. 1 describes the 0.2.7 through 0.2.9 theme surface. */
export const THEME_CONTRACT_MAJOR = 1;

/** The theme contract minor version: bumped when a theme-facing contract type gains something additive. 0 is the 0.2.7 surface; 1 is 0.2.8, which added the tool island, the table-of-contents range, and the social image template; 2 added page visibility and the site access state; 3 added the ask render props; 4 added the API playground and example data; 5 added the deploy manifest, adapter, receipt, and preview comment types; 6 added the interactive example payload; 7 added the editorial state, queue, and withheld page; 8 added the offline export documents and receipt; 9 added translation review metadata; 10 through 12 added the rustdoc, javadoc, and typedoc API reference formats; 13 added the rendered HTML hashes an output can reuse from the build; 14 added the optional `parallel` flag on outputs for the bounded output worker pool. The generated table in `site/theme-contract.md` is rendered from `src/docs-truth/history.ts`, so a new minor adds its row there. */
export const THEME_CONTRACT_MINOR = 14;

/** The tool contract version: bumped when `ToolModule`, `ToolInput`, `ToolContext`, or `ToolResult` changes incompatibly. */
export const TOOL_CONTRACT_VERSION = 1;

/** The gateway session contract version this build writes and reads. */
export const GATEWAY_SESSION_VERSION = 1;

/** The sandbox execution profile version this build writes and reads. */
export const SANDBOX_PROFILE_VERSION = 1;

/** The sandbox enforcement record version: the operating-system control a receipt proves confined one run. */
export const SANDBOX_ENFORCEMENT_VERSION = 1;

/** The API playground contract version this build writes: the manifest and the renderer data the theme reads. */
export const PLAYGROUND_CONTRACT_VERSION = 1;

/** The evidence vocabulary format: the states, reasons, source, and snapshot binding one evidence record is read with. */
export const EVIDENCE_VOCABULARY_VERSION = 1;

/** The normalized report format: SARIF, JUnit, and coverage mapped to evidence bound to a source and snapshot. */
export const EVIDENCE_REPORT_INTEROP_VERSION = 1;

/** The Portable Policy Decision format: one allow/deny with actor, resource, policy fingerprint, and approval. */
export const POLICY_DECISION_VERSION = 1;

/** The change conformance manifest and report format: cases, their public expectation, and an explicit outcome. */
export const CHANGE_CONFORMANCE_VERSION = 1;

/** The Verifiable Change-to-Publish Receipt Chain: the change, check, approval, and publish proposal one consumer verifies offline. */
export const RECEIPT_CHAIN_VERSION = 1;

/** The offline change attestation format: one detached signature over an envelope or receipt and its snapshot. */
export const CHANGE_ATTESTATION_VERSION = 1;

/** The Independent Read-only Consumer SDK format: reading, verifying, and diffing Portable Knowledge Bundles. */
export const CONSUMER_SDK_VERSION = 1;

/** The Independent Producer SDK: the assembly, validation, and writing surface an external generator calls. */
export const PRODUCER_SDK_VERSION = 1;

/** The Public Stability and Migration format: one surface snapshot, its migration, and its compatibility report. */
export const STABILITY_CONTRACT_VERSION = 1;

/** The Deprecation Closure ledger: every deprecated public entry, its replacement, removal release, and documented migration. */
export const DEPRECATION_CLOSURE_VERSION = 1;

/** The Debt Closure ledger: every shortcut marker in scope, resolved or scheduled with an owner and rationale. */
export const DEBT_CLOSURE_VERSION = 1;

/** The public change proof card: the shareable JSON document and SVG picture built from an envelope and a receipt. */
export const CHANGE_PROOF_CARD_VERSION = 1;

/** The Claim Coverage Map: the public claims-to-evidence map, its JSON document, and its HTML page. */
export const CLAIM_COVERAGE_VERSION = 1;

/** The Unknown Evidence Map: the public unknowns report, its JSON document, its HTML page, and its reconciliation. */
export const UNKNOWN_EVIDENCE_MAP_VERSION = 1;

/** The Change Impact Story: the public predicted-versus-observed impact report, its JSON document, and its HTML page. */
export const CHANGE_IMPACT_STORY_VERSION = 1;

/** The decision provenance story: the shareable JSON document and HTML page that follow a decision through supersession. */
export const DECISION_PROVENANCE_VERSION = 1;

/** The Source-guided Documentation Tour: the public docs-to-source tour, its JSON document, and its HTML page. */
export const SOURCE_TOUR_VERSION = 1;

/** The Citation Quality Lab: the public answer-scoring report, its JSON document, and its HTML page. */
export const CITATION_QUALITY_VERSION = 1;

/** The Shareable Verified Semantic Diff: the public input, JSON report, and HTML rendering of a verified change. */
export const VERIFIED_DIFF_SHARE_VERSION = 1;

/** The Shareable Migration Proof Card: the public migration fidelity card built from an import's accuracy and coverage. */
export const MIGRATION_PROOF_CARD_VERSION = 1;

/** The local extension manifest format: capabilities, the requested permissions, and the entry digest. */
export const EXTENSION_MANIFEST_VERSION = 1;

/** The Agent Handoff Proof: the shareable bundle of task, change, evidence, checks, remaining work, and replayable trace. */
export const AGENT_HANDOFF_VERSION = 1;

/** The Multi-repository Trust Map: the combined map of knowledge, evidence, verification, and unknowns, its JSON, and its HTML. */
export const ORGANIZATION_TRUST_MAP_VERSION = 1;

/** The public release evidence pack: release provenance, docs and code checks, and the carried file digests. */
export const RELEASE_EVIDENCE_PACK_VERSION = 1;

/** The Verification Timeline: the HTML and JSONL projection of a trace's task, change, check, approval, and publish proposal. */
export const VERIFICATION_TIMELINE_VERSION = 1;

/** The Public Reproducibility Comparison: the public input, JSON report, and HTML rendering of two isolated builds. */
export const REPRODUCIBILITY_COMPARISON_VERSION = 1;

/** The Deterministic Output Certification: the public input and JSON report that certify recorded builds across operating systems, Node versions, locales, and time zones. */
export const DETERMINISM_CERTIFICATION_VERSION = 1;

/** The Read the Docs host configuration import: the parsed setting document and its positioned report. */
export const READTHEDOCS_CONFIG_VERSION = 1;

/** The Nextra site import: the parsed page order, the source and destination URL of each page, and its component report. */
export const NEXTRA_IMPORT_VERSION = 1;

/** The Astro content collections import: the declared collections, their records, drafts, references, and positioned problems. */
export const ASTRO_COLLECTIONS_VERSION = 1;

/** The Public Proof Explainer: the claim, limitation, and skipped-or-unexecuted explanation of a verification receipt, its JSON, and its Markdown. */
export const PROOF_EXPLAINER_VERSION = 1;

/** The Hugo site import: the parsed configuration, the converted page documents, and their positioned report. */
export const HUGO_IMPORT_VERSION = 1;

/** The Docsify shell import: the parsed `window.$docsify` document and its positioned report. */
export const DOCSIFY_IMPORT_VERSION = 1;

/** The source-bound localization review report. */
export const TRANSLATION_REVIEW_VERSION = 1;

/** The saved Jupyter notebook import and its positioned migration report. */
export const JUPYTER_IMPORT_VERSION = 1;

/** The hosting configuration import: Netlify and Vercel settings translated to Mizzen config with positioned semantic differences. */
export const HOSTING_CONFIG_IMPORT_VERSION = 1;

/** The version archive migration: archived version routes, canonical URLs, banners, and equivalent-page links. */
export const VERSION_ARCHIVE_MIGRATION_VERSION = 1;

/** The Incremental Outputs plan: what one warm build rebuilt, the causal chain to each changed input, and why a full build was the only safe answer. */
export const INVALIDATION_PLAN_VERSION = 1;

/** The Explicit Build Stage Boundaries report: each stage's declared inputs and outputs, its status, and the codes it reported. */
export const BUILD_STAGE_VERSION = 1;

/** The Real-Profile Optimization report and corpus: where one build spent its wall time and the ceilings a later build is compared against. */
export const BUILD_PROFILE_VERSION = 1;

/** The Dependency and Package Footprint report and budget: what `npm audit` and `npm pack --dry-run` report and the limits it is checked against. */
export const DEPENDENCY_FOOTPRINT_VERSION = 1;

/** The Test Architecture report: each suite tier's outcome and measured duration, and each failing test with its code and position. */
export const TEST_SUITES_VERSION = 1;

/** The theme starter contract: the `starter.json` a theme ships in `starters/<name>/` and the files `mizzen init --starter` copies. */
export const STARTER_CONTRACT_VERSION = 1;

/** The data benchmark report and budget: the document `scripts/bench-data.ts` prints and the limits it is checked against. */
export const DATA_BENCHMARK_VERSION = 1;

/** The performance budget ratchet: the per-case ceilings a committed budget may only tighten toward, and the codes a loosened or dropped limit is reported with. */
export const DATA_BENCHMARK_RATCHET_VERSION = 1;

/** The real-world corpus baseline: how the shipped importers carry a set of pinned public sites, and what `mizzen import --corpus` compares against. */
export const REAL_WORLD_CORPUS_VERSION = 1;

/** The Documentation and Release Consistency contract: the generated version and theme-contract tables, their reader, and their findings. */
export const DOCS_TRUTH_VERSION = 1;

/** The site configuration contract: `schema/config.schema.json`, its defaults, its resolution, and its diagnostic codes. */
export const CONFIG_CONTRACT_VERSION = 1;

/** The Unified Markdown Document: one page body, its blocks, and their exact source spans, read by rendering, twins, diffs, imports, and edits. */
export const MARKDOWN_DOCUMENT_VERSION = 1;

/** The Node and OS Compatibility matrix: what one `mizzen verify --runtime` run observed about a built folder. */
export const RUNTIME_MATRIX_VERSION = 1;

/** The content manifest contract: `schema/content-manifest.schema.json`, the `BuildResult.contents` document, and its diagnostic codes. */
export const CONTENT_MANIFEST_VERSION = 1;

/** The Cache Correctness proof: the reference output's digest and the outcome of every hazard a cache restore faces. */
export const CACHE_PROOF_VERSION = 1;

/** The lazy data processing contract: the record-memory cost of one collection, as `mizzen data transform --json` prints it. */
export const DATA_ITERATOR_VERSION = 1;

/** The Maintainability Gates report and budget: the four CI checks for module boundaries, complexity, coverage, and dependencies, and the limits they are checked against. */
export const MAINTAINABILITY_GATES_VERSION = 1;

/** The production validation report: the pinned sites and workflows a release candidate reproduces, and what `mizzen verify --validation` compares against. */
export const PRODUCTION_VALIDATION_VERSION = 1;


/** The Lossless Upgrades and Migrations record: the four facts one change must preserve, for two builds or one import. */
export const MIGRATION_ASSURANCE_VERSION = 1;

/** The documentation acceptance contract: the manifest of guide fences a repository test proves, the report a run writes, and the findings `mizzen check site` shows at each fence. */
export const DOCS_ACCEPTANCE_VERSION = 1;

/** The API Stability and Deprecation snapshot: the exports one release publishes and its compatibility with a baseline. */
export const API_SNAPSHOT_VERSION = 1;

/** The Contract Freeze record: every public contract a release publishes, its version, and its deprecation state. */
export const CONTRACT_FREEZE_VERSION = 1;

/** The public CLI surface contract: the commands, arguments, and options `mizzen --help` and `mizzen agent schema cli` publish. */
export const CLI_CONTRACT_VERSION = 1;

/** The agent schema contract: the command documents `mizzen agent schema` prints and the exit codes they share. */
export const AGENT_SCHEMA_VERSION = 1;

/** The Long-Running Reliability soak report: the reference output's digest and the outcome of every repeated build, watch session, concurrent gateway call, and crash recovery. */
export const SOAK_REPORT_VERSION = 1;

/** The MCP and Session Efficiency benchmark: what `mizzen mcp --benchmark` measured for startup, a snapshot rebuild, a long session, and concurrent calls. */
export const SESSION_BENCHMARK_VERSION = 1;

/** The Existing Importer Efficiency report: how many parses, front-matter splits, source reads, cache hits, and temporary files one import spent. */
export const IMPORT_EFFICIENCY_VERSION = 1;

/** The Comprehensive Security Review: the threat model a release commits to and the outcome of every defense that model rests on. */
export const SECURITY_REVIEW_VERSION = 2;

/** The Actionable Observability report: one bottleneck, the rebuild causes, the next fixes, and located failures for `mizzen build --report` and `mizzen trace show`. */
export const ACTIONABLE_REPORT_VERSION = 1;

/** The Recovery Without State Loss report: the hazards one `mizzen reproduce` pass found and what it did with each. */
export const RECOVERY_VERSION = 1;

/** The rollback receipt recovery writes when it moves state, so a later `mizzen reproduce --rollback` can put the bytes back. */
export const RECOVERY_RECEIPT_VERSION = 1;

/** The Low-Touch Upgrades report: the version a site starts at, the version it ends at, and what each area needs. */
export const UPGRADE_REPORT_VERSION = 1;

/** The Index and Sync Efficiency report: the index one build wrote, how Pagefind read it, the previous index, and the change between them. */
export const SEARCH_EFFICIENCY_VERSION = 1;

/** The External Consumer Compatibility Lab: the conformance report and compatibility matrix that test themes, producers, and consumers against several Mizzen versions. */
export const EXTERNAL_COMPATIBILITY_LAB_VERSION = 1;

/** The Official Performance Baseline: the versioned budget and recorded cold, warm, one-record, memory, search, and gateway baselines. */
export const PERFORMANCE_BASELINE_VERSION = 1;

/** The Operations and Maintenance Playbooks contract: the versioned front matter of a playbook page and the page shape it promises. */
export const MAINTENANCE_PLAYBOOKS_VERSION = 1;

/** The Support and Backport Policy: the versioned support matrix of supported releases, Node.js range, security backports, and support period. */
export const SUPPORT_POLICY_VERSION = 1;

/** The Stability Candidate in Real Operations contract: the version 1 check of a built site against its soak report. */
export const STABILITY_CANDIDATE_VERSION = 1;
