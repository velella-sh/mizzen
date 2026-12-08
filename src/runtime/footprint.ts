/**
 * Read and check the Dependency and Package Footprint (`0211-dependency-diet`).
 *
 * `readDependencyFootprint` and `readDependencyFootprintBudget` read an untrusted document as data: every key must be
 * one version 1 names, every count must be a whole non-negative number, every severity must be a known one, and every
 * path must be a relative, `/`-separated entry. A refused document returns every problem and no value, so a caller never
 * gates on a number it could not read. `checkDependencyFootprint` turns a report into findings against a budget: an
 * advisory above its allowance, a tarball over its size or file count, a required entry that is missing, or an entry
 * that leaked into the package is one finding with a stable code, sorted so two checks agree. The readers are the one
 * place the key set lives, so the gate, a test, and a consumer all refuse the same document the same way.
 */
import type {
  DependencyFootprintAdvisory,
  DependencyFootprintAudit,
  DependencyFootprintBudget,
  DependencyFootprintBudgetResult,
  DependencyFootprintCheckResult,
  DependencyFootprintFinding,
  DependencyFootprintGroup,
  DependencyFootprintPack,
  DependencyFootprintProblem,
  DependencyFootprintReport,
  DependencyFootprintReportResult,
  DependencyFootprintSeverity,
} from "../contracts/footprint.ts";
import { DEPENDENCY_FOOTPRINT_VERSION } from "../contracts/version.ts";

/** The advisory severities, from information to critical; a budget allows each and a total. */
export const FOOTPRINT_SEVERITIES: readonly DependencyFootprintSeverity[] = ["info", "low", "moderate", "high", "critical"];

/** The severity buckets a report counts and a budget allows, plus their total. */
export const FOOTPRINT_BUCKETS: readonly (DependencyFootprintSeverity | "total")[] = [...FOOTPRINT_SEVERITIES, "total"];

/** Keys a report may carry; anything else is refused. */
const REPORT_KEYS = ["audit", "pack", "version"] as const;
/** Keys an audit may carry. */
const AUDIT_KEYS = ["advisories", "counts"] as const;
/** Keys an advisory may carry. */
const ADVISORY_KEYS = ["direct", "name", "range", "severity", "via"] as const;
/** Keys a pack may carry. */
const PACK_KEYS = ["bytes", "files", "groups", "unpackedBytes"] as const;
/** Keys a group may carry. */
const GROUP_KEYS = ["bytes", "files", "path"] as const;
/** Keys a budget may carry; the two prose keys are optional and never read by the check. */
const BUDGET_KEYS = ["audit", "method", "note", "pack"] as const;
/** Keys an audit budget may carry. */
const AUDIT_BUDGET_KEYS = ["max"] as const;
/** Keys a pack budget may carry. */
const PACK_BUDGET_KEYS = ["allowed", "groupMaxFiles", "maxBytes", "maxFiles", "maxUnpackedBytes", "required"] as const;

/** True for a plain object, not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a whole number of at least zero. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** True for a non-empty string that is one relative, `/`-separated entry with no `..` segment. */
function isEntryPath(value: unknown): value is string {
  if (typeof value !== "string" || value === "") return false;
  return value === "(root)" || value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".." && segment !== "(root)");
}

/** A problem at `path`. */
function problem(path: string, code: string, message: string): DependencyFootprintProblem {
  return { path, code, message };
}

/** Refuses every key `value` holds that `allowed` does not name, in code-point order. */
function unknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  base: string,
  problems: DependencyFootprintProblem[],
  format: string,
): void {
  for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!allowed.includes(key)) {
      problems.push(problem(`${base}/${key}`, `${format}.unknown-key`, `Unknown field \`${key}\`; remove it or use a field version ${DEPENDENCY_FOOTPRINT_VERSION} names.`));
    }
  }
}

