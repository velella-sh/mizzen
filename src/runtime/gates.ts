/**
 * Read and check the Maintainability Gates documents (`0212-maintenance-gates`).
 *
 * `readMaintainabilityBudget` and `readMaintainabilityReport` read an untrusted document as data: every key must be one
 * version 1 names, every number must be a finite number in range, every path must be a package-relative, `/`-separated
 * entry, and every gate id must be one of the four this version owns. A refused document returns every problem and no
 * value, so a caller never gates on a limit or a result it could not read. `checkMaintainabilityReport` turns a report
 * into findings against a budget, and `reportOf` gathers each gate's findings into the one document the coverage command
 * writes. The readers are the one place the key set lives, so the gate, a test, and a consumer refuse the same document the
 * same way.
 */
import type {
  MaintainabilityBudget,
  MaintainabilityBudgetResult,
  MaintainabilityFinding,
  MaintainabilityGate,
  MaintainabilityGateId,
  MaintainabilityProblem,
  MaintainabilityReport,
  MaintainabilityReportResult,
} from "../contracts/gates.ts";
import { MAINTAINABILITY_GATES_VERSION } from "../contracts/version.ts";

/** The four gates, in the canonical order a report writes them. */
export const MAINTAINABILITY_GATE_ORDER: readonly MaintainabilityGateId[] = ["boundary", "complexity", "coverage", "dependencies"];

/** Keys a report may carry. */
const REPORT_KEYS = ["findings", "gates", "version"] as const;
/** Keys one gate may carry. */
const GATE_KEYS = ["findings", "id", "status"] as const;
/** Keys one finding may carry. */
const FINDING_KEYS = ["code", "gate", "line", "message", "path"] as const;
/** Keys a budget may carry; the two prose keys are optional and never read by the check. */
const BUDGET_KEYS = ["boundary", "complexity", "coverage", "dependencies", "method", "note", "version"] as const;
/** Keys a boundary budget may carry. */
const BOUNDARY_KEYS = ["allowedCycles", "allowedEdges", "allowedLeaks", "entryLayers"] as const;
/** Keys one allowed edge may carry. */
const EDGE_KEYS = ["from", "to"] as const;
/** Keys a complexity budget may carry. */
const COMPLEXITY_KEYS = ["exceptions", "maxDepth", "maxLines"] as const;
/** Keys one complexity exception may carry. */
const EXCEPTION_KEYS = ["depth", "lines"] as const;
/** Keys a coverage budget may carry. */
const COVERAGE_KEYS = ["exceptions", "minFileLines", "minLines", "minMeasuredLines", "minModuleLines"] as const;
/** Keys one coverage exception may carry. */
const COVERAGE_EXCEPTION_KEYS = ["lines"] as const;
/** Keys a dependencies budget may carry. */
const DEPENDENCIES_KEYS = ["runtime"] as const;

/** The statuses a gate may report. */
const STATUSES: readonly string[] = ["ok", "failed", "skipped"];

/** True for a plain object, not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a finite number of at least zero. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** True for a percentage in `[0, 100]`. */
function isPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

/** True for one package-relative, `/`-separated path with no empty, `.`, or `..` segment. */
function isRelativePath(value: unknown): value is string {
  if (typeof value !== "string" || value === "") return false;
  return value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** A problem at `path`. */
function problem(path: string, code: string, message: string): MaintainabilityProblem {
  return { path, code, message };
}

/** Refuses every key `value` holds that `allowed` does not name, in code-point order. */
function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], base: string, problems: MaintainabilityProblem[]): void {
  for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!allowed.includes(key)) {
      problems.push(problem(`${base}/${key}`, "maintenance.unknown-key", `Unknown field \`${key}\`; remove it or use a field version ${MAINTAINABILITY_GATES_VERSION} names.`));
    }
  }
}

