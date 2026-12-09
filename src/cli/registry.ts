/**
 * The shared registry the CLI's help, agent schema, and parser read from.
 *
 * This file is the single source of truth for the public command surface: the commands the help lists, the options it
 * documents, and the schemas `mizzen agent schema` prints. `mizzen --help` is rendered from these entries, so the
 * help text, the schema documents, and the parser cannot drift apart. Adding a command or an option is one edit here;
 * a change to an existing command's meaning, a diagnostic code, or a schema field bumps {@link CLI_CONTRACT_VERSION}.
 */
import { CLI_CONTRACT_VERSION, CLI_NAME, type CliCommandDefinition, type CliOptionDefinition } from "./contract.ts";

export { CLI_CONTRACT_VERSION, CLI_NAME } from "./contract.ts";

/** Every top-level command line, in the order the help lists them. A phrase may name a subcommand, such as `data extract`. */
export const CLI_COMMANDS: readonly CliCommandDefinition[] = [
  {
    phrase: "agent capabilities",
    command: "agent",
    args: [],
    summary: "Print versioned JSON capabilities: task, pack, edit, verify, replay, eval",
    help: "  agent capabilities        Print versioned JSON capabilities: task, pack, edit, verify, replay, eval",
  },
  {
    phrase: "agent schema",
    command: "agent",
    args: ["[name]"],
    summary: "Print a command's input schema, output schema, and exit codes",
    help: "  agent schema [name]       Print a command's input schema, output schema, and exit codes",
  },
  {
    phrase: "agent task register",
    command: "agent",
    args: ["[dir]"],
    summary: "Register a task from --file <path> or --stdin",
    help: "  agent task register [dir]  Register a task from --file <path> or --stdin",
  },
  {
    phrase: "agent task preview",
    command: "agent",
    args: ["[dir]"],
    summary: "Show proposed changes, required checks, and affected outputs; writes nothing",
    help: "  agent task preview [dir]  Show proposed changes, required checks, and affected outputs; writes nothing",
  },
  {
    phrase: "agent task run",
    command: "agent",
    args: ["<id>", "[dir]"],
    summary: "Compile a task; --dry-run previews, --events <file> writes JSON Lines",
    help: "  agent task run <id> [dir]  Compile a task; --dry-run previews, --events <file> writes JSON Lines",
  },
  {
    phrase: "agent task status",
    command: "agent",
    args: ["<id>", "[dir]"],
    summary: "Print a task, its last run, and its approvals",
    help: "  agent task status <id> [dir]  Print a task, its last run, and its approvals",
  },
  {
    phrase: "agent task resume",
    command: "agent",
    args: ["<id>", "[dir]"],
    summary: "Resume a waiting or blocked task; --approve <ids|all>",
    help: "  agent task resume <id> [dir]  Resume a waiting or blocked task; --approve <ids|all>",
  },
  {
    phrase: "agent task cancel",
    command: "agent",
    args: ["<id>", "[dir]"],
    summary: "Cancel a task; --reason <text>",
    help: "  agent task cancel <id> [dir]  Cancel a task; --reason <text>",
  },
  {
    phrase: "api check",
    command: "api",
    args: ["[dir]"],
    summary: "Fail when the data API breaks a consumer of --against <built folder|git ref>",
    help: "  api check [dir]           Fail when the data API breaks a consumer of --against <built folder|git ref>",
  },
  {
    phrase: "author",
    command: "author",
    args: ["<subcommand>", "[dir]"],
    summary: "Turn surface gaps into tasks, validate a draft, preview it, verify it, propose a PR, or write it",
    help: "  author <subcommand> [dir]  Turn surface gaps into tasks, validate a draft, preview it, verify it, propose a PR, or write it",
  },
  {
    phrase: "behavior",
    command: "behavior",
    args: ["[dir]"],
    summary: "Report behavior contracts, surface/test/evidence links, and drift (--json, --version, --status)",
    help: "  behavior [dir]            Report behavior contracts, surface/test/evidence links, and drift (--json, --version, --status)",
  },
  {
    phrase: "build",
    command: "build",
    args: ["[dir]"],
    summary: "Build the site into --out (default: dist)",
    help: "  build [dir]               Build the site into --out (default: dist)",
  },
  {
    phrase: "check",
    command: "check",
    args: ["[dir]"],
    summary: "Build to a temp folder and print diagnostics only",
    help: "  check [dir]               Build to a temp folder and print diagnostics only",
  },
  {
    phrase: "compare",
    command: "compare",
    args: ["<a>", "<b>"],
    summary: "Compare two build diagnostic reports",
    help: "  compare <a> <b>           Compare two build diagnostic reports",
  },
  {
    phrase: "conformance",
    command: "conformance",
    args: ["<manifest>"],
    summary: "Run the public change conformance cases a manifest names (--format markdown|json)",
    help: "  conformance <manifest>    Run the public change conformance cases a manifest names (--format markdown|json)",
  },
  {
    phrase: "data extract",
    command: "data",
    args: ["[dir]"],
    summary: "Lock local SQLite and NDJSON collection results (--check verifies only)",
    help: "  data extract [dir]        Lock local SQLite and NDJSON collection results (--check verifies only)",
  },
  {
    phrase: "data fetch",
    command: "data",
    args: ["[dir]"],
    summary: "Fetch and pin HTTPS collection sources (--check verifies only)",
    help: "  data fetch [dir]          Fetch and pin HTTPS collection sources (--check verifies only)",
  },
  {
    phrase: "data refresh",
    command: "data",
    args: ["[dir]"],
    summary: "Fetch selected sources, validate, and write a review report (--collections, --report)",
    help: "  data refresh [dir]        Fetch selected sources, validate, and write a review report (--collections, --report)",
  },
  {
    phrase: "data changes",
    command: "data",
    args: ["[name]", "[dir]"],
    summary: "List a collection's pending history events (--write appends, --check fails on any)",
    help: "  data changes [name] [dir]  List a collection's pending history events (--write appends, --check fails on any)",
  },
  {
    phrase: "data verify",
    command: "data",
    args: ["[dir]"],
    summary: "Compare the lock's record of each collection with its data; read-only",
    help: "  data verify [dir]         Compare the lock's record of each collection with its data; read-only",
  },
  {
    phrase: "data quality",
    command: "data",
    args: ["[dir]"],
    summary: "Report records that fail the config's quality rules (--json, --write, --as-of)",
    help: "  data quality [dir]        Report records that fail the config's quality rules (--json, --write, --as-of)",
  },
  {
    phrase: "data snapshot",
    command: "data",
    args: ["<name>", "[dir]"],
    summary: "Record the last commit and date of a file collection in the lock",
    help: "  data snapshot <name> [dir]  Record the last commit and date of a file collection in the lock",
  },
  {
    phrase: "data schema",
    command: "data",
    args: ["[dir]"],
    summary: "Report the fields each schema added or removed since its recorded baseline",
    help: "  data schema [dir]          Report the fields each schema added or removed since its recorded baseline",
  },
  {
    phrase: "data migrate",
    command: "data",
    args: ["[name]", "[dir]"],
    summary: "Preview the records a schema's renames would migrate; read-only",
    help: "  data migrate [name] [dir]  Preview the records a schema's renames would migrate; read-only",
  },
  {
    phrase: "data explain",
    command: "data",
    args: ["<collection>", "<id>", "[dir]"],
    summary: "Explain one field's lineage (--field <path>, --json, --public)",
    help: "  data explain <collection> <id> [dir]" + "\n" + "                            Explain one field's lineage (--field <path>, --json, --public)",
  },
  {
    phrase: "data transform",
    command: "data",
    args: ["[name]", "[dir]"],
    summary: "Preview the records a collection's transform rules produce (--limit, --json)",
    help: "  data transform [name] [dir]  Preview the records a collection's transform rules produce (--limit, --json)",
  },
  {
    phrase: "data transform-diff",
    command: "data",
    args: ["<baseline>", "<proposed>", "[dir]"],
    summary: "Compare two rule versions on one input (--collection, --format, --check)",
    help: "  data transform-diff <baseline> <proposed> [dir]" + "\n" + "                            Compare two rule versions on one input (--collection, --format, --check)",
  },
  {
    phrase: "dev",
    command: "dev",
    args: ["[dir]"],
    summary: "Serve the site, rebuild on change, and reload the browser",
    help: "  dev [dir]                 Serve the site, rebuild on change, and reload the browser",
  },
  {
    phrase: "diff",
    command: "diff",
    args: ["<a>", "<b>"],
    summary: "Compare two built folders, or --base <ref> a git ref with the current site",
    help: "  diff <a> <b>              Compare two built folders, or --base <ref> a git ref with the current site",
  },
  {
    phrase: "doctor",
    command: "doctor",
    args: ["[dir]"],
    summary: "Check the config, content, output paths, runtime, and toolchain",
    help: "  doctor [dir]              Check the config, content, output paths, runtime, and toolchain",
  },
  {
    phrase: "edit apply",
    command: "edit",
    args: ["<patch.json>", "[dir]"],
    summary: "Apply a span patch to its source file and record a proof",
    help: "  edit apply <patch.json> [dir]" + "\n" + "                            Apply a span patch to its source file and record a proof",
  },
  {
    phrase: "edit transaction",
    command: "edit",
    args: ["<file.json>", "[dir]"],
    summary: "Apply a versioned multi-file edit atomically (--dry-run, --rebase, --approve)",
    help: "  edit transaction <file.json> [dir]" + "\n" + "                            Apply a versioned multi-file edit atomically (--dry-run, --rebase, --approve)",
  },
  {
    phrase: "edit rollback",
    command: "edit",
    args: ["<receipt.json>", "[dir]"],
    summary: "Restore only the files a transaction receipt names",
    help: "  edit rollback <receipt.json> [dir]" + "\n" + "                            Restore only the files a transaction receipt names",
  },
  {
    phrase: "edit verify",
    command: "edit",
    args: ["<proof.json>"],
    summary: "Check an edit proof or a verification proof (--input <file> for public evidence)",
    help: "  edit verify <proof.json>  Check an edit proof or a verification proof (--input <file> for public evidence)",
  },
  {
    phrase: "eval",
    command: "eval",
    args: ["[suite]"],
    summary: "Run a deterministic evaluation suite and print its report (--format, --out, --baseline)",
    help: "  eval [suite]              Run a deterministic evaluation suite and print its report (--format, --out, --baseline)",
  },
  {
    phrase: "evidence ingest",
    command: "evidence",
    args: ["<envelope.json>", "[dir]"],
    summary: "Validate evidence and store it by SHA-256",
    help: "  evidence ingest <envelope.json> [dir] [--artifact <file>]" + "\n" + "                            Validate evidence and store it by SHA-256",
  },
  {
    phrase: "examples lock",
    command: "examples",
    args: ["[dir]"],
    summary: "Record .mizzen-env.json: runtime, packages, fixtures, limits",
    help: "  examples lock [dir]       Record .mizzen-env.json: runtime, packages, fixtures, limits",
  },
  {
    phrase: "examples record",
    command: "examples",
    args: ["[dir]"],
    summary: "Run and record fences (--date YYYY-MM-DD --commit <full SHA>)",
    help: "  examples record [dir]     Run and record fences (--date YYYY-MM-DD --commit <full SHA>)",
  },
  {
    phrase: "examples embeds lock",
    command: "examples",
    args: ["[dir]"],
    summary: "Lock interactive example runtimes, dependencies, and files",
    help: "  examples embeds lock [dir]  Lock interactive example runtimes, dependencies, and files",
  },
  {
    phrase: "examples embeds run",
    command: "examples",
    args: ["[dir]"],
    summary: "Run one locked interactive example (--name <name>)",
    help: "  examples embeds run [dir]   Run one locked interactive example (--name <name>)",
  },
  {
    phrase: "export",
    command: "export",
    args: ["[dir]"],
    summary: "Write a reproducible offline bundle to --out (--format, --audience, --locale, --as-of)",
    help: "  export [dir]              Write a reproducible offline bundle to --out (--format, --audience, --locale, --as-of)",
  },
  {
    phrase: "federation fetch",
    command: "federation",
    args: ["[dir]"],
    summary: "Fetch and pin every project's bundle in federation.lock.json (--check compares)",
    help: "  federation fetch [dir]    Fetch and pin every project's bundle in federation.lock.json (--check compares)",
  },
  {
    phrase: "federation status",
    command: "federation",
    args: ["[dir]"],
    summary: "Report the pinned bundles and every missing bundle (--json)",
    help: "  federation status [dir]   Report the pinned bundles and every missing bundle (--json)",
  },
  {
    phrase: "federation graph",
    command: "federation",
    args: ["[dir]"],
    summary: "Print the composed graph over every visible project (--json)",
    help: "  federation graph [dir]    Print the composed graph over every visible project (--json)",
  },
  {
    phrase: "federation query",
    command: "federation",
    args: ["[dir]"],
    summary: "Answer one cross-repository query (--from, --to, --project, --json)",
    help: "  federation query [dir]    Answer one cross-repository query (--from, --to, --project, --json)",
  },
  {
    phrase: "federation pack",
    command: "federation",
    args: ["[dir]"],
    summary: "Compile one context pack across projects (--goal, --budget, --from)",
    help: "  federation pack [dir]     Compile one context pack across projects (--goal, --budget, --from)",
  },
  {
    phrase: "federation chain",
    command: "federation",
    args: ["[dir]"],
    summary: "Trace a claim's evidence chain across projects (--claim, --project, --json)",
    help: "  federation chain [dir]    Trace a claim's evidence chain across projects (--claim, --project, --json)",
  },
  {
    phrase: "federation resolve",
    command: "federation",
    args: ["[dir]"],
    summary: "Resolve a stable reference to a pinned snapshot or a compatible channel (--reference)",
    help: "  federation resolve [dir]  Resolve a stable reference to a pinned snapshot or a compatible channel (--reference)",
  },
  {
    phrase: "propagate check",
    command: "propagate",
    args: ["[dir]"],
    summary: "Validate consumer dependencies and version policies (--manifest, --json)",
    help: "  propagate check [dir]     Validate consumer dependencies and version policies (--manifest, --json)",
  },
  {
    phrase: "propagate diff",
    command: "propagate",
    args: ["[dir]"],
    summary: "Diff two locked snapshots into semantic change events (--baseline, --current, --json)",
    help: "  propagate diff [dir]      Diff two locked snapshots into semantic change events (--baseline, --current, --json)",
  },
  {
    phrase: "propagate preview",
    command: "propagate",
    args: ["[dir]"],
    summary: "Show downstream snapshots, pages, and proposed tasks (--baseline, --current)",
    help: "  propagate preview [dir]   Show downstream snapshots, pages, and proposed tasks (--baseline, --current)",
  },
  {
    phrase: "propagate propose",
    command: "propagate",
    args: ["[dir]"],
    summary: "Print downstream task proposals with scope, evidence, and acceptance",
    help: "  propagate propose [dir]   Print downstream task proposals with scope, evidence, and acceptance",
  },
  {
    phrase: "propagate apply",
    command: "propagate",
    args: ["[dir]"],
    summary: "Record receipts under each consumer's approval policy (--approve, --dry-run)",
    help: "  propagate apply [dir]     Record receipts under each consumer's approval policy (--approve, --dry-run)",
  },
  {
    phrase: "propagate receipt",
    command: "propagate",
    args: ["<id>"],
    summary: "Read back a stored receipt by id",
    help: "  propagate receipt <id>    Read back a stored receipt by id",
  },
  {
    phrase: "propagate verify",
    command: "propagate",
    args: ["<id>"],
    summary: "Mark a receipt verified after its downstream task passes",
    help: "  propagate verify <id>     Mark a receipt verified after its downstream task passes",
  },
  {
    phrase: "graph",
    command: "graph",
    args: ["[dir]"],
    summary: "Query the knowledge graph: neighbors and the shortest path (--from, --to)",
    help: "  graph [dir]               Query the knowledge graph: neighbors and the shortest path (--from, --to)",
  },
  {
    phrase: "import",
    command: "import",
    args: ["<name>", "<dir>"],
    summary: "Preview a migration; --out <dir> writes it, --fail-on-manual gates on manual items, --proof-card writes the proof card, --corpus checks the pinned sites",
    help: "  import <name> <dir>         Preview a migration; --out <dir> writes it, --fail-on-manual gates, --proof-card writes the card, --corpus checks pinned sites",
  },
  {
    phrase: "import redirects",
    command: "import",
    args: ["<file>"],
    summary: "Preview or convert Netlify, Vercel, and Cloudflare Pages redirects (--from, --to, --base, --origin, --out)",
    help: "  import redirects <file>    Preview or convert Netlify, Vercel, and Cloudflare Pages redirects (--from, --to, --base, --origin, --out)",
  },
  {
    phrase: "import hosting",
    command: "import",
    args: ["<file>"],
    summary: "Preview or translate Netlify (netlify.toml) and Vercel (vercel.json) config into mizzen.yml (--from, --base, --out)",
    help: "  import hosting <file>      Preview or translate Netlify (netlify.toml) and Vercel (vercel.json) config into mizzen.yml (--from, --base, --out)",
  },
  {
    phrase: "import algolia",
    command: "import",
    args: ["<dir>"],
    summary: "Preview a search snapshot; --previous <file> records deletions",
    help: "  import algolia <dir>        Preview a search snapshot; --previous <file> records deletions",
  },
  {
    phrase: "init",
    command: "init",
    args: ["[dir]"],
    summary: "Start a site from a theme starter: --starter <name> copies it, --list names them",
    help: "  init [dir]                Start a site from a theme starter: --starter <name> copies it, --list names them",
  },
  {
    phrase: "knowledge",
    command: "knowledge",
    args: ["[dir]"],
    summary: "Report explicit unknowns, documentation gaps, and unsupported cases (--json, --baseline)",
    help: "  knowledge [dir]           Report explicit unknowns, documentation gaps, and unsupported cases (--json, --baseline)",
  },
  {
    phrase: "decisions",
    command: "decisions",
    args: ["[dir]"],
    summary: "Report versioned decisions and answer why a behavior or page exists (why <subject>, --json)",
    help: "  decisions [dir]           Report versioned decisions and answer why a behavior or page exists (why <subject>, --json)",
  },
  {
    phrase: "mcp",
    command: "mcp",
    args: ["[dir]"],
    summary: "Serve the site to an AI client over MCP on stdio (read-only; --allow-edits adds apply_edit)",
    help: "  mcp [dir]                 Serve the site to an AI client over MCP on stdio (read-only; --allow-edits adds apply_edit)",
  },
  {
    phrase: "network check",
    command: "network",
    args: ["<file>"],
    summary: "Check the shared network file: ids, paths, titles",
    help: "  network check <file>      Check the shared network file: ids, paths, titles",
  },
  {
    phrase: "network update",
    command: "network",
    args: ["[dir]"],
    summary: "Fetch the network and write network.lock.json (--check, --accept)",
    help: "  network update [dir]      Fetch the network and write network.lock.json (--check, --accept)",
  },
  {
    phrase: "network sitemap",
    command: "network",
    args: ["[dir]"],
    summary: "Write the organization's sitemap index (--url <origin>, --out <dir>)",
    help: "  network sitemap [dir]     Write the organization's sitemap index (--url <origin>, --out <dir>)",
  },
  {
    phrase: "pack",
    command: "pack",
    args: ["[dir]"],
    summary: "Print one context pack for a topic or an ad-hoc request, to stdout or --out",
    help: "  pack [dir]                Print one context pack for a topic or an ad-hoc request, to stdout or --out",
  },
  {
    phrase: "published-site attest",
    command: "published-site",
    args: ["<bundle>", "<provenance.json>"],
    summary: "Print a detached site and evidence attestation",
    help: "  published-site attest <bundle> <provenance.json> [--key <private.pem>]" + "\n" + "                            Print a detached site and evidence attestation",
  },
  {
    phrase: "published-site check",
    command: "published-site",
    args: [],
    summary: "Check a published site from --sitemap <url>: status, canonical URL, redirects",
    help: "  published-site check      Check a published site from --sitemap <url>: status, canonical URL, redirects",
  },
  {
    phrase: "published-site verify",
    command: "published-site",
    args: ["<bundle>", "<attestation.json>", "<trust-policy.json>"],
    summary: "Verify a local bundle offline and print a JSON report",
    help: "  published-site verify <bundle> <attestation.json> <trust-policy.json>" + "\n" + "                            Verify a local bundle offline and print a JSON report",
  },
  {
    phrase: "readiness",
    command: "readiness",
    args: ["[built]"],
    summary: "Score a built folder against the public readiness rubric (--report, --badge, --compare)",
    help: "  readiness [built]         Score a built folder against the public readiness rubric (--report, --badge, --compare)",
  },
  {
    phrase: "references check",
    command: "references",
    args: ["<file|->", "[dir]"],
    summary: "Resolve a JSON array of stored block references: resolved, removed, or unknown",
    help: "  references check <file|-> [dir]" + "\n" + "                            Resolve a JSON array of stored block references: resolved, removed, or unknown",
  },
  {
    phrase: "reproduce",
    command: "reproduce",
    args: ["<report>", "[dir]"],
    summary: "Preflight a recorded build, rebuild it, and compare the reports (--check: preflight only, --cache-proof: prove the cache)",
    help: "  reproduce <report> [dir]  Preflight a recorded build, rebuild it, and compare the reports (--check: preflight only, --cache-proof: prove the cache)",
  },
  {
    phrase: "stale",
    command: "stale",
    args: ["[dir]"],
    summary: "List pages whose covered files changed since review (--json, --fail, --changed <files…>, --git-diff <base>)",
    help: "  stale [dir]               List pages whose covered files changed since review (--json, --fail, --changed <files…>, --git-diff <base>)",
  },
  {
    phrase: "stale mark",
    command: "stale",
    args: ["<page…>"],
    summary: "Record a page's covered files as reviewed (--all for every page)",
    help: "  stale mark <page…>        Record a page's covered files as reviewed (--all for every page)",
  },
  {
    phrase: "trace show",
    command: "trace",
    args: ["<trace.json>"],
    summary: "Print a recorded agent trace: task, snapshot, stages, and evidence",
    help: "  trace show <trace.json>   Print a recorded agent trace: task, snapshot, stages, and evidence",
  },
  {
    phrase: "trace search",
    command: "trace",
    args: ["<trace.json>"],
    summary: "Filter events by --stage, --file, --task, or --status",
    help: "  trace search <trace.json>  Filter events by --stage, --file, --task, or --status",
  },
  {
    phrase: "trace replay",
    command: "trace",
    args: ["<trace.json>"],
    summary: "Check the recorded order, input hashes, and results; writes nothing",
    help: "  trace replay <trace.json>  Check the recorded order, input hashes, and results; writes nothing",
  },
  {
    phrase: "trace export",
    command: "trace",
    args: ["<trace.json>"],
    summary: "Write or print only the authorized fields (--out <dir>)",
    help: "  trace export <trace.json>  Write or print only the authorized fields (--out <dir>)",
  },
  {
    phrase: "trace handoff",
    command: "trace",
    args: ["<trace.json>"],
    summary: "Print the state, changes, decisions, and remaining work",
    help: "  trace handoff <trace.json>  Print the state, changes, decisions, and remaining work",
  },
  {
    phrase: "trace audit",
    command: "trace",
    args: ["<audit.json>"],
    summary: "Query, verify, export, retain, or alert on an audit ledger",
    help: "  trace audit <audit.json>  Query, verify, export, retain, or alert on an audit ledger",
  },
  {
    phrase: "urls check",
    command: "urls",
    args: ["[dir]"],
    summary: "Compare record page URLs with urls.lock.json",
    help: "  urls check [dir]          Compare record page URLs with urls.lock.json",
  },
  {
    phrase: "verify",
    command: "verify",
    args: ["[dir]"],
    summary: "Check a built folder against its manifest, or check a production validation report (--validation)",
    help: "  verify [dir]              Check a built folder against its manifest, or a validation report (--validation)",
  },
  {
    phrase: "versions snapshot",
    command: "versions",
    args: ["<vN>", "[dir]"],
    summary: "Copy the current pages and navigation into a new version folder",
    help: "  versions snapshot <vN> [dir]" + "\n" + "                            Copy the current pages and navigation into a new version folder",
  },
  {
    phrase: "surface",
    command: "surface",
    args: ["[dir]"],
    summary: "Report public-surface documentation coverage and gaps (--json, --baseline, --min)",
    help: "  surface [dir]             Report public-surface documentation coverage and gaps (--json, --baseline, --min)",
  },
  {
    phrase: "watch",
    command: "watch",
    args: ["[dir]"],
    summary: "Rebuild the site whenever a source or theme file changes",
    help: "  watch [dir]               Rebuild the site whenever a source or theme file changes",
  },
  {
    phrase: "workflow",
    command: "workflow",
    args: ["<subcommand>"],
    summary: "List, verify, or run a versioned workflow pack (--dir, --lock, --json)",
    help: "  workflow <subcommand>     List, verify, or run a versioned workflow pack (--dir, --lock, --json)",
  },
  {
    phrase: "inputs export",
    command: "inputs",
    args: ["[dir]"],
    summary: "Write selected collection sources to one transferable package (--collections, --out)",
    help: "  inputs export [dir]       Write selected collection sources to one transferable package (--collections, --out)",
  },
  {
    phrase: "inputs inspect",
    command: "inputs",
    args: ["<file>"],
    summary: "Print a package's format, inputs, sizes, and hashes (--json); changes nothing",
    help: "  inputs inspect <file>     Print a package's format, inputs, sizes, and hashes (--json); changes nothing",
  },
  {
    phrase: "inputs verify",
    command: "inputs",
    args: ["<file>"],
    summary: "Check every content hash and that no undeclared bytes follow; changes nothing",
    help: "  inputs verify <file>      Check every content hash and that no undeclared bytes follow; changes nothing",
  },
  {
    phrase: "inputs import",
    command: "inputs",
    args: ["<file>", "[dir]"],
    summary: "Install a package's inputs and lock entries (--accept on a conflict)",
    help: "  inputs import <file> [dir]" + "\n" + "                            Install a package's inputs and lock entries (--accept on a conflict)",
  },
  {
    phrase: "tool check",
    command: "tool",
    args: ["<module>"],
    summary: "Build a tool module, import it in Node with no DOM, run it per input, and validate each result (--input, --data, --root, --network, --timeout, --format)",
    help: "  tool check <module>       Build a tool module, import it in Node with no DOM, run it per input, and validate each result (--input, --data, --root, --network, --timeout, --format)",
  },
];