/** One advisory: its package, severity, range, whether it is direct, and the chain it reaches the tree through. */
function advisoryOf(value: unknown, path: string, problems: DependencyFootprintProblem[]): DependencyFootprintAdvisory | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "footprint.advisory", "An advisory must be an object with `name`, `severity`, `range`, `direct`, and `via`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, ADVISORY_KEYS, path, problems, "footprint");
  if (typeof value["name"] !== "string" || value["name"] === "") problems.push(problem(`${path}/name`, "footprint.advisory", "Name the affected package."));
  if (!FOOTPRINT_SEVERITIES.includes(value["severity"] as DependencyFootprintSeverity)) {
    problems.push(problem(`${path}/severity`, "footprint.advisory", `Write severity as one of ${FOOTPRINT_SEVERITIES.join(", ")}.`));
  }
  if (typeof value["range"] !== "string" || value["range"] === "") problems.push(problem(`${path}/range`, "footprint.advisory", "Write the vulnerable version range, such as `< 3.5.0`."));
  if (typeof value["direct"] !== "boolean") problems.push(problem(`${path}/direct`, "footprint.advisory", "Write `direct` as true or false."));
  if (!Array.isArray(value["via"]) || !value["via"].every((name) => typeof name === "string" && name !== "")) {
    problems.push(problem(`${path}/via`, "footprint.advisory", "Write `via` as the non-empty package names the advisory reaches the tree through."));
  }
  if (problems.length !== before) return undefined;
  return {
    name: value["name"] as string,
    severity: value["severity"] as DependencyFootprintSeverity,
    range: value["range"] as string,
    direct: value["direct"] as boolean,
    via: [...(value["via"] as string[])],
  };
}

/** One group: its path, file count, and bytes. */
function groupOf(value: unknown, path: string, problems: DependencyFootprintProblem[]): DependencyFootprintGroup | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "footprint.group", "A group must be an object with `path`, `files`, and `bytes`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, GROUP_KEYS, path, problems, "footprint");
  if (!isEntryPath(value["path"])) problems.push(problem(`${path}/path`, "footprint.group", "Write the group's path as one top-level entry, or `(root)`."));
  if (!isCount(value["files"])) problems.push(problem(`${path}/files`, "footprint.group", "Write `files` as a whole number of at least 0."));
  if (!isCount(value["bytes"])) problems.push(problem(`${path}/bytes`, "footprint.group", "Write `bytes` as a whole number of at least 0."));
  if (problems.length !== before) return undefined;
  return { path: value["path"] as string, files: value["files"] as number, bytes: value["bytes"] as number };
}

/** One audit: counts by severity and the advisories themselves. */
function auditOf(value: unknown, path: string, problems: DependencyFootprintProblem[]): DependencyFootprintAudit | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "footprint.audit", "An audit must be an object with `counts` and `advisories`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, AUDIT_KEYS, path, problems, "footprint");
  const counts = value["counts"];
  if (!isRecord(counts)) {
    problems.push(problem(`${path}/counts`, "footprint.audit", "Write `counts` as an object of whole numbers keyed by severity and `total`."));
  } else {
    unknownKeys(counts, FOOTPRINT_BUCKETS, `${path}/counts`, problems, "footprint");
    for (const bucket of FOOTPRINT_BUCKETS) {
      if (!isCount(counts[bucket])) problems.push(problem(`${path}/counts/${bucket}`, "footprint.count", `Write \`${bucket}\` as a whole number of at least 0.`));
    }
  }
  const advisories = value["advisories"];
  if (!Array.isArray(advisories)) {
    problems.push(problem(`${path}/advisories`, "footprint.audit", "Write `advisories` as a list."));
  } else {
    advisories.forEach((advisory, index) => advisoryOf(advisory, `${path}/advisories/${index}`, problems));
  }
  if (problems.length !== before) return undefined;
  const typedCounts = counts as Record<string, number>;
  return {
    counts: {
      info: typedCounts["info"] as number,
      low: typedCounts["low"] as number,
      moderate: typedCounts["moderate"] as number,
      high: typedCounts["high"] as number,
      critical: typedCounts["critical"] as number,
      total: typedCounts["total"] as number,
    },
    advisories: (advisories as DependencyFootprintAdvisory[]).map((advisory) => ({ ...advisory, via: [...advisory.via] })),
  };
}

