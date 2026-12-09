/**
 * The Low-Touch Upgrades runtime (`0213-upgrade-simplification`, #2250): it reads the Mizzen version a site pins in its
 * `package.json`, compares it with the version running, and rolls the answer into the versioned `UpgradeReport` that
 * `mizzen doctor` reports and includes in its JSON output.
 *
 * An upgrade is low-touch when the engine tells the reader exactly what to do and where. The report names the version
 * the site starts at, the version it ends at, one step per area, and every positioned finding. A site that is current
 * says `none` for every area and reports no finding; a site that is behind has one `required` package step and one
 * `upgrade.package-behind` warning at the dependency line; a site that pins something this version cannot read is
 * refused with `upgrade.package-unparseable`, so an unknown input is an error rather than a guess.
 *
 * Everything here is offline and deterministic: it reads one file, sorts every list, and never reads a clock, a network,
 * or an unordered map. The reader validates a saved report and returns either the report or every reason it was
 * refused, never both.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  UpgradeDiagnostic,
  UpgradeParseResult,
  UpgradeProblem,
  UpgradeReport,
  UpgradeScope,
  UpgradeStatus,
  UpgradeStep,
  UpgradeVersion,
} from "../contracts/upgrade-report.ts";
import { UPGRADE_REPORT_VERSION } from "../contracts/version.ts";
import type { SourcePos } from "../contracts/source.ts";
import { version } from "../index.ts";

/** The package a site pins to describe the engine it builds with. */
export const UPGRADE_DEPENDENCY = "@velella/mizzen";

/** Every area an upgrade can touch, in the order a report lists them. */
export const UPGRADE_SCOPES: readonly UpgradeScope[] = ["package", "config", "content", "theme", "outputs", "contracts"];

/** The statuses a report may carry. */
const STATUSES: ReadonlySet<string> = new Set(["current", "upgrade", "unknown"]);

/** The statuses a step may carry. */
const STEP_STATUSES: ReadonlySet<string> = new Set(["required", "optional", "none"]);

/** The sources a version may name. */
const SOURCES: ReadonlySet<string> = new Set(["package.json", "engine", "none"]);

/** The severities a diagnostic may carry. */
const SEVERITIES: ReadonlySet<string> = new Set(["error", "warning", "info"]);

/** A stable upgrade code: `upgrade.` and lowercase dash-joined words. */
const CODE = /^upgrade\.[a-z]+(?:-[a-z]+)*$/;

/** A version the report accepts: three whole numbers, with the range prefixes npm allows stripped. */
const VERSION = /^\d+\.\d+\.\d+$/;

/** Compares strings by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The `major.minor.patch` parts of a version, or `undefined` when the value names no version this contract reads. */
export function versionParts(value: string): readonly [number, number, number] | undefined {
  const stripped = value.trim().replace(/^[\s^~<>=v]+/, "").trim();
  if (!VERSION.test(stripped)) return undefined;
  const [major, minor, patch] = stripped.split(".").map(Number);
  return [major!, minor!, patch!];
}

/** Compares two versions by major, then minor, then patch. Both must already parse. */
export function compareUpgradeVersions(a: string, b: string): number {
  const left = versionParts(a)!;
  const right = versionParts(b)!;
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** The position of the version value in `package.json`, or one pointing at the file when the line cannot be found. */
function versionPosition(text: string, range: string): SourcePos {
  const at = text.indexOf(`"${range}"`);
  if (at < 0) return { file: "package.json", line: 1, column: 1, endLine: 1, endColumn: 1 };
  const before = text.slice(0, at);
  const line = before.split("\n").length;
  const column = at - before.lastIndexOf("\n");
  return { file: "package.json", line, column, endLine: line, endColumn: column + range.length };
}

/** What reading a site's declared version found. */
interface Declaration {
  /** The version the site pins, when it parses. */
  readonly version?: string;
  /** Where the declaration is, when the site declares one. */
  readonly pos?: SourcePos;
  /** The finding that says why the declaration could not be read, when it could not. */
  readonly problem?: UpgradeDiagnostic;
}

/** Reads the range `@velella/mizzen` declares in a site's `package.json`, without assuming it is semver. */
async function readDeclaration(root: string): Promise<Declaration> {
  const file = join(root, "package.json");
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return {};
  }
  const pattern = new RegExp(`"${UPGRADE_DEPENDENCY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:\\s*"([^"]*)"`);
  const match = pattern.exec(text);
  if (match === null) {
    // The file exists but does not pin the engine, or pins it with a value that is not a string.
    const key = text.indexOf(`"${UPGRADE_DEPENDENCY}"`);
    if (key < 0) return {};
    return {
      pos: versionPosition(text, UPGRADE_DEPENDENCY),
      problem: {
        code: "upgrade.package-unparseable",
        severity: "error",
        message: `package.json declares ${UPGRADE_DEPENDENCY} with a value that is not a string version.`,
        help: `Write ${UPGRADE_DEPENDENCY} as a version range such as "^${version}".`,
        pos: versionPosition(text, UPGRADE_DEPENDENCY),
      },
    };
  }
  const range = match[1]!;
  const pos = versionPosition(text, range);
  if (versionParts(range) === undefined) {
    return {
      pos,
      problem: {
        code: "upgrade.package-unparseable",
        severity: "error",
        message: `package.json pins ${UPGRADE_DEPENDENCY} at "${range}", which is not a version this release reads.`,
        help: `Pin a released version such as "^${version}".`,
        pos,
      },
    };
  }
  return { version: range.trim().replace(/^[\s^~<>=v]+/, ""), pos };
}