/** Every documented option line, in the order the help lists them. A flag may appear more than once with different meanings, so entries are not unique by name. */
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
    flags: "--format",
    help: "  --format <format>    text, json, or sarif (check and doctor; default: text); html, pdf, or both for export; text, json, or markdown for diff; text or json for compare, reproduce, readiness, data schema, data transform-diff, edit apply, edit verify, urls check, and published-site check; markdown or json for pack and conformance",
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
    flags: "--check",
    help: "  --check              For data fetch: compare with mizzen.lock.json without writing; for data transform-diff: exit 1 on a change, 2 on a failure; for reproduce: preflight only",
  },
  {
    flags: "--cache-proof",
    help: "  --cache-proof        For reproduce: build the site and prove its cache output under every hazard; writes .mizzen/cache-proof.json",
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
    help: "  --report             For build: print why each page was rebuilt after a warm build",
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

/**
 * Renders `mizzen --help` from the registry. The bytes are a contract: `test/cli-registry.test.ts` pins this output
 * against `test/fixtures/cli-foundation/help.txt`, so a help change is a visible, reviewed diff.
 */
export function renderUsage(): string {
  const commands = CLI_COMMANDS.map((entry) => entry.help).join("\n");
  const options = CLI_OPTIONS.map((entry) => entry.help).join("\n");
  return `Usage: ${CLI_NAME} <command> [dir] [options]

Commands:
${commands}

Options:
${options}

Exit codes: 0 ok, 1 errors, 2 usage.`;
}

/** Every top-level command word, in help order and without duplicates. */
export function cliCommandNames(): readonly string[] {
  const seen = new Set<string>();
  for (const entry of CLI_COMMANDS) seen.add(entry.command);
  return [...seen];
}

/** Every `--flag` the help documents, in order and without duplicates. */
export function cliOptionFlags(): readonly string[] {
  const seen = new Set<string>();
  for (const match of renderUsage().matchAll(/(--[A-Za-z][\w-]*)/g)) seen.add(match[1]!);
  return [...seen];
}

/**
 * The versioned schema of the whole CLI surface, generated from the same registry that renders the help and gates the
 * parser. `mizzen agent schema cli` prints this document: a client reads the commands, their arguments, and the
 * options without parsing help text, and the document cannot name a command the binary does not dispatch.
 */
export function cliSchemaDocument(packageVersion: string): Record<string, unknown> {
  return {
    version: CLI_CONTRACT_VERSION,
    package: packageVersion,
    commands: CLI_COMMANDS.map((entry) => ({
      phrase: entry.phrase,
      command: entry.command,
      args: entry.args,
      summary: entry.summary,
    })),
    options: CLI_OPTIONS.map((entry) => entry.flags),
  };
}
