/**
 * The Deprecation Closure runtime (#2268): it reads the ledger that records every deprecated public entry of a
 * release and answers whether each one is closed - a replacement a consumer can move to, the release that may remove
 * it, and the upgrade-guide migration that names it - against the stability snapshot the release publishes.
 *
 * The reader is deterministic and offline: it sorts every list, reads no clock, and points each refusal at the JSON
 * Pointer that justifies it. An invalid ledger returns no ledger, and an open path returns no passing report.
 */
import type {
  DeprecationClosure,
  DeprecationEntry,
  DeprecationLedger,
  DeprecationParseResult,
  DeprecationProblem,
  DeprecationReport,
} from "../contracts/deprecation.ts";
import type { StabilityEntry, StabilitySnapshot, StabilitySurface } from "../contracts/stability.ts";
import { DEPRECATION_CLOSURE_VERSION } from "../contracts/version.ts";

/** The surfaces version 1 knows, in the order a ledger lists them. */
const SURFACES: readonly StabilitySurface[] = ["cli", "schema", "sdk"];

/** A release version, compared as three numbers. */
const RELEASE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

/** A relative Markdown path, the one place a migration is documented. */
const MIGRATION = /^[A-Za-z0-9._/-]+\.md$/u;

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const LEDGER_KEYS = ["version", "package", "entries"] as const;
const ENTRY_KEYS = ["surface", "id", "replacement", "removeIn", "migration"] as const;

function problem(path: string, code: string, message: string): DeprecationProblem {
  return { path, code, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSurface(value: unknown): value is StabilitySurface {
  return typeof value === "string" && (SURFACES as readonly string[]).includes(value);
}

/** The identity the snapshot and the ledger agree by. */
function keyOf(entry: { readonly surface: string; readonly id: string }): string {
  return `${entry.surface}:${entry.id}`;
}

function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The surface rank, so a list sorts in {@link SURFACES} order. */
function rankOf(surface: string): number {
  const rank = SURFACES.indexOf(surface as StabilitySurface);
  return rank === -1 ? SURFACES.length : rank;
}

/** Every entry, sorted by surface then id. */
function ordered(entries: readonly DeprecationEntry[]): DeprecationEntry[] {
  return [...entries].sort((a, b) => rankOf(a.surface) - rankOf(b.surface) || byCode(a.id, b.id));
}

/** Every problem, in path then code order, so a reversed document gives the same list. */
function orderedProblems(problems: readonly DeprecationProblem[]): DeprecationProblem[] {
  return [...problems].sort((a, b) => byCode(a.path, b.path) || byCode(a.code, b.code));
}

/** The problems one entry at `/entries/<i>` has. */
function entryProblems(value: unknown, path: string): DeprecationProblem[] {
  if (!isRecord(value)) return [problem(path, "deprecation.type", "Write every entry as { surface, id, replacement, removeIn, migration }.")];
  const problems: DeprecationProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(ENTRY_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${key}`, "deprecation.unknown-key", `Remove ${key}; version 1 does not name that entry field.`));
    }
  }
  if (!isSurface(value["surface"])) {
    problems.push(problem(`${path}/surface`, "deprecation.surface", `Write surface as one of ${SURFACES.join(", ")}.`));
  }
  if (typeof value["id"] !== "string" || value["id"] === "") {
    problems.push(problem(`${path}/id`, "deprecation.id", "Write id as a non-empty string."));
  }
  const own = isSurface(value["surface"]) && typeof value["id"] === "string" && value["id"] !== "" ? `${value["surface"]}:${value["id"]}` : undefined;
  const replacement = value["replacement"];
  if (typeof replacement !== "string" || replacement === "") {
    problems.push(problem(`${path}/replacement`, "deprecation.replacement", "Write replacement as a surface:id like `sdk:readKnowledgeSnapshot`."));
  } else {
    const colon = replacement.indexOf(":");
    const surface = colon < 0 ? "" : replacement.slice(0, colon);
    const id = colon < 0 ? "" : replacement.slice(colon + 1);
    if (!isSurface(surface) || id.length === 0) {
      problems.push(problem(`${path}/replacement`, "deprecation.replacement", `\`${replacement}\` is not a known surface and a non-empty id separated by a colon.`));
    } else if (own !== undefined && replacement === own) {
      problems.push(problem(`${path}/replacement`, "deprecation.replacement", "A replacement must differ from the deprecated identity."));
    }
  }
  if (typeof value["removeIn"] !== "string" || !RELEASE.test(value["removeIn"])) {
    problems.push(problem(`${path}/removeIn`, "deprecation.remove-in", "Write removeIn as a release version like `0.3.0`."));
  }
  const migration = value["migration"];
  if (typeof migration !== "string" || !MIGRATION.test(migration) || migration.startsWith("/") || migration.split("/").includes("..")) {
    problems.push(problem(`${path}/migration`, "deprecation.migration", "Write migration as a relative Markdown path like `docs/upgrade-0.2.14.md`."));
  }
  return problems;
}

/**
 * Reads a serialized ledger and rejects anything version 1 does not name: a wrong version, a malformed package, an
 * unknown key, an unknown surface, a malformed replacement, removal version, or migration, and a duplicate identity.
 * An invalid document returns problems and no ledger, never a partially valid one.
 */
