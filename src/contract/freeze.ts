/**
 * The Contract Freeze runtime (#2264): it records every public contract a release publishes and answers whether a
 * candidate release changed one without the compatibility or deprecation path the baseline announced.
 *
 * A contract is `surface:id`, and its version is the number a consumer reads it with. Each contract's own boundary
 * says additive changes keep the version, so a changed version is breaking; the theme contract is the exception,
 * because its `major.minor` form makes a minor bump additive. A breaking change passes only when the baseline marked
 * the entry deprecated, named a replacement, and the candidate reached the declared removal version.
 *
 * The reader is deterministic and offline: it sorts every list, reads no clock, and points each refusal at the JSON
 * Pointer that justifies it. Additions are always compatible, so a later release may grow the set without a problem.
 */
import type {
  ContractChange,
  ContractEntry,
  ContractFreeze,
  ContractFreezeParseResult,
  ContractFreezeProblem,
  ContractFreezeReport,
  ContractSurface,
} from "../contracts/contract-freeze.ts";
import {
  AGENT_SCHEMA_VERSION,
  API_SNAPSHOT_VERSION,
  CLI_CONTRACT_VERSION,
  CONTRACT_FREEZE_VERSION,
  STABILITY_CONTRACT_VERSION,
  THEME_CONTRACT_MAJOR,
  THEME_CONTRACT_MINOR,
} from "../contracts/version.ts";

/** The surfaces version 1 knows, in the order a freeze lists them. */
export const CONTRACT_ORDER: readonly ContractSurface[] = ["api", "schema", "cli", "theme", "agent", "stability"];

/** A contract version: one number, or a theme's `major.minor`. */
const VERSION = /^\d+(?:\.\d+)?$/;

/** A release version, compared as three numbers. */
const RELEASE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): ContractFreezeProblem {
  return { path, code, message };
}

/** The identity the check compares by. */
function keyOf(entry: { readonly surface: string; readonly id: string }): string {
  return `${entry.surface}:${entry.id}`;
}

/** The surface rank, so a list sorts in {@link CONTRACT_ORDER} order. */
function rankOf(surface: string): number {
  const rank = CONTRACT_ORDER.indexOf(surface as ContractSurface);
  return rank === -1 ? CONTRACT_ORDER.length : rank;
}

