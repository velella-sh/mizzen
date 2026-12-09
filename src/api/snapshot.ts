/**
 * The API Stability and Deprecation runtime (#2160, #2177): it reads the exports one release publishes into a versioned
 * `ApiSnapshot`, and it answers whether a candidate release breaks a promise the baseline never announced by joining
 * that snapshot with the baseline `stability-contract` snapshot.
 *
 * The snapshot names every public export by surface — a CLI command phrase, a checked-in schema document, or an SDK
 * export with its normalized signature — so the identity is `surface:id`, the same key the stability contract compares
 * entries by. An SDK export's id is `<subpackage>:<name>`, so `./producer:readKnowledgeSnapshot` is never confused with
 * the consumer's export of the same name. The reader is deterministic and offline: it sorts every list, reads no clock
 * and no unordered map, and points each refusal at the JSON Pointer that justifies it.
 *
 * A breaking change — a removal, or a value export whose signature no longer matches — passes only when the baseline
 * stability snapshot deprecated that entry, named its replacement, and the candidate release reached the declared
 * removal version. That is the transition path every breaking change must have; a change without one is refused.
 *
 * Scope: the snapshot covers what a consumer can import and call — value exports, the checked-in schemas, and the CLI
 * commands — and does not repeat type-only exports. A change to a contract type's shape is a build-time change, and
 * `scripts/release-compat.ts` already compares the type names and schema digests of two releases.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type {
  ApiChange,
  ApiEntry,
  ApiEntryKind,
  ApiReport,
  ApiSnapshot,
  ApiSnapshotParseResult,
  ApiSnapshotProblem,
  ApiSurface,
} from "../contracts/api-snapshot.ts";
import type { StabilitySnapshot } from "../contracts/stability.ts";
import { API_SNAPSHOT_VERSION } from "../contracts/version.ts";
import { exportedSymbols, type ExportedSymbol, type SymbolKind } from "../drift/symbols.ts";

/** The surfaces version 1 knows, in the order a snapshot lists them. */
export const API_SNAPSHOT_ORDER: readonly ApiSurface[] = ["cli", "schema", "sdk"];

/** The kinds version 1 knows. */
const KINDS: ReadonlySet<ApiEntryKind> = new Set([
  "function",
  "class",
  "interface",
  "type",
  "enum",
  "variable",
  "namespace",
  "command",
  "schema",
]);

/** The value kinds the snapshot records; a type-only export is not part of the callable surface. */
const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set(["function", "class", "enum", "const", "let", "var", "namespace"]);

/** A release version, compared as three numbers. */
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

/** A re-export block: `export { a, b as c } from "./x.ts"`, with an optional leading `type`. */
const REEXPORT = /export\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g;

/** One command line the snapshot records: its stable phrase and the arguments the registry documents. */
export interface ApiCommand {
  readonly phrase: string;
  readonly args: readonly string[];
}

/** What {@link snapshotPackage} reads beyond the folder. */
export interface ApiSnapshotOptions {
  /**
   * The command lines the caller records as the `cli` surface. The engine's own calls `cliCommandPhrases()` on the
   * registry; an external consumer reads them from the package it snapshots. The runtime takes them as data, so this
   * module never imports the command layer.
   */
  readonly commands?: readonly ApiCommand[];
}

/** A problem at one JSON Pointer. */
function problem(path: string, code: string, message: string): ApiSnapshotProblem {
  return { path, code, message };
}

/** True for a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Compares strings by code point so every platform sorts alike. */
function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The identity the snapshot and the stability contract compare entries by. */
function keyOf(entry: ApiEntry): string {
  return `${entry.surface}:${entry.id}`;
}

/** The surface rank, so a list sorts in {@link API_SNAPSHOT_ORDER} order. */
function rankOf(surface: ApiSurface): number {
  return API_SNAPSHOT_ORDER.indexOf(surface);
}

/** One scanner kind as the snapshot's kind, or `undefined` for a construct the snapshot does not name. */
function kindOf(kind: SymbolKind): ApiEntryKind | undefined {
  if (kind === "const" || kind === "let" || kind === "var") return "variable";
  const named: readonly SymbolKind[] = ["function", "class", "interface", "type", "enum", "namespace"];
  return named.includes(kind) ? (kind as ApiEntryKind) : undefined;
}

/**
 * Scans one declaration file, resolving each `export { … } from "./other.ts"` through the declaration file it names so
 * a barrel re-export keeps the signature of the module that declares it. A visited set makes a cyclic or diamond
 * re-export safe. A file that does not exist is skipped, so a `types` target outside the package is never read.
 */