export function parseDeprecationLedger(value: unknown): DeprecationParseResult {
  if (!isRecord(value)) return { problems: [problem("", "deprecation.type", "Supply the ledger as a JSON object.")] };

  const problems: DeprecationProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(LEDGER_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "deprecation.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== DEPRECATION_CLOSURE_VERSION) {
    problems.push(problem("/version", "deprecation.version", `Set version to ${DEPRECATION_CLOSURE_VERSION}; this release reads no other version.`));
  }
  if (typeof value["package"] !== "string" || !RELEASE.test(value["package"])) {
    problems.push(problem("/package", "deprecation.package", "Write package as a release version like `0.2.14`."));
  }
  const entries = value["entries"];
  if (!Array.isArray(entries)) {
    problems.push(problem("/entries", "deprecation.type", "Write entries as a list."));
  } else {
    entries.forEach((entry, index) => problems.push(...entryProblems(entry, `/entries/${index}`)));
    if (problems.length === 0) {
      const seen = new Set<string>();
      entries.forEach((entry, index) => {
        const key = keyOf(entry as DeprecationEntry);
        if (seen.has(key)) problems.push(problem(`/entries/${index}`, "deprecation.duplicate-entry", `\`${key}\` appears more than once; keep one entry.`));
        seen.add(key);
      });
    }
  }
  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return {
    ledger: { version: DEPRECATION_CLOSURE_VERSION, package: value["package"] as string, entries: ordered(entries as DeprecationEntry[]) },
    problems: [],
  };
}

/** The ledger as JSON with a trailing newline. Entries are written in canonical order, so two runs write identical bytes. */
export function serializeDeprecationLedger(ledger: DeprecationLedger): string {
  const entries = ordered(ledger.entries).map((entry) => ({
    surface: entry.surface,
    id: entry.id,
    replacement: entry.replacement,
    removeIn: entry.removeIn,
    migration: entry.migration,
  }));
  return `${JSON.stringify({ version: DEPRECATION_CLOSURE_VERSION, package: ledger.package, entries }, null, 2)}\n`;
}

/**
 * Closes a ledger against the stability snapshot it describes and the upgrade guide that documents the migration.
 * Every deprecated entry is recorded; every record names a replacement the snapshot publishes, the same removal
 * version the snapshot declares, and a guide that names it. A record for an entry the snapshot does not deprecate is
 * stale, and a deprecated entry with no record is unrecorded.
 */
export function closeDeprecations(ledger: DeprecationLedger, snapshot: StabilitySnapshot, guide: string): DeprecationReport {
  const present = new Map<string, { readonly entry: StabilityEntry; readonly path: string }>();
  snapshot.entries.forEach((entry, index) => present.set(keyOf(entry), { entry, path: `/entries/${index}` }));
  const recorded = new Set(ledger.entries.map(keyOf));
  const closures: DeprecationClosure[] = [];
  const problems: DeprecationProblem[] = [];

  ledger.entries.forEach((entry, index) => {
    const path = `/entries/${index}`;
    const key = keyOf(entry);
    const target = present.get(key);
    let open = false;

    if (target === undefined || target.entry.state !== "deprecated") {
      problems.push(problem(path, "deprecation.stale", `\`${key}\` is not deprecated in the ${snapshot.package} stability snapshot; drop the record or deprecate the entry first.`));
      open = true;
    } else {
      if (target.entry.replacement === undefined) {
        problems.push(problem(target.path, "deprecation.snapshot-replacement", `\`${key}\` is deprecated in the snapshot but names no replacement; write the one the ledger records.`));
        open = true;
      }
      if (target.entry.removeIn !== entry.removeIn) {
        problems.push(problem(target.path, "deprecation.snapshot-remove-in", `\`${key}\` declares removeIn ${target.entry.removeIn ?? "(none)"} in the snapshot and ${entry.removeIn} in the ledger; write one removal version.`));
        open = true;
      }
    }
    if (!present.has(entry.replacement)) {
      problems.push(problem(`${path}/replacement`, "deprecation.unknown-replacement", `\`${entry.replacement}\` is not an entry in the ${snapshot.package} stability snapshot; name a replacement a consumer can move to.`));
      open = true;
    }
    if (!guide.includes(`\`${key}\``)) {
      problems.push(problem(`${path}/migration`, "deprecation.missing-migration", `The upgrade guide does not name \`${key}\` in a code span; document the migration at ${entry.migration}.`));
      open = true;
    }
    closures.push({
      surface: entry.surface,
      id: entry.id,
      replacement: entry.replacement,
      removeIn: entry.removeIn,
      migration: entry.migration,
      status: open ? "open" : "closed",
      path,
    });
  });

  snapshot.entries.forEach((entry, index) => {
    if (entry.state !== "deprecated" || recorded.has(keyOf(entry))) return;
    problems.push(problem(`/entries/${index}`, "deprecation.unrecorded", `\`${keyOf(entry)}\` is deprecated, but no ledger entry names its replacement, removal release, and migration.`));
  });

  closures.sort((a, b) => rankOf(a.surface) - rankOf(b.surface) || byCode(a.id, b.id));
  return {
    version: DEPRECATION_CLOSURE_VERSION,
    package: ledger.package,
    passed: problems.length === 0,
    closures,
    problems,
  };
}