/** Every entry, sorted by surface then id. */
function ordered(entries: readonly ContractEntry[]): ContractEntry[] {
  return [...entries].sort((a, b) => rankOf(a.surface) - rankOf(b.surface) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The contracts this release publishes, read from the version constants each contract owns. The list is the single
 * source both the checked-in freeze and `mizzen agent schema contract` read, so they cannot disagree.
 */
export function contractEntriesOf(): readonly ContractEntry[] {
  return ordered([
    { surface: "api", id: "snapshot", version: String(API_SNAPSHOT_VERSION), state: "active" },
    { surface: "schema", id: "api-snapshot", version: String(API_SNAPSHOT_VERSION), state: "active" },
    { surface: "schema", id: "cli", version: String(CLI_CONTRACT_VERSION), state: "active" },
    { surface: "cli", id: "surface", version: String(CLI_CONTRACT_VERSION), state: "active" },
    { surface: "theme", id: "lateen", version: `${THEME_CONTRACT_MAJOR}.${THEME_CONTRACT_MINOR}`, state: "active" },
    { surface: "agent", id: "schema", version: String(AGENT_SCHEMA_VERSION), state: "active" },
    { surface: "stability", id: "contract", version: String(STABILITY_CONTRACT_VERSION), state: "active" },
  ]);
}

/** The freeze of this release's contracts: every entry active, in canonical order. */
export function contractFreezeOf(packageVersion: string): ContractFreeze {
  return { version: CONTRACT_FREEZE_VERSION, package: packageVersion, entries: contractEntriesOf() };
}

/** The document `mizzen agent schema contract` prints: the frozen versions, without their deprecation state. */
export function contractSchemaDocument(packageVersion: string): Record<string, unknown> {
  return {
    package: packageVersion,
    contracts: contractEntriesOf().map((entry) => ({ surface: entry.surface, id: entry.id, version: entry.version })),
    policy: "A contract version changes only after the baseline deprecates it with a replacement and the candidate reaches removeIn; a theme minor bump is additive.",
  };
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const FREEZE_KEYS = ["version", "package", "entries"] as const;
const ENTRY_KEYS = ["surface", "id", "version", "state", "replacement", "removeIn"] as const;

/** The problems one entry at `/entries/<i>` has. */
function entryProblems(value: unknown, path: string): ContractFreezeProblem[] {
  if (!isRecord(value)) return [problem(path, "contract.type", "Write every entry as { surface, id, version, state }.")];
  const problems: ContractFreezeProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(ENTRY_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${key}`, "contract.unknown-key", `Remove ${key}; version 1 does not name that entry field.`));
    }
  }
  if (typeof value["surface"] !== "string" || !CONTRACT_ORDER.includes(value["surface"] as ContractSurface)) {
    problems.push(problem(`${path}/surface`, "contract.surface", `Write surface as one of ${CONTRACT_ORDER.join(", ")}.`));
  }
  if (typeof value["id"] !== "string" || value["id"] === "") {
    problems.push(problem(`${path}/id`, "contract.id", "Write id as a non-empty string."));
  }
  if (typeof value["version"] !== "string" || !VERSION.test(value["version"])) {
    problems.push(problem(`${path}/version`, "contract.entry-version", "Write version as one number, or a theme's major.minor."));
  }
  if (value["state"] !== "active" && value["state"] !== "deprecated") {
    problems.push(problem(`${path}/state`, "contract.state", "Write state as active or deprecated."));
  }
  if (value["replacement"] !== undefined && (typeof value["replacement"] !== "string" || value["replacement"] === "")) {
    problems.push(problem(`${path}/replacement`, "contract.replacement", "Write replacement as a non-empty surface:id, or leave it out."));
  }
  if (value["removeIn"] !== undefined && (typeof value["removeIn"] !== "string" || !RELEASE.test(value["removeIn"]))) {
    problems.push(problem(`${path}/removeIn`, "contract.remove-in", "Write removeIn as a release version like `0.3.0`, or leave it out."));
  }
  if (value["state"] === "deprecated" && value["removeIn"] === undefined) {
    problems.push(problem(`${path}/removeIn`, "contract.remove-in", "A deprecated entry names the first release that may remove it."));
  }
  return problems;
}

/** Every problem, in path then code order, so a reversed document gives the same list. */
function orderedProblems(problems: readonly ContractFreezeProblem[]): ContractFreezeProblem[] {
  return [...problems].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/**
 * Reads a serialized freeze and rejects anything version 1 does not name: a wrong version, a malformed package, an
 * unknown key, an unknown surface or state, a malformed version, and a duplicate identity. An invalid document
 * returns problems and no freeze, never a partially valid one.
 */
export function parseContractFreeze(value: unknown): ContractFreezeParseResult {
  if (!isRecord(value)) return { problems: [problem("", "contract.type", "Supply the freeze as a JSON object.")] };

  const problems: ContractFreezeProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(FREEZE_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "contract.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== CONTRACT_FREEZE_VERSION) {
    problems.push(problem("/version", "contract.version", `Set version to ${CONTRACT_FREEZE_VERSION}; this release reads no other version.`));
  }
  if (typeof value["package"] !== "string" || !RELEASE.test(value["package"])) {
    problems.push(problem("/package", "contract.package", "Write package as a release version like `0.2.13`."));
  }

  const entries = value["entries"];
  if (!Array.isArray(entries)) {
    problems.push(problem("/entries", "contract.type", "Write entries as a list."));
  } else {
    entries.forEach((entry, index) => problems.push(...entryProblems(entry, `/entries/${index}`)));
    if (problems.length === 0) {
      const seen = new Set<string>();
      entries.forEach((entry, index) => {
        const key = keyOf(entry as ContractEntry);
        if (seen.has(key)) problems.push(problem(`/entries/${index}`, "contract.duplicate-entry", `\`${key}\` appears more than once; keep one entry.`));
        seen.add(key);
      });
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return {
    freeze: { version: CONTRACT_FREEZE_VERSION, package: value["package"] as string, entries: ordered(entries as ContractEntry[]) },
    problems: [],
  };
}