/** One finding: its gate, code, path, optional line, and message. */
function findingOf(value: unknown, path: string, problems: MaintainabilityProblem[]): MaintainabilityFinding | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "maintenance.finding", "A finding must be an object with `gate`, `code`, `path`, and `message`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, FINDING_KEYS, path, problems);
  if (!MAINTAINABILITY_GATE_ORDER.includes(value["gate"] as MaintainabilityGateId)) {
    problems.push(problem(`${path}/gate`, "maintenance.finding", `Write \`gate\` as one of ${MAINTAINABILITY_GATE_ORDER.join(", ")}.`));
  }
  if (typeof value["code"] !== "string" || value["code"] === "") problems.push(problem(`${path}/code`, "maintenance.finding", "Write `code` as the finding's stable identifier."));
  if (typeof value["path"] !== "string" || value["path"] === "") problems.push(problem(`${path}/path`, "maintenance.finding", "Write `path` as where the finding sits."));
  if (value["line"] !== undefined && (!isCount(value["line"]) || !Number.isInteger(value["line"]) || value["line"] < 1)) {
    problems.push(problem(`${path}/line`, "maintenance.finding", "Write `line` as a whole line number of at least 1, or omit it."));
  }
  if (typeof value["message"] !== "string" || value["message"].trim() === "") problems.push(problem(`${path}/message`, "maintenance.finding", "Write `message` as one sentence."));
  if (problems.length !== before) return undefined;
  return {
    gate: value["gate"] as MaintainabilityGateId,
    code: value["code"] as string,
    path: value["path"] as string,
    ...(value["line"] === undefined ? {} : { line: value["line"] as number }),
    message: value["message"] as string,
  };
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function ordered(problems: readonly MaintainabilityProblem[]): MaintainabilityProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/** One gate: its id, status, and findings. */
function gateOf(value: unknown, path: string, problems: MaintainabilityProblem[]): MaintainabilityGate | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "maintenance.gate", "A gate must be an object with `id`, `status`, and `findings`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, GATE_KEYS, path, problems);
  if (!MAINTAINABILITY_GATE_ORDER.includes(value["id"] as MaintainabilityGateId)) {
    problems.push(problem(`${path}/id`, "maintenance.gate", `Write \`id\` as one of ${MAINTAINABILITY_GATE_ORDER.join(", ")}.`));
  }
  if (!STATUSES.includes(value["status"] as string)) problems.push(problem(`${path}/status`, "maintenance.gate", `Write \`status\` as one of ${STATUSES.join(", ")}.`));
  if (!Array.isArray(value["findings"])) {
    problems.push(problem(`${path}/findings`, "maintenance.gate", "Write `findings` as a list."));
  } else {
    value["findings"].forEach((finding, index) => findingOf(finding, `${path}/findings/${index}`, problems));
  }
  if (problems.length !== before) return undefined;
  return { id: value["id"] as MaintainabilityGateId, status: value["status"] as MaintainabilityGate["status"], findings: value["findings"] as MaintainabilityFinding[] };
}

/**
 * Reads a serialized report. Every problem is reported before deciding, and any problem stops the report, because a
 * report over a guessed shape is not the one a consumer reads. The version must be this one, and the gates must name each
 * gate exactly once, in canonical order, with the gathered findings agreeing with the gates.
 */
export function readMaintainabilityReport(value: unknown): MaintainabilityReportResult {
  if (!isRecord(value)) return { problems: [problem("", "maintenance.type", "Supply the report as a JSON object.")] };

  const problems: MaintainabilityProblem[] = [];
  unknownKeys(value, REPORT_KEYS, "", problems);
  if (value["version"] !== MAINTAINABILITY_GATES_VERSION) {
    problems.push(problem("/version", "maintenance.version", `Set version to ${MAINTAINABILITY_GATES_VERSION}; this release reads no other version.`));
  }
  const gates = value["gates"];
  const parsed: MaintainabilityGate[] = [];
  if (!Array.isArray(gates)) {
    problems.push(problem("/gates", "maintenance.report", "Write `gates` as a list."));
  } else {
    gates.forEach((gate, index) => {
      const read = gateOf(gate, `/gates/${index}`, problems);
      if (read !== undefined) parsed.push(read);
    });
    if (problems.length === 0) checkGateOrder(parsed, problems);
  }
  const findings = value["findings"];
  if (!Array.isArray(findings)) {
    problems.push(problem("/findings", "maintenance.report", "Write `findings` as a list."));
  } else {
    findings.forEach((finding, index) => findingOf(finding, `/findings/${index}`, problems));
    if (problems.length === 0) checkGathered(parsed, findings as MaintainabilityFinding[], problems);
  }

  if (problems.length > 0) return { problems: ordered(problems) };
  return { report: value as unknown as MaintainabilityReport, problems: [] };
}

