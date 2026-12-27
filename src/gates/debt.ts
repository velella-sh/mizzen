/**
 * The Debt Closure or Scheduling runtime (#2284): it reads the versioned ledger that records every `shortcut:` marker
 * in the scoped sources, scans those sources for markers, and answers whether every debt is resolved or scheduled with
 * an owner and a rationale and none is hidden.
 *
 * The reader and review are deterministic and offline: they sort every list, read no clock, and point each refusal at
 * the JSON Pointer or source location that justifies it. An invalid ledger returns no ledger, and an open debt returns
 * no closed outcome.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type {
  DebtEntry,
  DebtLedger,
  DebtLedgerParseResult,
  DebtProblem,
  DebtReviewEntry,
  DebtReviewReport,
  ShortcutMarker,
} from "../contracts/debt.ts";
import { DEBT_CLOSURE_VERSION } from "../contracts/version.ts";
import { commentMask } from "./scan.ts";

/** A release version, compared as three numbers. */
const RELEASE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

/** A stable lowercase hyphenated id. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** A relative source path version 1 reads. */
const SOURCE = /^[A-Za-z0-9._/-]+\.tsx?$/u;

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const LEDGER_KEYS = ["version", "package", "scope", "entries"] as const;
const ENTRY_KEYS = ["id", "path", "line", "column", "status", "owner", "rationale"] as const;
const STATUSES = ["resolved", "scheduled"] as const;