function scanDeclarations(file: string, visited: Set<string>): Map<string, ExportedSymbol> {
  const found = new Map<string, ExportedSymbol>();
  if (visited.has(file) || !existsSync(file)) return found;
  visited.add(file);

  const text = readFileSync(file, "utf8");
  const scanned = exportedSymbols(text, { file: basename(file) }).symbols;
  for (const symbol of scanned) found.set(symbol.name, symbol);

  for (const match of text.matchAll(REEXPORT)) {
    const specifier = (match[3] as string).replace(/\.ts$/, ".d.ts");
    const target = resolve(dirname(file), specifier);
    if (!existsSync(target)) continue;
    const from = scanDeclarations(target, visited);
    for (const part of (match[2] as string).split(",")) {
      const words = part.trim().split(/\s+/).filter((word) => word !== "");
      if (words.length === 0) continue;
      const local = words[0] as string;
      const exported = words[1] === "as" && words[2] !== undefined ? (words[2] as string) : local;
      const source = from.get(local);
      if (source === undefined) continue;
      // A re-export the scanner could not resolve carries no signature; the resolved declaration it names does, so a
      // resolved signature wins over an unresolved entry of the same name.
      const existing = found.get(exported);
      if (existing === undefined || (!existing.signatures && source.signatures)) found.set(exported, { ...source, name: exported });
    }
  }
  return found;
}

/** Every SDK export one subpath publishes, prefixed by the subpath so two subpaths never collide. */
function sdkEntries(root: string, exports: Record<string, unknown>): ApiEntry[] {
  const entries: ApiEntry[] = [];
  for (const [subpath, target] of Object.entries(exports).sort(([a], [b]) => byCode(a, b))) {
    if (subpath === "./package.json" || !isRecord(target) || typeof target["types"] !== "string") continue;
    const types = join(root, (target["types"] as string).replace(/^\.\//, ""));
    const prefix = subpath === "." ? "" : `${subpath.slice(2)}:`;
    for (const symbol of scanDeclarations(types, new Set<string>()).values()) {
      if (!VALUE_KINDS.has(symbol.kind)) continue;
      const kind = kindOf(symbol.kind);
      if (kind === undefined) continue;
      entries.push({
        surface: "sdk",
        id: `${prefix}${symbol.name}`,
        kind,
        ...(symbol.signatures === undefined || symbol.signatures.length === 0
          ? {}
          : { signature: symbol.signatures.map((signature) => signature.text).join(" | ") }),
      });
    }
  }
  return entries;
}

/** Every checked-in schema under `schema/`, identified by its file name. */
function schemaEntries(root: string): ApiEntry[] {
  const dir = join(root, "schema");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => ({ surface: "schema" as const, id: basename(name, ".json"), kind: "schema" as const }));
}

/** Every command line, identified by its phrase and recorded by the arguments it documents. */
function commandEntries(commands: readonly ApiCommand[]): ApiEntry[] {
  return commands.map((command) => ({
    surface: "cli" as const,
    id: command.phrase,
    kind: "command" as const,
    ...(command.args.length === 0 ? {} : { signature: command.args.join(" ") }),
  }));
}

/** Every entry, sorted by surface then id, with one entry per identity and a value export winning over a type. */
function ordered(entries: readonly ApiEntry[]): ApiEntry[] {
  const byKey = new Map<string, ApiEntry>();
  for (const entry of entries) byKey.set(keyOf(entry), entry);
  return [...byKey.values()].sort((a, b) => rankOf(a.surface) - rankOf(b.surface) || byCode(a.id, b.id));
}

/**
 * Reads the exports a package publishes from its `package.json` `exports` map, its checked-in `schema/` documents, and
 * the command lines the caller passes. The result is sorted, so two reads of the same package are byte-identical.
 */
export function snapshotPackage(root: string, options: ApiSnapshotOptions = {}): ApiSnapshot {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    version?: string;
    exports?: Record<string, unknown>;
  };
  const entries: ApiEntry[] = [
    ...commandEntries(options.commands ?? []),
    ...schemaEntries(root),
    ...sdkEntries(root, manifest.exports ?? {}),
  ];
  return { version: API_SNAPSHOT_VERSION, package: manifest.version ?? "0.0.0", entries: ordered(entries) };
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const SNAPSHOT_KEYS = ["version", "package", "entries"] as const;
const ENTRY_KEYS = ["surface", "id", "kind", "signature"] as const;

/** True for a release version. */
function isVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION.test(value);
}