/** Requires each gate once, in canonical order, and a status that matches its findings. */
function checkGateOrder(gates: readonly MaintainabilityGate[], problems: MaintainabilityProblem[]): void {
  if (gates.length !== MAINTAINABILITY_GATE_ORDER.length) {
    problems.push(problem("/gates", "maintenance.gate", `Write one gate each for ${MAINTAINABILITY_GATE_ORDER.join(", ")}.`));
    return;
  }
  for (const [index, id] of MAINTAINABILITY_GATE_ORDER.entries()) {
    const gate = gates[index]!;
    if (gate.id !== id) problems.push(problem(`/gates/${index}/id`, "maintenance.gate", `Gate ${index} must be \`${id}\`, in canonical order.`));
    const expected = gate.findings.length === 0 ? "ok" : "failed";
    if (gate.status !== "skipped" && gate.status !== expected) {
      problems.push(problem(`/gates/${index}/status`, "maintenance.gate", `Write \`status\` as \`${expected}\` for ${gate.findings.length} finding(s), or \`skipped\`.`));
    }
    if (gate.status === "skipped" && gate.findings.length > 0) {
      problems.push(problem(`/gates/${index}/status`, "maintenance.gate", "A skipped gate carries no findings."));
    }
  }
}

/** Requires the gathered findings to be every gate's findings, in gate then path then line then code order. */
function checkGathered(gates: readonly MaintainabilityGate[], findings: readonly MaintainabilityFinding[], problems: MaintainabilityProblem[]): void {
  const gathered = orderFindings(gates.flatMap((gate) => gate.findings));
  const same = findings.length === gathered.length && findings.every((finding, index) => sameFinding(finding, gathered[index]!));
  if (!same) problems.push(problem("/findings", "maintenance.gathered", "Write `findings` as every gate's findings gathered in canonical order."));
}

/** True when two findings name the same rule at the same place. */
function sameFinding(a: MaintainabilityFinding, b: MaintainabilityFinding): boolean {
  return a.gate === b.gate && a.code === b.code && a.path === b.path && (a.line ?? 0) === (b.line ?? 0);
}