/** One pack: its file and byte counts and its groups. */
function packOf(value: unknown, path: string, problems: DependencyFootprintProblem[]): DependencyFootprintPack | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "footprint.pack", "A pack must be an object with `files`, `bytes`, `unpackedBytes`, and `groups`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, PACK_KEYS, path, problems, "footprint");
  for (const field of ["files", "bytes", "unpackedBytes"] as const) {
    if (!isCount(value[field])) problems.push(problem(`${path}/${field}`, "footprint.count", `Write \`${field}\` as a whole number of at least 0.`));
  }
  const groups = value["groups"];
  if (!Array.isArray(groups)) {
    problems.push(problem(`${path}/groups`, "footprint.pack", "Write `groups` as a list."));
  } else {
    groups.forEach((group, index) => groupOf(group, `${path}/groups/${index}`, problems));
  }
  if (problems.length !== before) return undefined;
  return {
    files: value["files"] as number,
    bytes: value["bytes"] as number,
    unpackedBytes: value["unpackedBytes"] as number,
    groups: groups as DependencyFootprintGroup[],
  };
}

/**
 * Reads a serialized footprint. Every problem is reported before deciding, and any problem stops the report, because a
 * report over a guessed shape is not the one a consumer reads. The version field must be this one.
 */
export function readDependencyFootprint(value: unknown): DependencyFootprintReportResult {
  if (!isRecord(value)) return { problems: [problem("", "footprint.type", "Supply the report as a JSON object.")] };

  const problems: DependencyFootprintProblem[] = [];
  unknownKeys(value, REPORT_KEYS, "", problems, "footprint");
  if (value["version"] !== DEPENDENCY_FOOTPRINT_VERSION) {
    problems.push(problem("/version", "footprint.version", `Set version to ${DEPENDENCY_FOOTPRINT_VERSION}; this release reads no other version.`));
  }
  auditOf(value["audit"], "/audit", problems);
  packOf(value["pack"], "/pack", problems);

  if (problems.length > 0) return { problems: ordered(problems) };
  return { report: value as unknown as DependencyFootprintReport, problems: [] };
}

/** The audit budget: an allowance per severity and for the total. */
function auditBudgetOf(value: unknown, path: string, problems: DependencyFootprintProblem[]): void {
  if (!isRecord(value)) {
    problems.push(problem(path, "footprint.audit-budget", "Write `audit` as an object with `max`."));
    return;
  }
  unknownKeys(value, AUDIT_BUDGET_KEYS, path, problems, "footprint");
  const max = value["max"];
  if (!isRecord(max)) {
    problems.push(problem(`${path}/max`, "footprint.audit-budget", "Write `max` as an object of whole numbers keyed by severity and `total`."));
    return;
  }
  unknownKeys(max, FOOTPRINT_BUCKETS, `${path}/max`, problems, "footprint");
  for (const bucket of FOOTPRINT_BUCKETS) {
    if (!isCount(max[bucket])) problems.push(problem(`${path}/max/${bucket}`, "footprint.budget", `Write \`${bucket}\` as a whole number of at least 0.`));
  }
}

/** The pack budget: file and byte limits, plus the entries the package must and may carry. */
function packBudgetOf(value: unknown, path: string, problems: DependencyFootprintProblem[]): void {
  if (!isRecord(value)) {
    problems.push(problem(path, "footprint.pack-budget", "Write `pack` as an object with `maxFiles`, `maxBytes`, `maxUnpackedBytes`, `required`, and `allowed`."));
    return;
  }
  unknownKeys(value, PACK_BUDGET_KEYS, path, problems, "footprint");
  for (const field of ["maxFiles", "maxBytes", "maxUnpackedBytes"] as const) {
    if (!isCount(value[field])) problems.push(problem(`${path}/${field}`, "footprint.budget", `Write \`${field}\` as a whole number of at least 0.`));
  }
  for (const field of ["required", "allowed"] as const) {
    const entries = value[field];
    if (!Array.isArray(entries) || !entries.every(isEntryPath)) {
      problems.push(problem(`${path}/${field}`, "footprint.budget", `Write \`${field}\` as a list of top-level entry paths.`));
    }
  }
  if (value["groupMaxFiles"] !== undefined) {
    const groups = value["groupMaxFiles"];
    if (!isRecord(groups)) {
      problems.push(problem(`${path}/groupMaxFiles`, "footprint.budget", "Write `groupMaxFiles` as an object of whole numbers keyed by entry path."));
    } else {
      for (const key of Object.keys(groups).sort()) {
        if (!isEntryPath(key)) problems.push(problem(`${path}/groupMaxFiles/${key}`, "footprint.budget", "Key `groupMaxFiles` by a top-level entry path."));
        else if (!isCount(groups[key])) problems.push(problem(`${path}/groupMaxFiles/${key}`, "footprint.budget", "Write each group limit as a whole number of at least 0."));
      }
    }
  }
}