function problem(path: string, code: string, message: string): DebtProblem {
  return { path, code, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStatus(value: unknown): value is "resolved" | "scheduled" {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

function isRelativePath(value: unknown, pattern: RegExp): value is string {
  if (typeof value !== "string" || !pattern.test(value) || value.startsWith("/")) return false;
  return !value.split("/").some((segment) => segment === "." || segment === "..");
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/** One JSON Pointer segment, escaping `~` and `/` as the pointer format requires. */
function pointer(segment: string): string {
  return segment.replace(/~/gu, "~0").replace(/\//gu, "~1");
}

function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Every entry, sorted by path, line, column, then id. */
function orderedEntries(entries: readonly DebtEntry[]): DebtEntry[] {
  return [...entries].sort(
    (a, b) => byCode(a.path, b.path) || a.line - b.line || a.column - b.column || byCode(a.id, b.id),
  );
}

/** Every problem, in path then code order, so a reversed document gives the same list. */
function orderedProblems(problems: readonly DebtProblem[]): DebtProblem[] {
  return [...problems].sort((a, b) => byCode(a.path, b.path) || byCode(a.code, b.code));
}

/** Every review problem, in source-location then code order. */
function orderedReviewProblems(problems: readonly DebtProblem[]): DebtProblem[] {
  return [...problems].sort(
    (a, b) =>
      byCode(a.path, b.path) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.column ?? 0) - (b.column ?? 0) ||
      byCode(a.code, b.code),
  );
}

/** Whether a source path sits under one of the declared scope roots. */
function inScope(path: string, scope: readonly string[]): boolean {
  return scope.some((root) => path.startsWith(`${root}/`));
}

/** The problems one entry at `/entries/<i>` has. */
function entryProblems(value: unknown, path: string, scope: readonly string[] | undefined): DebtProblem[] {
  if (!isRecord(value)) return [problem(path, "debt.type", "Write every entry as { id, path, line, column, status }.")];
  const problems: DebtProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(ENTRY_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${pointer(key)}`, "debt.unknown-key", `Remove ${key}; version 1 does not name that entry field.`));
    }
  }
  if (typeof value["id"] !== "string" || !ID.test(value["id"])) {
    problems.push(problem(`${path}/id`, "debt.id", "Write id as lowercase words joined by dashes, such as `data-lineage-projection`."));
  }
  if (!isRelativePath(value["path"], SOURCE)) {
    problems.push(problem(`${path}/path`, "debt.path", "Write path as a relative `.ts` or `.tsx` source path."));
  } else if (scope !== undefined && !inScope(value["path"], scope)) {
    problems.push(problem(`${path}/path`, "debt.scope", `Write path under one of the ledger scopes: ${scope.join(", ")}.`));
  }
  if (!isPositiveInteger(value["line"])) {
    problems.push(problem(`${path}/line`, "debt.line", "Write line as a positive integer."));
  }
  if (!isPositiveInteger(value["column"])) {
    problems.push(problem(`${path}/column`, "debt.column", "Write column as a positive integer."));
  }
  if (!isStatus(value["status"])) {
    problems.push(problem(`${path}/status`, "debt.status", "Write status as `resolved` or `scheduled`."));
  }
  for (const field of ["owner", "rationale"] as const) {
    const text = value[field];
    if (text !== undefined && (typeof text !== "string" || text.trim() === "")) {
      problems.push(problem(`${path}/${field}`, `debt.${field}`, `Write ${field} as a non-empty sentence.`));
    } else if (value["status"] === "scheduled" && text === undefined) {
      problems.push(problem(`${path}/${field}`, `debt.${field}`, `A scheduled entry needs an ${field}.`));
    }
  }
  return problems;
}

/** The problems the scope list has, or the ordered scope when every root passed. */
function scopeProblems(value: unknown): { scope?: string[]; problems: DebtProblem[] } {
  if (!Array.isArray(value)) return { problems: [problem("/scope", "debt.scope", "Write scope as a non-empty list of source roots such as [\"src\", \"test\"].")] };
  const problems: DebtProblem[] = [];
  const seen = new Set<string>();
  value.forEach((root, index) => {
    if (!isRelativePath(root, /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u) || root.split("/").some((segment) => segment === "." || segment === "..")) {
      problems.push(problem(`/scope/${index}`, "debt.scope", "Write every scope root as a relative directory path such as `src`."));
      return;
    }
    if (seen.has(root)) problems.push(problem(`/scope/${index}`, "debt.scope", `The scope root \`${root}\` appears more than once.`));
    seen.add(root);
  });
  if (value.length === 0) problems.push(problem("/scope", "debt.scope", "Name at least one source root."));
  return problems.length > 0 ? { problems } : { scope: [...seen].sort(), problems: [] };
}

/**
 * Reads a serialized ledger and rejects anything version 1 does not name: a wrong version, a malformed package or
 * scope, an unknown key, a malformed entry, a scheduled entry without an owner or rationale, and a duplicate id or
 * location. An invalid document returns problems and no ledger, never a partially valid one.
 */
export function parseDebtLedger(value: unknown): DebtLedgerParseResult {
  if (!isRecord(value)) return { problems: [problem("", "debt.type", "Supply the ledger as a JSON object.")] };

  const problems: DebtProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(LEDGER_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${pointer(key)}`, "debt.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== DEBT_CLOSURE_VERSION) {
    problems.push(problem("/version", "debt.version", `Set version to ${DEBT_CLOSURE_VERSION}; this release reads no other version.`));
  }
  if (typeof value["package"] !== "string" || !RELEASE.test(value["package"])) {
    problems.push(problem("/package", "debt.package", "Write package as a release version like `0.2.14`."));
  }
  const scope = scopeProblems(value["scope"]);
  problems.push(...scope.problems);
  const entries = value["entries"];
  if (!Array.isArray(entries)) {
    problems.push(problem("/entries", "debt.type", "Write entries as a list."));
  } else {
    entries.forEach((entry, index) => problems.push(...entryProblems(entry, `/entries/${index}`, scope.scope)));
    if (problems.length === 0) {
      const ids = new Set<string>();
      const locations = new Set<string>();
      entries.forEach((entry, index) => {
        const parsed = entry as DebtEntry;
        if (ids.has(parsed.id)) problems.push(problem(`/entries/${index}/id`, "debt.duplicate-id", `\`${parsed.id}\` appears more than once; keep one entry.`));
        ids.add(parsed.id);
        const location = `${parsed.path}:${parsed.line}:${parsed.column}`;
        if (locations.has(location)) problems.push(problem(`/entries/${index}`, "debt.duplicate-entry", `\`${location}\` appears more than once; keep one entry.`));
        locations.add(location);
      });
    }
  }
  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return {
    ledger: {
      version: DEBT_CLOSURE_VERSION,
      package: value["package"] as string,
      scope: scope.scope!,
      entries: orderedEntries(entries as DebtEntry[]),
    },
    problems: [],
  };
}