/** Every finding, in gate then path then line then code order, so two reports of the same run agree. */
export function orderFindings(findings: readonly MaintainabilityFinding[]): MaintainabilityFinding[] {
  const rank = new Map<MaintainabilityGateId, number>(MAINTAINABILITY_GATE_ORDER.map((id, index) => [id, index]));
  return [...findings].sort(
    (a, b) =>
      (rank.get(a.gate) ?? 0) - (rank.get(b.gate) ?? 0) ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}

/** A list of `{ from, to }` edges, each a pair of package-relative paths. */
function edgeListOf(value: unknown, path: string, problems: MaintainabilityProblem[]): void {
  if (!Array.isArray(value)) {
    problems.push(problem(path, "maintenance.boundary-budget", "Write the recorded edges as a list."));
    return;
  }
  value.forEach((edge, index) => {
    if (!isRecord(edge) || !isRelativePath(edge["from"]) || !isRelativePath(edge["to"])) {
      problems.push(problem(`${path}/${index}`, "maintenance.boundary-budget", "Write each edge as an object with package-relative `from` and `to` paths."));
      return;
    }
    unknownKeys(edge, EDGE_KEYS, `${path}/${index}`, problems);
  });
}

/** A boundary budget: the entry layers, the recorded edges, and the allowed cycles. */
function boundaryOf(value: unknown, path: string, problems: MaintainabilityProblem[]): void {
  if (!isRecord(value)) {
    problems.push(problem(path, "maintenance.boundary-budget", "Write `boundary` as an object with `entryLayers`, `allowedEdges`, and `allowedCycles`."));
    return;
  }
  unknownKeys(value, BOUNDARY_KEYS, path, problems);
  const layers = value["entryLayers"];
  if (!Array.isArray(layers) || !layers.every(isRelativePath)) {
    problems.push(problem(`${path}/entryLayers`, "maintenance.boundary-budget", "Write `entryLayers` as a list of package-relative folder paths."));
  }
  const edges = value["allowedEdges"];
  edgeListOf(edges, `${path}/allowedEdges`, problems);
  edgeListOf(value["allowedLeaks"], `${path}/allowedLeaks`, problems);
  const cycles = value["allowedCycles"];
  if (!Array.isArray(cycles)) {
    problems.push(problem(`${path}/allowedCycles`, "maintenance.boundary-budget", "Write `allowedCycles` as a list of cycles."));
    return;
  }
  cycles.forEach((cycle, index) => {
    if (!Array.isArray(cycle) || cycle.length < 2 || !cycle.every(isRelativePath)) {
      problems.push(problem(`${path}/allowedCycles/${index}`, "maintenance.boundary-budget", "Write each cycle as at least two package-relative module paths."));
      return;
    }
    const sorted = [...cycle].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (cycle.some((entry, at) => entry !== sorted[at])) {
      problems.push(problem(`${path}/allowedCycles/${index}`, "maintenance.boundary-budget", "Write each cycle's modules in sorted order."));
    }
  });
}

/** A complexity budget: the defaults and the pinned exceptions. */
function complexityOf(value: unknown, path: string, problems: MaintainabilityProblem[]): void {
  if (!isRecord(value)) {
    problems.push(problem(path, "maintenance.complexity-budget", "Write `complexity` as an object with `maxLines`, `maxDepth`, and `exceptions`."));
    return;
  }
  unknownKeys(value, COMPLEXITY_KEYS, path, problems);
  for (const field of ["maxLines", "maxDepth"] as const) {
    if (!isCount(value[field]) || !Number.isInteger(value[field])) {
      problems.push(problem(`${path}/${field}`, "maintenance.complexity-budget", `Write \`${field}\` as a whole number of at least 0.`));
    }
  }
  const exceptions = value["exceptions"];
  if (!isRecord(exceptions)) {
    problems.push(problem(`${path}/exceptions`, "maintenance.complexity-budget", "Write `exceptions` as an object keyed by package-relative file path."));
    return;
  }
  for (const file of Object.keys(exceptions).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!isRelativePath(file)) {
      problems.push(problem(`${path}/exceptions/${file}`, "maintenance.complexity-budget", "Key `exceptions` by a package-relative file path."));
      continue;
    }
    const row = exceptions[file];
    if (!isRecord(row)) {
      problems.push(problem(`${path}/exceptions/${file}`, "maintenance.complexity-budget", "Write an exception as an object with `lines`, `depth`, or both."));
      continue;
    }
    unknownKeys(row, EXCEPTION_KEYS, `${path}/exceptions/${file}`, problems);
    if (Object.keys(row).length === 0) problems.push(problem(`${path}/exceptions/${file}`, "maintenance.complexity-budget", "Pin at least one of `lines` or `depth`."));
    for (const field of ["lines", "depth"] as const) {
      if (row[field] !== undefined && (!isCount(row[field]) || !Number.isInteger(row[field]))) {
        problems.push(problem(`${path}/exceptions/${file}/${field}`, "maintenance.complexity-budget", `Write \`${field}\` as a whole number of at least 0.`));
      }
    }
  }
}

/** A coverage budget: the floors and the pinned exceptions. */
function coverageOf(value: unknown, path: string, problems: MaintainabilityProblem[]): void {
  if (!isRecord(value)) {
    problems.push(problem(path, "maintenance.coverage-budget", "Write `coverage` as an object with `minLines`, `minModuleLines`, `minMeasuredLines`, `minFileLines`, and `exceptions`."));
    return;
  }
  unknownKeys(value, COVERAGE_KEYS, path, problems);
  for (const field of ["minLines", "minModuleLines", "minFileLines"] as const) {
    if (!isPercent(value[field])) problems.push(problem(`${path}/${field}`, "maintenance.coverage-budget", `Write \`${field}\` as a percentage from 0 to 100.`));
  }
  if (!isCount(value["minMeasuredLines"]) || !Number.isInteger(value["minMeasuredLines"])) {
    problems.push(problem(`${path}/minMeasuredLines`, "maintenance.coverage-budget", "Write `minMeasuredLines` as a whole number of at least 0."));
  }
  const exceptions = value["exceptions"];
  if (!isRecord(exceptions)) {
    problems.push(problem(`${path}/exceptions`, "maintenance.coverage-budget", "Write `exceptions` as an object keyed by package-relative file path."));
    return;
  }
  for (const file of Object.keys(exceptions).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!isRelativePath(file)) {
      problems.push(problem(`${path}/exceptions/${file}`, "maintenance.coverage-budget", "Key `exceptions` by a package-relative file path."));
      continue;
    }
    const row = exceptions[file];
    if (!isRecord(row)) {
      problems.push(problem(`${path}/exceptions/${file}`, "maintenance.coverage-budget", "Write an exception as an object with `lines`."));
      continue;
    }
    unknownKeys(row, COVERAGE_EXCEPTION_KEYS, `${path}/exceptions/${file}`, problems);
    if (!isPercent(row["lines"])) problems.push(problem(`${path}/exceptions/${file}/lines`, "maintenance.coverage-budget", "Write `lines` as a percentage from 0 to 100."));
  }
}