/**
 * Reads a serialized budget. Every problem is reported before deciding, and a problem means no budget, so the gate never
 * enforces a limit it could not read.
 */
export function readDependencyFootprintBudget(value: unknown): DependencyFootprintBudgetResult {
  if (!isRecord(value)) return { problems: [problem("", "footprint.type", "Supply the budget as a JSON object.")] };

  const problems: DependencyFootprintProblem[] = [];
  unknownKeys(value, BUDGET_KEYS, "", problems, "footprint");
  auditBudgetOf(value["audit"], "/audit", problems);
  packBudgetOf(value["pack"], "/pack", problems);

  if (problems.length > 0) return { problems: ordered(problems) };
  return { budget: value as unknown as DependencyFootprintBudget, problems: [] };
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function ordered(problems: readonly DependencyFootprintProblem[]): DependencyFootprintProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/** Every finding, in path then code order. */
function orderedFindings(findings: readonly DependencyFootprintFinding[]): DependencyFootprintFinding[] {
  return [...findings].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/**
 * Rolls `npm audit --json` into the audit half of the report: the counts from its metadata and one entry per affected
 * package, sorted by name then range so two runs of the same tree agree. The command's own exit code is ignored here; a
 * tree with an advisory is a report, not an error.
 */
export function auditFromNpm(value: unknown): DependencyFootprintAudit {
  const document = isRecord(value) ? value : {};
  const metadata = isRecord(document["metadata"]) ? document["metadata"] : {};
  const reported = isRecord(metadata["vulnerabilities"]) ? metadata["vulnerabilities"] : {};
  const vulnerabilities = isRecord(document["vulnerabilities"]) ? document["vulnerabilities"] : {};

  const advisories: DependencyFootprintAdvisory[] = [];
  for (const [name, raw] of Object.entries(vulnerabilities)) {
    if (!isRecord(raw)) continue;
    advisories.push({
      name: typeof raw["name"] === "string" ? raw["name"] : name,
      severity: (FOOTPRINT_SEVERITIES as readonly string[]).includes(raw["severity"] as string) ? (raw["severity"] as DependencyFootprintSeverity) : "info",
      range: typeof raw["range"] === "string" ? raw["range"] : "",
      direct: raw["isDirect"] === true,
      via: Array.isArray(raw["via"]) ? raw["via"].filter((entry): entry is string => typeof entry === "string") : [],
    });
  }
  advisories.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.range < b.range ? -1 : a.range > b.range ? 1 : 0));

  const counts = {
    info: countOf(reported["info"]),
    low: countOf(reported["low"]),
    moderate: countOf(reported["moderate"]),
    high: countOf(reported["high"]),
    critical: countOf(reported["critical"]),
    total: countOf(reported["total"]),
  };
  return { counts, advisories };
}

/** A whole non-negative count from a value npm reported, or zero when it is absent or not a count. */
function countOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * Rolls `npm pack --dry-run --json` into the pack half of the report: one entry per top-level path, sorted, so the
 * published set is observable from a handful of rows rather than the full file list. `npm pack` prints a one-element
 * array; a bare object is accepted too, so a saved single entry reads the same.
 */
