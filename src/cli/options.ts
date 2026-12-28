/**
 * Every documented option line, in the order the help lists them. A flag may appear more than once with different
 * meanings, so entries are not unique by name. Split out of `registry.ts` so the command table and the option table can
 * grow independently without either file crossing its line budget.
 */
import type { CliOptionDefinition } from "./contract.ts";

export const CLI_OPTIONS: readonly CliOptionDefinition[] = [
  {
    flags: "--out",
    help: "  --out <path>         Output folder: build (default: dist), doctor (default: temporary), dev (default: .mizzen/dev), watch (default: .mizzen/watch), export (default: _export), import (the generated project), author preview (a folder; other author commands write a file here); pack writes a file here instead of stdout; inputs export writes the package here; verify --validation writes the observed report here",
  },
  {
    flags: "--theme",
    help: "  --theme <dir>        Theme root folder (layouts/, chrome/, components/); author preview, verify, propose, and write build with it",
  },
  {
    flags: "--diagnose",
    help: "  --diagnose           For build: write .mizzen/build-report.json, .mizzen/invalidation-plan.json, .mizzen/build-stages.json, and .mizzen/contents.json after the build",
  },
  {
    flags: "--profile-corpus",
    help: "  --profile-corpus <file>  For build with --diagnose: write .mizzen/build-profile.json and compare it with a committed profile corpus, failing on any stage or output over its ceiling",
  },
  {
    flags: "--format",
    help: "  --format <format>    text, json, or sarif (check and doctor; default: text); html, pdf, or both for export; text, json, or markdown for diff; text or json for compare, reproduce, readiness, data schema, data transform-diff, edit apply, edit verify, urls check, and published-site check; markdown or json for pack, conformance, and compat",
  },
  {
    flags: "--chain",
    help: "  --chain <file>       For trace replay: verify a change-to-publish receipt chain against the trace",
  },
  {
    flags: "--sitemap",
    help: "  --sitemap <url>      Sitemap or sitemap index URL for published-site check",
  },
  {
    flags: "--domain",
    help: "  --domain <host>      The one host published-site check may request (default: the sitemap's host)",
  },
  {
    flags: "--redirects",
    help: "  --redirects <file>   Redirect map for published-site check: a JSON object from a source address to its final address",
  },
  {
    flags: "--hash",
    help: "  --hash <hex>         Expected build hash for verify (default: the manifest's)",
  },
  { flags: "--runtime", help: "  --runtime <file>      For verify: write the Node/OS matrix here, or compare against the one already there" },
  { flags: "--validation", help: "  --validation <file>   For verify: evaluate the pinned sites and workflows this report records, and compare" },
  { flags: "--soak", help: "  --soak <file>         For verify: check the built folder against a version 1 soak report and its continuous builds" },
  { flags: "--site", help: "  --site <dir>         Site root for edit verify (default: .)" },
  {
    flags: "--input",
    help: "  --input <file>       Public evidence for a verification proof: files, before, checks, output, human review, and package binding",
  },
  {
    flags: "--doctor",
    help: "  --doctor             Rerun the doctor for edit verify",
  },
  {
    flags: "--port",
    help: "  --port <number>      Port for dev (default: 3000; 0 picks a free one)",
  },
  {
    flags: "--host",
    help: "  --host <host>        Host for dev (default: 127.0.0.1)",
  },
  {
    flags: "--as-of",
    help: "  --as-of <date|today> The date the build pretends it is, YYYY-MM-DD (build, check, watch, data quality); today reads the system date once. Wins over the config's asOf",
  },
  {
    flags: "--workers",
    help: "  --workers <n|auto>   Render pages in n worker threads; auto is the CPU count minus one (default: 1)",
  },
  {
    flags: "--no-cache",
    help: "  --no-cache           For build: skip all `.mizzen/cache` reads and writes, with the same output and diagnostics (same as MIZZEN_CACHE=0); the flag wins over the environment",
  },
  {
    flags: "--cache-kinds",
    help: "  --cache-kinds <kinds> For build: comma-separated cache kinds to keep: build, render, pages, search, social, deps, examples, or all (default: all); overrides MIZZEN_CACHE_KINDS",
  },
  {
    flags: "--cache-max-bytes",
    help: "  --cache-max-bytes <n> For build: prune the cache folder to at most n bytes after the build without removing live entries or blobs; overrides MIZZEN_CACHE_MAX_BYTES",
  },
  {
    flags: "--check",
    help: "  --check              For data fetch: compare with mizzen.lock.json without writing; for data transform-diff: exit 1 on a change, 2 on a failure; for reproduce: preflight only",
  },
  {
    flags: "--cache-proof",
    help: "  --cache-proof        For reproduce: build the site and prove its cache output under every hazard; writes .mizzen/cache-proof.json",
  },
  {
    flags: "--recover",
    help: "  --recover            For reproduce: recover abandoned state only, with no report and no build; writes .mizzen/recovery.json",
  },
  {
    flags: "--rollback",
    help: "  --rollback <receipt> For reproduce: undo one recovery pass from its rollback receipt, preserving paths that changed since",
  },
  {
    flags: "--certify",
    help: "  --certify            For reproduce: certify two or more recorded build reports from different operating systems, Node versions, locales, and time zones instead of rebuilding",
  },
  {
    flags: "--cycles",
    help: "  --cycles <n>         For soak: how many times each scenario repeats its operation (default: 3)",
  },
  {
    flags: "--concurrency",
    help: "  --concurrency <n>    For soak: how many gateway calls run at once (default: 8)",
  },
  {
    flags: "--allow-dirty",
    help: "  --allow-dirty        For data snapshot: record the last commit although the file has uncommitted changes",
  },
  {
    flags: "--json",
    help: "  --json               For data quality: print the findings and scopes as JSON; for data refresh: print the report; for data explain: print the versioned lineage report; for inputs inspect: print the report as JSON; for author: print the task list, validation, preview, verification, proposal, or write result",
  },
  {
    flags: "--field",
    help: "  --field <path>       For data explain: the field to trace, such as title or author.name",
  },
  {
    flags: "--public",
    help: "  --public             For data explain: print only permitted metadata, with no values or internal paths",
  },
  {
    flags: "--limit",
    help: "  --limit <n>          For data transform: records to show per collection (default: 5)",
  },
  {
    flags: "--write",
    help: "  --write              For data quality: record the current data as data-quality.json",
  },
  {
    flags: "--update-urls",
    help: "  --update-urls        For build: accept changed record URLs and write urls.lock.json",
  },
  {
    flags: "--report",
    help: "  --report             For build: print the bottleneck, why each page was rebuilt, and the next fix",
  },
  {
    flags: "--report",
    help: "  --report <file>      For data refresh: write the structured report here; for readiness: write the versioned JSON report",
  },
  {
    flags: "--update-blocks",
    help: "  --update-blocks      For build: give pages stable block ids and write blocks.lock.json",
  },
  {
    flags: "--request",
    help: "  --request <file|->   Versioned JSON context request for pack; - reads stdin",
  },
  {
    flags: "--task",
    help: "  --task <file>        JSON task contract for pack; compiles task-aware context against the site",
  },
  {
    flags: "--topic",
    help: "  --topic <name>       Topic for pack (default: the site's only topic); not with --request or --task",
  },
  {
    flags: "--budget",
    help: "  --budget <tokens>    Token budget for pack, overriding the topic's; for author tasks or export: the task or pack budget",
  },
  {
    flags: "--against",
    help: "  --against <x>        For api check: a built folder or a git ref holding the API consumers rely on",
  },
  {
    flags: "--base",
    help: "  --base <path>        For build: write the site under this base path (such as /preview/pr-1); for diff: build this git ref and compare it with the current site (one dir)",
  },
  {
    flags: "--commit",
    help: "  --commit <sha>       For build: record this commit in a preview's manifest (default: GITHUB_SHA)",
  },
  {
    flags: "--preview-canonical",
    help: "  --preview-canonical <url>" + "\n" + "                       For build: mark every page noindex and point its canonical at this URL plus the page's URL",
  },
  {
    flags: "--baseline",
    help: "  --baseline <dir>     For build: the latest public build to compare this preview with, written to .mizzen/preview-diff.json; needs --preview-canonical",
  },
  {
    flags: "--audience",
    help: "  --audience <name>    For build and export: publish a variant for this audience; repeat for a reader who must hold several audiences. Without it, only public content is written",
  },
  {
    flags: "--locale",
    help: "  --locale <tag>       For export: write only pages in this language (default: the site language)",
  },
  {
    flags: "--max-pages",
    help: "  --max-pages <n>      For export: refuse a selection larger than n pages instead of writing part of it",
  },
  {
    flags: "--max-asset-bytes",
    help: "  --max-asset-bytes <n>  For export: refuse any single asset or font larger than n bytes",
  },
  {
    flags: "--fail-on",
    help: "  --fail-on <kinds>    For diff: exit 1 on removed-pages, broken-urls, or render-only (comma-separated)",
  },
  {
    flags: "--change-type",
    help: "  --change-type <type> For diff: list only one change type, such as heading, table, link, or record",
  },
  {
    flags: "--fail-on-manual",
    help: "  --fail-on-manual     For import: exit 1 while a manual item has no recorded decision",
  },
  {
    flags: "--allow",
    help: "  --allow <ids>        For import: comma-separated manual-item ids recorded as reviewed, with --fail-on-manual",
  },
  {
    flags: "--previous",
    help: "  --previous <file>   For import algolia: compare a complete export with a previous search-migration.json",
  },
  {
    flags: "--proof-card",
    help: "  --proof-card <file>  For import: also write the public migration proof card to this file",
  },
  {
    flags: "--assurance",
    help: "  --assurance <file>   For diff and import: write the lossless-upgrade record (URLs, content, order, rollback) and fail when it is not lossless",
  },
  {
    flags: "--corpus",
    help: "  --corpus <manifest>  For import: evaluate the pinned public sites and compare with the recorded baseline",
  },
  {
    flags: "--efficiency",
    help: "  --efficiency         For import: print the versioned report of the parses, front-matter splits, source reads, and temporary files one import spent",
  },
  {
    flags: "--max-entries",
    help: "  --max-entries <n>    For diff --format markdown: table rows before \"N more\" (default: 50)",
  },
  {
    flags: "--link-base",
    help: "  --link-base <url>    For diff --format markdown: link page URLs under this base",
  },
  {
    flags: "--allow-edits",
    help: "  --allow-edits        For mcp: also offer apply_edit, which writes a patch to source with a proof",
  },
  {
    flags: "--print-config",
    help: "  --print-config <c>   For mcp: print the configuration for claude-code, claude-desktop, cursor, or vscode, and exit",
  },
  {
    flags: "--bind",
    help: "  --bind <host>        For mcp: serve over HTTP on this address instead of stdio; a non-loopback host also needs --credentials",
  },
  {
    flags: "--port",
    help: "  --port <n>           For mcp: the HTTP port for --bind (default: 7331)",
  },
  {
    flags: "--credentials",
    help: "  --credentials <file> For mcp: \"credential agent client\" lines that authenticate callers of a remote HTTP bind",
  },
  {
    flags: "--benchmark",
    help: "  --benchmark          For mcp: measure startup, a snapshot rebuild, a long session, and concurrent calls; print the versioned JSON report and exit",
  },
  {
    flags: "--runs",
    help: "  --runs <n>           For mcp --benchmark: how many times the startup and snapshot cases run (default: 3)",
  },
  {
    flags: "--starter",
    help: "  --starter <name>     For init: the theme starter to copy into the folder (default folder: .)",
  },
  {
    flags: "--collections",
    help: "  --collections <a,b>  For inputs export: collections to carry; their references targets are added. For data refresh: collections to fetch (default: every collection)",
  },
  {
    flags: "--collection",
    help: "  --collection <name>  For data transform-diff: the collection to compare when both configs declare several",
  },
  {
    flags: "--accept",
    help: "  --accept <ids|all>   For inputs import: inputs whose differing destination files or lock entries may be replaced",
  },
  {
    flags: "--list",
    help: "  --list               For init: print the theme's starters with their titles and descriptions",
  },
  {
    flags: "--min",
    help: "  --min <section>=<n>  For readiness: minimum score for one rubric section (repeatable)",
  },
  {
    flags: "--min-overall",
    help: "  --min-overall <n>    For readiness: minimum overall score",
  },
  {
    flags: "--fail-on-unknown",
    help: "  --fail-on-unknown    For readiness: fail when a rule has no evidence",
  },
  {
    flags: "--evals",
    help: "  --evals <file>       For readiness: an evaluation report whose suite, version, and build snapshot must match",
  },
  {
    flags: "--badge",
    help: "  --badge <file>       For readiness: write a deterministic SVG badge (.md writes Markdown)",
  },
  {
    flags: "--evidence",
    help: "  --evidence <url>     For readiness: public CI evidence link kept in the report and badge",
  },
  {
    flags: "--compare",
    help: "  --compare <file>     For readiness: compare this build with an earlier verified report",
  },
  {
    flags: "--lang",
    help: "  --lang <a,b>         For init: keep only these of the starter's optional languages",
  },
  {
    flags: "--dry-run",
    help: "  --dry-run            For edit apply: print the diff without writing; for versions snapshot: print the files without writing",
  },
  {
    flags: "--allow-unchecked",
    help: "  --allow-unchecked    Apply an edit apply patch that carries neither \"expected\" nor \"beforeHash\"",
  },
  {
    flags: "--proof",
    help: "  --proof <path>       Proof record for edit apply (default: <patch>.proof.json)",
  },
  {
    flags: "--baseline",
    help: "  --baseline <file>    For surface or behavior: compare against an earlier report written by this command",
  },
  {
    flags: "--min",
    help: "  --min <percent>      For surface: exit 1 when the documented percentage is below this, 0 to 100",
  },
  {
    flags: "--min-verified",
    help: "  --min-verified <pct> For behavior: exit 1 when the verified percentage is below this, 0 to 100",
  },
  {
    flags: "--manifest",
    help: "  --manifest <file>    For federation fetch: read this manifest instead of the config's federation.manifest",
  },
  {
    flags: "--goal",
    help: "  --goal <text>        For federation pack: the topic the pack is about",
  },
  {
    flags: "--budget",
    help: "  --budget <tokens>    For federation pack: the one shared budget",
  },
  {
    flags: "--per-project",
    help: "  --per-project <n>    For federation pack: the most fragments one project may contribute",
  },
  {
    flags: "--claim",
    help: "  --claim <id>         For federation chain: the claim to start from",
  },
  {
    flags: "--reference",
    help: "  --reference <file>   For federation resolve: a JSON file holding one stable reference",
  },
  {
    flags: "--version",
    help: "  --version <version>  For surface or behavior: the product version to inventory or query; for author: the version the gap is inventoried at",
  },
  {
    flags: "--status",
    help: "  --status <status>    For behavior: only supported, experimental, deprecated, or removed",
  },
  {
    flags: "--os",
    help: "  --os <name>          For behavior: only behaviors that cover this operating system",
  },
  {
    flags: "--language",
    help: "  --language <name>    For behavior: only behaviors that cover this language",
  },
  {
    flags: "--runtime",
    help: "  --runtime <name>     For behavior: only behaviors that cover this runtime",
  },
  {
    flags: "--policy",
    help: "  --policy <file>      For author preview or write: the repository access policy the write must satisfy",
  },
  {
    flags: "--approval",
    help: "  --approval <file>    For author preview or write: an approval made under that policy and snapshot",
  },
  {
    flags: "--approve",
    help: "  --approve            For author preview or write: approve the write on the command line",
  },
  {
    flags: "--item",
    help: "  --item <id>          For author tasks: only this public surface item, such as symbol:parseWidget" + "\n" + "  -h, --help           Show this help",
  },
];