/** One step per area, with the default detail a release records when the area needs nothing. */
function defaultStep(scope: Exclude<UpgradeScope, "package">, target: string): UpgradeStep {
  const detail: Record<Exclude<UpgradeScope, "package">, string> = {
    config: `${target} records no required config change; the running engine reads mizzen.yml unchanged.`,
    content: `${target} records no required content change; existing pages build unchanged.`,
    theme: `${target} records no required theme change; the theme stays as it is.`,
    outputs: `${target} records no required output change; every output writes the same files.`,
    contracts: `${target} records no required contract change; the package exports are unchanged.`,
  };
  return { code: `upgrade.${scope}`, scope, status: "none", detail: detail[scope] };
}

/**
 * Builds one report from a declared version and the version it is measured against. Exported so a caller can pin both
 * sides: the site's `package.json` supplies the first, the running engine the second.
 */
export function buildUpgradeReport(input: {
  readonly from: string;
  readonly to: string;
  readonly pos?: SourcePos;
  readonly problem?: UpgradeDiagnostic;
}): UpgradeReport {
  const to: UpgradeVersion = { version: input.to, source: "engine" };
  const from: UpgradeVersion = { version: input.from, source: "package.json", ...(input.pos === undefined ? {} : { pos: input.pos }) };

  if (input.problem !== undefined) {
    return {
      version: UPGRADE_REPORT_VERSION,
      from,
      to,
      status: "unknown",
      steps: UPGRADE_SCOPES.map((scope) =>
        scope === "package"
          ? { code: "upgrade.package", scope, status: "required", detail: "Fix the declared version before an upgrade can be reviewed.", ...(input.pos === undefined ? {} : { pos: input.pos }) }
          : defaultStep(scope, input.to),
      ),
      diagnostics: [input.problem],
    };
  }

  const order = compareUpgradeVersions(input.from, input.to);
  const status: UpgradeStatus = order === 0 ? "current" : "upgrade";
  const diagnostics: UpgradeDiagnostic[] = [];
  let packageStep: UpgradeStep;
  if (order === 0) {
    packageStep = {
      code: "upgrade.package",
      scope: "package",
      status: "none",
      detail: `The site pins @velella/mizzen ${input.from}, the running engine.`,
      ...(input.pos === undefined ? {} : { pos: input.pos }),
    };
  } else if (order < 0) {
    packageStep = {
      code: "upgrade.package",
      scope: "package",
      status: "required",
      detail: `Upgrade @velella/mizzen from ${input.from} to ${input.to}.`,
      ...(input.pos === undefined ? {} : { pos: input.pos }),
    };
    diagnostics.push({
      code: "upgrade.package-behind",
      severity: "warning",
      message: `The site pins @velella/mizzen ${input.from}, older than the running engine ${input.to}.`,
      help: `Install @velella/mizzen@${input.to}, then run \`mizzen doctor\` again.`,
      ...(input.pos === undefined ? {} : { pos: input.pos }),
    });
  } else {
    packageStep = {
      code: "upgrade.package",
      scope: "package",
      status: "required",
      detail: `The site pins @velella/mizzen ${input.from}, newer than the running engine ${input.to}; install ${input.to} before building.`,
      ...(input.pos === undefined ? {} : { pos: input.pos }),
    };
    diagnostics.push({
      code: "upgrade.package-ahead",
      severity: "warning",
      message: `The site pins @velella/mizzen ${input.from}, newer than the running engine ${input.to}.`,
      help: `Install @velella/mizzen@${input.to}, the version this engine publishes.`,
      ...(input.pos === undefined ? {} : { pos: input.pos }),
    });
  }

  return {
    version: UPGRADE_REPORT_VERSION,
    from,
    to,
    status,
    steps: [packageStep, ...UPGRADE_SCOPES.filter((scope) => scope !== "package").map((scope) => defaultStep(scope, input.to))],
    diagnostics,
  };
}