export function packFromNpm(value: unknown): DependencyFootprintPack {
  const entry = Array.isArray(value) ? (value[0] as unknown) : value;
  const document = isRecord(entry) ? entry : {};
  const files = Array.isArray(document["files"]) ? document["files"] : [];

  const groups = new Map<string, DependencyFootprintGroup>();
  for (const file of files) {
    if (!isRecord(file) || typeof file["path"] !== "string") continue;
    const path = file["path"];
    const key = path.includes("/") ? path.slice(0, path.indexOf("/")) : "(root)";
    const bytes = typeof file["size"] === "number" && file["size"] >= 0 ? file["size"] : 0;
    const group = groups.get(key) ?? { path: key, files: 0, bytes: 0 };
    groups.set(key, { path: key, files: group.files + 1, bytes: group.bytes + bytes });
  }

  return {
    files: files.length,
    bytes: countOf(document["size"]),
    unpackedBytes: countOf(document["unpackedSize"]),
    groups: [...groups.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}

/**
 * Builds one footprint from the two npm documents the public entry points print, and reads it back through the same
 * reader a consumer uses, so a report the gate checks is exactly the shape version 1 names.
 */
export function footprintFromNpm(audit: unknown, pack: unknown): DependencyFootprintReportResult {
  return readDependencyFootprint({
    version: DEPENDENCY_FOOTPRINT_VERSION,
    audit: auditFromNpm(audit),
    pack: packFromNpm(pack),
  });
}

/** One finding at `path`. */
function finding(code: string, path: string, message: string): DependencyFootprintFinding {
  return { code, severity: "error", path, message };
}

/**
 * Checks one footprint against one budget. An advisory count above its allowance, a tarball over its file, packed, or
 * unpacked limit, a required entry that is missing, a group over its file cap, or a top-level entry the budget does not
 * allow is one finding with a stable code. An empty list means the footprint is within its budget.
 */
export function checkDependencyFootprint(report: DependencyFootprintReport, budget: DependencyFootprintBudget): DependencyFootprintCheckResult {
  const findings: DependencyFootprintFinding[] = [];

  for (const bucket of FOOTPRINT_BUCKETS) {
    const actual = report.audit.counts[bucket];
    const allowed = budget.audit.max[bucket];
    if (actual > allowed) {
      findings.push(finding("footprint.audit-count", `audit.counts.${bucket}`, `${actual} ${bucket} advisories, but the budget allows ${allowed}.`));
    }
  }

  const pack = report.pack;
  if (pack.files > budget.pack.maxFiles) {
    findings.push(finding("footprint.pack-files", "pack.files", `The tarball carries ${pack.files} files, but the budget allows ${budget.pack.maxFiles}.`));
  }
  if (pack.bytes > budget.pack.maxBytes) {
    findings.push(finding("footprint.pack-bytes", "pack.bytes", `The tarball is ${pack.bytes} bytes packed, but the budget allows ${budget.pack.maxBytes}.`));
  }
  if (pack.unpackedBytes > budget.pack.maxUnpackedBytes) {
    findings.push(finding("footprint.pack-unpacked-bytes", "pack.unpackedBytes", `The tarball is ${pack.unpackedBytes} bytes unpacked, but the budget allows ${budget.pack.maxUnpackedBytes}.`));
  }

  const present = new Set(pack.groups.map((group) => group.path));
  for (const entry of budget.pack.required) {
    if (!present.has(entry)) findings.push(finding("footprint.pack-missing", `pack.groups.${entry}`, `The tarball carries no ${entry} entry, and the budget requires it.`));
  }
  const allowed = new Set(budget.pack.allowed);
  for (const group of pack.groups) {
    if (!allowed.has(group.path)) findings.push(finding("footprint.pack-unexpected", `pack.groups.${group.path}`, `The tarball carries ${group.path}, which leaked into the package; the budget allows only ${budget.pack.allowed.join(", ")}.`));
  }
  const groupMaxFiles = budget.pack.groupMaxFiles ?? {};
  for (const group of pack.groups) {
    const cap = groupMaxFiles[group.path];
    if (cap !== undefined && group.files > cap) {
      findings.push(finding("footprint.pack-group-files", `pack.groups.${group.path}.files`, `${group.path} carries ${group.files} files, but the budget allows ${cap}.`));
    }
  }

  return { findings: orderedFindings(findings) };
}