/** The problems one entry at `/entries/<i>` has. */
function entryProblems(value: unknown, path: string): ApiSnapshotProblem[] {
  if (!isRecord(value)) return [problem(path, "api.type", "Write every entry as { surface, id, kind }.")];
  const problems: ApiSnapshotProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(ENTRY_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${key}`, "api.unknown-key", `Remove ${key}; version 1 does not name that entry field.`));
    }
  }
  if (typeof value["surface"] !== "string" || !API_SNAPSHOT_ORDER.includes(value["surface"] as ApiSurface)) {
    problems.push(problem(`${path}/surface`, "api.surface", "Write surface as cli, schema, or sdk."));
  }
  if (typeof value["id"] !== "string" || value["id"] === "") {
    problems.push(problem(`${path}/id`, "api.id", "Write id as a non-empty string."));
  }
  if (typeof value["kind"] !== "string" || !KINDS.has(value["kind"] as ApiEntryKind)) {
    problems.push(problem(`${path}/kind`, "api.kind", `Write kind as one of ${[...KINDS].join(", ")}.`));
  }
  if (value["signature"] !== undefined && (typeof value["signature"] !== "string" || value["signature"] === "")) {
    problems.push(problem(`${path}/signature`, "api.signature", "Write signature as a non-empty string, or leave it out."));
  }
  return problems;
}

/** Every problem, in path then code order, so a reversed document gives the same list. */
function orderedProblems(problems: readonly ApiSnapshotProblem[]): ApiSnapshotProblem[] {
  return [...problems].sort((a, b) => byCode(a.path, b.path) || byCode(a.code, b.code) || byCode(a.message, b.message));
}

/**
 * Reads a serialized snapshot and rejects anything version 1 does not name: a wrong version, a malformed package, an
 * unknown key, an unknown surface or kind, an empty id, and a duplicate identity. An invalid document returns problems
 * and no snapshot, never a partially valid one.
 */
export function parseApiSnapshot(value: unknown): ApiSnapshotParseResult {
  if (!isRecord(value)) return { problems: [problem("", "api.type", "Supply the snapshot as a JSON object.")] };

  const problems: ApiSnapshotProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(SNAPSHOT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "api.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== API_SNAPSHOT_VERSION) {
    problems.push(problem("/version", "api.version", `Set version to ${API_SNAPSHOT_VERSION}; this release reads no other version.`));
  }
  if (!isVersion(value["package"])) {
    problems.push(problem("/package", "api.package", "Write package as a release version like `0.2.11`."));
  }

  const entries = value["entries"];
  if (!Array.isArray(entries)) {
    problems.push(problem("/entries", "api.type", "Write entries as a list."));
  } else {
    entries.forEach((entry, index) => problems.push(...entryProblems(entry, `/entries/${index}`)));
    if (problems.length === 0) {
      const seen = new Set<string>();
      entries.forEach((entry, index) => {
        const key = keyOf(entry as ApiEntry);
        if (seen.has(key)) problems.push(problem(`/entries/${index}`, "api.duplicate-entry", `\`${key}\` appears more than once; keep one entry.`));
        seen.add(key);
      });
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return {
    snapshot: { version: API_SNAPSHOT_VERSION, package: value["package"] as string, entries: ordered(entries as ApiEntry[]) },
    problems: [],
  };
}

/** One entry as JSON, optional fields left out so the serialized bytes are stable. */
function entryJson(entry: ApiEntry): Record<string, unknown> {
  return {
    surface: entry.surface,
    id: entry.id,
    kind: entry.kind,
    ...(entry.signature === undefined ? {} : { signature: entry.signature }),
  };
}

/** The snapshot as JSON with a trailing newline. Entries are written in canonical order, so two runs over the same package are byte-identical. */
export function serializeApiSnapshot(snapshot: ApiSnapshot): string {
  return `${JSON.stringify(
    { version: API_SNAPSHOT_VERSION, package: snapshot.package, entries: ordered(snapshot.entries).map(entryJson) },
    null,
    2,
  )}\n`;
}