/** A report for a site that pins no version: every area is `none`, and no finding is raised. */
function undeclaredReport(to: string): UpgradeReport {
  return {
    version: UPGRADE_REPORT_VERSION,
    from: { version: "", source: "none" },
    to: { version: to, source: "engine" },
    status: "unknown",
    steps: [
      {
        code: "upgrade.package",
        scope: "package",
        status: "optional",
        detail: `Declare ${UPGRADE_DEPENDENCY} in package.json so the upgrade can be reviewed.`,
      },
      ...UPGRADE_SCOPES.filter((scope) => scope !== "package").map((scope) => defaultStep(scope, to)),
    ],
    diagnostics: [],
  };
}

/** Options of {@link upgradeReport}. */
export interface UpgradeReportOptions {
  /** The site root whose `package.json` declares the version. */
  readonly root: string;
  /** The version to measure against. Default: the running engine's version. */
  readonly to?: string;
}

/**
 * Reads the site's declared version and builds its report. A site with no `package.json`, or one that does not pin the
 * engine, gets a report whose status is `unknown` and whose only finding is none; a declaration this release cannot
 * read gets one `upgrade.package-unparseable` error at its own line.
 */
export async function upgradeReport(options: UpgradeReportOptions): Promise<UpgradeReport> {
  const to = options.to ?? version;
  const declared = await readDeclaration(options.root);
  if (declared.problem !== undefined) {
    return buildUpgradeReport({ from: declared.version ?? "", to, ...(declared.pos === undefined ? {} : { pos: declared.pos }), problem: declared.problem });
  }
  if (declared.version === undefined) return undeclaredReport(to);
  return buildUpgradeReport({ from: declared.version, to, ...(declared.pos === undefined ? {} : { pos: declared.pos }) });
}

/** True when a report names a site version, so `mizzen doctor` can include it in its JSON. */
export function upgradeReportIsDeclared(report: UpgradeReport | undefined): report is UpgradeReport {
  return report !== undefined && report.from.source === "package.json";
}

/** One version as JSON, optional fields left out so the serialized bytes are stable. */
function versionJson(entry: UpgradeVersion): Record<string, unknown> {
  return {
    version: entry.version,
    source: entry.source,
    ...(entry.pos === undefined ? {} : { pos: posJson(entry.pos) }),
  };
}

/** One position as JSON. */
function posJson(pos: SourcePos): Record<string, unknown> {
  return { file: pos.file, line: pos.line, column: pos.column, endLine: pos.endLine, endColumn: pos.endColumn };
}

/** The steps in canonical scope order, so a report never depends on the order it was built in. */
function orderedSteps(steps: readonly UpgradeStep[]): UpgradeStep[] {
  const byScope = new Map(steps.map((step) => [step.scope, step]));
  return UPGRADE_SCOPES.map((scope) => byScope.get(scope)).filter((step): step is UpgradeStep => step !== undefined);
}

/** The diagnostics in canonical order: code, then file, then line, then column. */
function orderedDiagnostics(diagnostics: readonly UpgradeDiagnostic[]): UpgradeDiagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      byCodePoint(a.code, b.code) ||
      byCodePoint(a.pos?.file ?? "", b.pos?.file ?? "") ||
      (a.pos?.line ?? 0) - (b.pos?.line ?? 0) ||
      (a.pos?.column ?? 0) - (b.pos?.column ?? 0) ||
      byCodePoint(a.message, b.message),
  );
}

/** One diagnostic as JSON, optional fields left out. */
function diagnosticJson(entry: UpgradeDiagnostic): Record<string, unknown> {
  return {
    code: entry.code,
    severity: entry.severity,
    message: entry.message,
    ...(entry.help === undefined ? {} : { help: entry.help }),
    ...(entry.pos === undefined ? {} : { pos: posJson(entry.pos) }),
  };
}

/**
 * The report as JSON with a trailing newline. The steps and diagnostics are written in canonical order, so two reports
 * of the same site serialize byte-identical documents.
 */