/** The ledger as JSON with a trailing newline, with entries in canonical order so two runs write identical bytes. */
export function serializeDebtLedger(ledger: DebtLedger): string {
  const entries = orderedEntries(ledger.entries).map((entry) => ({
    id: entry.id,
    path: entry.path,
    line: entry.line,
    column: entry.column,
    status: entry.status,
    ...(entry.owner === undefined ? {} : { owner: entry.owner }),
    ...(entry.rationale === undefined ? {} : { rationale: entry.rationale }),
  }));
  return `${JSON.stringify({ version: DEBT_CLOSURE_VERSION, package: ledger.package, scope: [...ledger.scope].sort(), entries }, null, 2)}\n`;
}

/** Every `shortcut:` marker in one source text, positioned by 1-based line and column. */
export function scanShortcutMarkers(text: string, path: string): ShortcutMarker[] {
  const lines = text.split(/\r?\n/u);
  const masked = commentMask(text, path).split(/\r?\n/u);
  const markers: ShortcutMarker[] = [];
  let inBlock = false;
  lines.forEach((line, index) => {
    const maskedLine = masked[index] ?? "";
    const add = (contentStart: number, skipStars: boolean): void => {
      let start = contentStart;
      while (start < maskedLine.length && /\s/u.test(maskedLine[start]!)) start++;
      if (skipStars) {
        while (maskedLine[start] === "*" && maskedLine[start + 1] !== "/") start++;
        while (start < maskedLine.length && /\s/u.test(maskedLine[start]!)) start++;
      }
      if (maskedLine.startsWith("shortcut:", start)) {
        markers.push({ path, line: index + 1, column: start + 1, text: line.trim() });
      }
    };
    let i = 0;
    if (inBlock) {
      const close = maskedLine.indexOf("*/");
      add(0, true);
      if (close === -1) return;
      inBlock = false;
      i = close + 2;
    }
    while (i < maskedLine.length) {
      const ch = maskedLine[i]!;
      if (/\s/u.test(ch)) {
        i++;
        continue;
      }
      if (ch === "/" && maskedLine[i + 1] === "/") {
        add(i + 2, false);
        break;
      }
      if (ch === "/" && maskedLine[i + 1] === "*") {
        let start = i + 2;
        while (maskedLine[start] === "*") start++;
        add(start, false);
        const close = maskedLine.indexOf("*/", i + 2);
        if (close === -1) {
          inBlock = true;
          break;
        }
        i = close + 2;
        continue;
      }
      if (ch === "*" && maskedLine[i + 1] !== "/") {
        add(i + 1, false);
        break;
      }
      i++;
    }
  });
  return markers;
}