/** True when `candidate` is at or after `required`, compared as numeric major, minor, and patch. */
function versionAtLeast(candidate: string, required: string | undefined): boolean {
  if (required === undefined) return false;
  const [candidateMajor = 0, candidateMinor = 0, candidatePatch = 0] = candidate.split(".").map(Number);
  const [requiredMajor = 0, requiredMinor = 0, requiredPatch = 0] = required.split(".").map(Number);
  if (candidateMajor !== requiredMajor) return candidateMajor > requiredMajor;
  if (candidateMinor !== requiredMinor) return candidateMinor > requiredMinor;
  return candidatePatch >= requiredPatch;
}

/** The baseline stability entry for an identity, or `undefined` when the promise was never made. */
function stabilityEntryOf(stability: StabilitySnapshot, key: string): StabilitySnapshot["entries"][number] | undefined {
  return stability.entries.find((entry) => `${entry.surface}:${entry.id}` === key);
}

/**
 * Compares a candidate snapshot with its baseline, joined with the baseline stability snapshot. A removal or a changed
 * value signature is breaking; it passes only when the stability snapshot deprecated that identity, named its
 * replacement, and the candidate reached the declared removal version. Additions are compatible. Every problem names
 * the baseline entry that broke the promise.
 */
export function checkApiCompatibility(baseline: ApiSnapshot, candidate: ApiSnapshot, stability: StabilitySnapshot): ApiReport {
  const present = new Map(candidate.entries.map((entry) => [keyOf(entry), entry]));
  const before = new Set(baseline.entries.map(keyOf));
  const changes: ApiChange[] = [];
  const problems: ApiSnapshotProblem[] = [];

  baseline.entries.forEach((entry, index) => {
    const key = keyOf(entry);
    const path = `/entries/${index}`;
    const next = present.get(key);
    const removed = next === undefined;
    // A value is changed when its kind moves, or when both sides state a signature and they differ. An unreadable
    // signature is never guessed as a change.
    const changed =
      next !== undefined &&
      (next.kind !== entry.kind ||
        (entry.signature !== undefined && next.signature !== undefined && next.signature !== entry.signature));
    if (!removed && !changed) return;

    const promised = stabilityEntryOf(stability, key);
    const deprecated = promised?.state === "deprecated";
    const replaced = promised?.replacement !== undefined;
    const announced = deprecated && replaced && versionAtLeast(candidate.package, promised.removeIn);
    changes.push({ surface: entry.surface, id: entry.id, change: removed ? "removed" : "changed", breaking: true, announced, path });

    const what = removed ? "is removed" : "changes its signature";
    if (promised === undefined || !deprecated) {
      problems.push(problem(path, "api.unannounced-breaking", `\`${key}\` ${what}, but the baseline stability snapshot still declared it active; deprecate it first.`));
    } else if (!replaced) {
      problems.push(problem(path, "api.missing-replacement", `\`${key}\` ${what}, but the baseline named no replacement.`));
    } else if (!announced) {
      problems.push(problem(path, "api.early-removal", `\`${key}\` ${what} in ${candidate.package}, before the declared removal version ${promised.removeIn ?? "(none)"}.`));
    }
  });

  candidate.entries.forEach((entry, index) => {
    if (!before.has(keyOf(entry))) {
      changes.push({ surface: entry.surface, id: entry.id, change: "added", breaking: false, announced: true, path: `/entries/${index}` });
    }
  });

  changes.sort((a, b) => rankOf(a.surface as ApiSurface) - rankOf(b.surface as ApiSurface) || byCode(a.id, b.id) || byCode(a.change, b.change));
  return {
    version: API_SNAPSHOT_VERSION,
    baseline: baseline.package,
    candidate: candidate.package,
    passed: problems.length === 0,
    changes,
    problems,
  };
}

/** The report as the text the CLI prints: the verdict and counts, then every change, then every refusal. */
export function formatApiReport(report: ApiReport): string {
  const count = (kind: string) => report.changes.filter((change) => change.change === kind).length;
  const lines = [
    `api: ${report.passed ? "compatible" : `${report.problems.length} breaking change${report.problems.length === 1 ? "" : "s"}`} (${report.baseline} → ${report.candidate})`,
    `api: ${count("added")} added, ${count("removed")} removed, ${count("changed")} changed`,
  ];
  for (const change of report.changes) {
    const note = change.breaking ? (change.announced ? " (announced)" : " (breaking)") : "";
    lines.push(`  ${change.change}: ${change.surface}:${change.id}${note}`);
  }
  for (const problem of report.problems) lines.push(`  ${problem.code} at ${problem.path}: ${problem.message}`);
  return `${lines.join("\n")}\n`;
}