export function serializeUpgradeReport(report: UpgradeReport): string {
  return `${JSON.stringify(
    {
      version: UPGRADE_REPORT_VERSION,
      from: versionJson(report.from),
      to: versionJson(report.to),
      status: report.status,
      steps: orderedSteps(report.steps).map((step) => ({
        code: step.code,
        scope: step.scope,
        status: step.status,
        detail: step.detail,
        ...(step.pos === undefined ? {} : { pos: posJson(step.pos) }),
      })),
      diagnostics: orderedDiagnostics(report.diagnostics).map(diagnosticJson),
    },
    null,
    2,
  )}\n`;
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const REPORT_KEYS = ["version", "from", "to", "status", "steps", "diagnostics"] as const;
const VERSION_KEYS = ["version", "source", "pos"] as const;
const STEP_KEYS = ["code", "scope", "status", "detail", "pos"] as const;
const DIAGNOSTIC_KEYS = ["code", "severity", "message", "help", "pos"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): UpgradeProblem {
  return { path, code, message };
}

/** True for a source position a report may carry: five fields, with the end not before the start. */
function isPos(value: unknown): value is SourcePos {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"] as const;
  if (Object.keys(value).some((key) => !(keys as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "") return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** Validates one version side at `path`. */
function versionProblems(value: unknown, path: string, side: "from" | "to"): UpgradeProblem[] {
  if (!isRecord(value)) return [problem(path, "upgrade-report.type", `Write ${side} as { version, source }.`)];
  const problems: UpgradeProblem[] = [];
  if (Object.keys(value).some((key) => !(VERSION_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "upgrade-report.unknown-key", `A version names only version, source, and pos.`));
  }
  if (typeof value["version"] !== "string") {
    problems.push(problem(`${path}/version`, "upgrade-report.type", "Write version as a string."));
  } else if (value["version"] !== "" && versionParts(value["version"]) === undefined) {
    problems.push(problem(`${path}/version`, "upgrade-report.version", "Write version as major.minor.patch."));
  } else if (side === "to" && value["version"] === "") {
    problems.push(problem(`${path}/version`, "upgrade-report.version", "Write the engine version this report ends at."));
  }
  if (typeof value["source"] !== "string" || !SOURCES.has(value["source"])) {
    problems.push(problem(`${path}/source`, "upgrade-report.source", "Write source as package.json, engine, or none."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "upgrade-report.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  return problems;
}

/** Validates one step at `path`. */
function stepProblems(value: unknown, path: string): UpgradeProblem[] {
  if (!isRecord(value)) return [problem(path, "upgrade-report.type", "Write every step as { code, scope, status, detail }.")];
  const problems: UpgradeProblem[] = [];
  if (Object.keys(value).some((key) => !(STEP_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "upgrade-report.unknown-key", "A step names only code, scope, status, detail, and pos."));
  }
  if (typeof value["code"] !== "string" || !CODE.test(value["code"])) {
    problems.push(problem(`${path}/code`, "upgrade-report.code", "Write code as upgrade. and lowercase dash-joined words."));
  }
  if (typeof value["scope"] !== "string" || !(UPGRADE_SCOPES as readonly string[]).includes(value["scope"])) {
    problems.push(problem(`${path}/scope`, "upgrade-report.scope", `Write scope as one of ${UPGRADE_SCOPES.join(", ")}.`));
  }
  if (typeof value["status"] !== "string" || !STEP_STATUSES.has(value["status"])) {
    problems.push(problem(`${path}/status`, "upgrade-report.status", "Write status as required, optional, or none."));
  }
  if (typeof value["detail"] !== "string" || value["detail"].trim() === "") {
    problems.push(problem(`${path}/detail`, "upgrade-report.type", "Write detail as a non-empty sentence."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "upgrade-report.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  return problems;
}

/** Validates one diagnostic at `path`. */
function diagnosticProblems(value: unknown, path: string): UpgradeProblem[] {
  if (!isRecord(value)) return [problem(path, "upgrade-report.type", "Write every diagnostic as { code, severity, message }.")];
  const problems: UpgradeProblem[] = [];
  if (Object.keys(value).some((key) => !(DIAGNOSTIC_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "upgrade-report.unknown-key", "A diagnostic names only code, severity, message, help, and pos."));
  }
  if (typeof value["code"] !== "string" || !CODE.test(value["code"])) {
    problems.push(problem(`${path}/code`, "upgrade-report.code", "Write code as upgrade. and lowercase dash-joined words."));
  }
  if (typeof value["severity"] !== "string" || !SEVERITIES.has(value["severity"])) {
    problems.push(problem(`${path}/severity`, "upgrade-report.severity", "Write severity as error, warning, or info."));
  }
  if (typeof value["message"] !== "string" || value["message"].trim() === "") {
    problems.push(problem(`${path}/message`, "upgrade-report.type", "Write message as a non-empty sentence."));
  }
  if (value["help"] !== undefined && (typeof value["help"] !== "string" || value["help"].trim() === "")) {
    problems.push(problem(`${path}/help`, "upgrade-report.type", "Write help as a non-empty sentence, or leave it out."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "upgrade-report.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly UpgradeProblem[]): UpgradeProblem[] {
  return [...problems].sort(
    (a, b) =>
      byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message),
  );
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level key, a wrong version,
 * an unknown source, scope, step status, or severity, a step that is missing, duplicated, or out of place, and a status
 * that disagrees with the two versions. A site that pins a range this contract cannot read is refused rather than
 * mapped to a guess.
 */
export function parseUpgradeReport(value: unknown): UpgradeParseResult {
  if (!isRecord(value)) return { problems: [problem("", "upgrade-report.type", "Supply the report as a JSON object.")] };

  const problems: UpgradeProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "upgrade-report.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== UPGRADE_REPORT_VERSION) {
    problems.push(problem("/version", "upgrade-report.version", `Set version to ${UPGRADE_REPORT_VERSION}; this release reads no other version.`));
  }
  problems.push(...versionProblems(value["from"], "/from", "from"));
  problems.push(...versionProblems(value["to"], "/to", "to"));
  if (typeof value["status"] !== "string" || !STATUSES.has(value["status"])) {
    problems.push(problem("/status", "upgrade-report.status", "Write status as current, upgrade, or unknown."));
  }

  const steps = value["steps"];
  if (!Array.isArray(steps)) {
    problems.push(problem("/steps", "upgrade-report.type", "Write steps as a list."));
  } else {
    const stepIssues: UpgradeProblem[] = [];
    steps.forEach((entry, index) => stepIssues.push(...stepProblems(entry, `/steps/${index}`)));
    if (stepIssues.length === 0) {
      const scopes = steps.map((entry) => (entry as UpgradeStep).scope);
      if (new Set(scopes).size !== scopes.length) {
        stepIssues.push(problem("/steps", "upgrade-report.duplicate-step", "Name each scope once; a scope appears twice."));
      }
      for (const scope of UPGRADE_SCOPES) {
        if (!scopes.includes(scope)) stepIssues.push(problem("/steps", "upgrade-report.missing-step", `List the ${scope} step; the report names every scope.`));
      }
    }
    problems.push(...stepIssues);
  }

  const diagnostics = value["diagnostics"];
  if (!Array.isArray(diagnostics)) {
    problems.push(problem("/diagnostics", "upgrade-report.type", "Write diagnostics as a list."));
  } else {
    diagnostics.forEach((entry, index) => problems.push(...diagnosticProblems(entry, `/diagnostics/${index}`)));
  }

  if (problems.length === 0) {
    const from = value["from"] as UpgradeVersion;
    const to = value["to"] as UpgradeVersion;
    const status = value["status"] as UpgradeStatus;
    if (from.source === "none" && from.version !== "") {
      problems.push(problem("/from/version", "upgrade-report.version", "Leave version empty when from.source is none."));
    } else if (status === "unknown" && from.version !== "") {
      problems.push(problem("/status", "upgrade-report.status", "Write status unknown only when from names no version."));
    } else if (status !== "unknown" && from.version === "") {
      problems.push(problem("/status", "upgrade-report.status", "Write status current or upgrade when from names a version."));
    } else if (status === "current" && compareUpgradeVersions(from.version, to.version) !== 0) {
      problems.push(problem("/status", "upgrade-report.status", "Write status current only when the two versions are equal."));
    } else if (status === "upgrade" && compareUpgradeVersions(from.version, to.version) === 0) {
      problems.push(problem("/status", "upgrade-report.status", "Write status upgrade only when the two versions differ."));
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  const report = value as unknown as UpgradeReport;
  return {
    report: {
      version: UPGRADE_REPORT_VERSION,
      from: report.from,
      to: report.to,
      status: report.status,
      steps: orderedSteps(report.steps),
      diagnostics: orderedDiagnostics(report.diagnostics),
    },
    problems: [],
  };
}

/** Reads a written report from `path`, or names why it is not one. */
export async function readUpgradeReport(path: string): Promise<UpgradeParseResult> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { problems: [problem("", "upgrade-report.unreadable", `Cannot read ${path}.`)] };
  }
  try {
    return parseUpgradeReport(JSON.parse(text));
  } catch {
    return { problems: [problem("", "upgrade-report.json", `${path} is not JSON.`)] };
  }
}