/** A dependencies budget: the bare packages runtime code may import. */
function dependenciesOf(value: unknown, path: string, problems: MaintainabilityProblem[]): void {
  if (!isRecord(value)) {
    problems.push(problem(path, "maintenance.dependencies-budget", "Write `dependencies` as an object with `runtime`."));
    return;
  }
  unknownKeys(value, DEPENDENCIES_KEYS, path, problems);
  const runtime = value["runtime"];
  if (!Array.isArray(runtime) || !runtime.every((name) => typeof name === "string" && name !== "")) {
    problems.push(problem(`${path}/runtime`, "maintenance.dependencies-budget", "Write `runtime` as a list of package names."));
  }
}

/**
 * Reads a serialized budget. Every problem is reported before deciding, and a problem means no budget, so the gate never
 * enforces a limit it could not read.
 */
export function readMaintainabilityBudget(value: unknown): MaintainabilityBudgetResult {
  if (!isRecord(value)) return { problems: [problem("", "maintenance.type", "Supply the budget as a JSON object.")] };

  const problems: MaintainabilityProblem[] = [];
  unknownKeys(value, BUDGET_KEYS, "", problems);
  if (value["version"] !== MAINTAINABILITY_GATES_VERSION) {
    problems.push(problem("/version", "maintenance.version", `Set version to ${MAINTAINABILITY_GATES_VERSION}; this release reads no other version.`));
  }
  boundaryOf(value["boundary"], "/boundary", problems);
  complexityOf(value["complexity"], "/complexity", problems);
  coverageOf(value["coverage"], "/coverage", problems);
  dependenciesOf(value["dependencies"], "/dependencies", problems);

  if (problems.length > 0) return { problems: ordered(problems) };
  return { budget: value as unknown as MaintainabilityBudget, problems: [] };
}

/** One gate built from its id and findings, with its status derived, or `skipped` when its analysis did not run. */
export function gateFrom(id: MaintainabilityGateId, findings: readonly MaintainabilityFinding[], skipped: boolean): MaintainabilityGate {
  const mine = orderFindings(findings.filter((item) => item.gate === id));
  return { id, status: skipped ? "skipped" : mine.length === 0 ? "ok" : "failed", findings: mine };
}

/** The report from each gate's findings: every gate in canonical order and the gathered list. */
export function reportOf(gates: readonly MaintainabilityGate[]): MaintainabilityReport {
  const findings = orderFindings(gates.flatMap((gate) => gate.findings));
  return { version: MAINTAINABILITY_GATES_VERSION, gates, findings };
}

/** The report as text, one line per finding and a summary line, so a terminal reads it without a JSON tool. */
export function formatMaintainabilityReport(report: MaintainabilityReport): string {
  const lines: string[] = [];
  for (const gate of report.gates) {
    lines.push(`${gate.status} ${gate.id} (${gate.findings.length} finding(s))`);
    for (const item of gate.findings) lines.push(`  ${item.code} ${item.path}${item.line === undefined ? "" : `:${item.line}`} ${item.message}`);
  }
  return `${lines.join("\n")}\n`;
}

/** The report as the JSON a consumer reads, one trailing LF. */
export function serializeMaintainabilityReport(report: MaintainabilityReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** True when any gate failed, so the caller can set its exit code without re-reading the findings. */
export function reportFailed(report: MaintainabilityReport): boolean {
  return report.gates.some((gate) => gate.status === "failed");
}