/** Every `.ts` and `.tsx` file under one directory, in sorted path order. */
function sourceFiles(root: string, relative: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true }).sort((a, b) => byCode(a.name, b.name))) {
    const path = `${relative}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      found.push(...sourceFiles(root, path));
    } else if (entry.isFile() && /\.tsx?$/u.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

/** Whether a path under `root` is a directory. */
function isDirectory(root: string, relative: string): boolean {
  try {
    return statSync(join(root, relative)).isDirectory();
  } catch {
    return false;
  }
}

/** Every `shortcut:` marker under the declared scope roots, sorted by path, line, then column and deduplicated by location. */
export function collectShortcutMarkers(root: string, scope: readonly string[]): ShortcutMarker[] {
  const found = new Map<string, ShortcutMarker>();
  for (const relative of [...scope].sort()) {
    for (const path of sourceFiles(root, relative)) {
      for (const marker of scanShortcutMarkers(readFileSync(join(root, path), "utf8"), path)) found.set(locationOf(marker), marker);
    }
  }
  return [...found.values()].sort((a, b) => byCode(a.path, b.path) || a.line - b.line || a.column - b.column);
}

function locationOf(entry: { readonly path: string; readonly line: number; readonly column: number }): string {
  return `${entry.path}:${entry.line}:${entry.column}`;
}

/**
 * Reviews a ledger against the repository at `root`, refusing a scope root that is not a directory before scanning.
 */
export function reviewDebtAt(root: string, ledger: DebtLedger): DebtReviewReport {
  const scannable: string[] = [];
  const problems: DebtProblem[] = [];
  for (const relative of [...ledger.scope].sort()) {
    if (isDirectory(root, relative)) scannable.push(relative);
    else problems.push({ path: relative, line: 1, column: 1, code: "debt.scope", message: `The scope root \`${relative}\` is not a directory under the repository root.` });
  }
  const report = reviewDebt(ledger, collectShortcutMarkers(root, scannable));
  const merged = orderedReviewProblems([...report.problems, ...problems]);
  return { ...report, outcome: merged.length === 0 ? "closed" : "open", problems: merged };
}

/**
 * Reviews a parsed ledger against the markers found in the sources. Every scheduled entry must sit on a marker, every
 * resolved entry must find its marker gone, and every marker must be recorded; any disagreement is a positioned
 * problem and an `open` outcome.
 */
export function reviewDebt(ledger: DebtLedger, markers: readonly ShortcutMarker[]): DebtReviewReport {
  const found = new Map<string, ShortcutMarker>();
  for (const marker of markers) found.set(locationOf(marker), marker);
  const matched = new Set<string>();
  const problems: DebtProblem[] = [];
  const entries: DebtReviewEntry[] = [];

  for (const entry of orderedEntries(ledger.entries)) {
    const location = locationOf(entry);
    const marker = found.get(location);
    if (marker !== undefined) matched.add(location);
    let outcome: DebtReviewEntry["outcome"] = entry.status;
    if (entry.status === "scheduled" && marker === undefined) {
      outcome = "open";
      problems.push({
        path: entry.path,
        line: entry.line,
        column: entry.column,
        code: "debt.missing-shortcut",
        message: "No `shortcut:` marker sits at this scheduled location; resolve it or update the ledger entry.",
      });
    } else if (entry.status === "resolved" && marker !== undefined) {
      outcome = "open";
      problems.push({
        path: entry.path,
        line: entry.line,
        column: entry.column,
        code: "debt.resolved-shortcut",
        message: "The ledger marks this debt resolved, but its `shortcut:` marker is still in the source.",
      });
    }
    entries.push({
      id: entry.id,
      path: entry.path,
      line: entry.line,
      column: entry.column,
      status: entry.status,
      ...(entry.owner === undefined ? {} : { owner: entry.owner }),
      ...(entry.rationale === undefined ? {} : { rationale: entry.rationale }),
      outcome,
    });
  }

  for (const marker of [...found.values()].sort((a, b) => byCode(a.path, b.path) || a.line - b.line || a.column - b.column)) {
    if (matched.has(locationOf(marker))) continue;
    problems.push({
      path: marker.path,
      line: marker.line,
      column: marker.column,
      code: "debt.hidden-shortcut",
      message: "Record this `shortcut:` marker in the debt ledger as scheduled with an owner and rationale, or resolve it.",
    });
  }

  const ordered = orderedReviewProblems(problems);
  return {
    version: DEBT_CLOSURE_VERSION,
    package: ledger.package,
    scope: [...ledger.scope].sort(),
    outcome: ordered.length === 0 ? "closed" : "open",
    entries,
    problems: ordered,
  };
}