/** One entry as JSON, optional fields left out so the serialized bytes are stable. */
function entryJson(entry: ContractEntry): Record<string, unknown> {
  return {
    surface: entry.surface,
    id: entry.id,
    version: entry.version,
    state: entry.state,
    ...(entry.replacement === undefined ? {} : { replacement: entry.replacement }),
    ...(entry.removeIn === undefined ? {} : { removeIn: entry.removeIn }),
  };
}

/** The freeze as JSON with a trailing newline. Entries are written in canonical order, so two runs write identical bytes. */
export function serializeContractFreeze(freeze: ContractFreeze): string {
  return `${JSON.stringify(
    { version: CONTRACT_FREEZE_VERSION, package: freeze.package, entries: ordered(freeze.entries).map(entryJson) },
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

/** True when a theme version only moved forward inside one major, the contract's additive boundary. */
function themeAdditive(baseline: string, candidate: string): boolean {
  const [baselineMajor = 0, baselineMinor = 0] = baseline.split(".").map(Number);
  const [candidateMajor = 0, candidateMinor = 0] = candidate.split(".").map(Number);
  return candidateMajor === baselineMajor && candidateMinor >= baselineMinor;
}

/** Why a removal or change is refused, or `undefined` when the baseline announced it at a reached removal version. */
function refusal(baseline: ContractEntry, candidatePackage: string): ContractFreezeProblem | undefined {
  if (baseline.state === "active") {
    return problem("", "contract.unannounced-breaking", `\`${keyOf(baseline)}\` changed while the baseline still declares it active.`);
  }
  if (baseline.replacement === undefined) {
    return problem("", "contract.missing-replacement", `\`${keyOf(baseline)}\` is deprecated without a replacement; name what a consumer moves to.`);
  }
  if (!versionAtLeast(candidatePackage, baseline.removeIn)) {
    return problem("", "contract.early-removal", `\`${keyOf(baseline)}\` changed before its declared removal version ${baseline.removeIn ?? "(none)"}.`);
  }
  return undefined;
}

/**
 * Compares a candidate freeze with its baseline. An addition is compatible. A removal or a changed version is
 * breaking; it passes only when the baseline deprecated that identity, named its replacement, and the candidate
 * reached the declared removal version, or, for the theme, when only the minor moved inside one major. Every problem
 * names the baseline entry that broke the promise.
 */
export function checkContractFreeze(baseline: ContractFreeze, candidate: ContractFreeze): ContractFreezeReport {
  const candidateByKey = new Map(candidate.entries.map((entry) => [keyOf(entry), entry]));
  const baselineKeys = new Set(baseline.entries.map((entry) => keyOf(entry)));
  const changes: ContractChange[] = [];
  const problems: ContractFreezeProblem[] = [];

  baseline.entries.forEach((entry, index) => {
    const key = keyOf(entry);
    const next = candidateByKey.get(key);
    if (next === undefined) {
      const refused = refusal(entry, candidate.package);
      changes.push({ surface: entry.surface, id: entry.id, change: "removed", compatible: refused === undefined, path: `/entries/${index}` });
      if (refused !== undefined) problems.push({ ...refused, path: `/entries/${index}` });
      return;
    }
    if (next.version === entry.version) return;
    const additive = entry.surface === "theme" && themeAdditive(entry.version, next.version);
    const refused = additive ? undefined : refusal(entry, candidate.package);
    changes.push({ surface: entry.surface, id: entry.id, change: "changed", compatible: refused === undefined, path: `/entries/${index}` });
    if (refused !== undefined) problems.push({ ...refused, path: `/entries/${index}` });
  });

  candidate.entries.forEach((entry, index) => {
    if (!baselineKeys.has(keyOf(entry))) {
      changes.push({ surface: entry.surface, id: entry.id, change: "added", compatible: true, path: `/entries/${index}` });
    }
  });

  changes.sort((a, b) => rankOf(a.surface) - rankOf(b.surface) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || (a.change < b.change ? -1 : a.change > b.change ? 1 : 0));
  return {
    version: CONTRACT_FREEZE_VERSION,
    baseline: baseline.package,
    candidate: candidate.package,
    passed: problems.length === 0,
    changes,
    problems,
  };
}
