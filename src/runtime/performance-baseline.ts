/**
 * The Official Performance Baseline runtime (`0214-final-performance-baseline`, #2260–#2263): reads the versioned
 * `bench/budget.json` and `bench/history/performance-baseline.json` with positioned diagnostics, and checks recorded
 * baselines against the budget.
 *
 * Every value a version-1 document names is checked; an unknown key, a missing scope entry, a duplicate record, or a
 * number outside its range returns every problem and no document. Problems carry the line and column of the offending
 * key or value, so a refused baseline points at the exact place to fix.
 */
import type {
  DataBenchmarkBudget,
  DataBenchmarkBudgetRow,
  DataBenchmarkCase,
} from "../contracts/benchmark.ts";
import type {
  PerformanceBaselineBudget,
  PerformanceBaselineBudgetResult,
  PerformanceBaselineCheckResult,
  PerformanceBaselineDataRecord,
  PerformanceBaselineFinding,
  PerformanceBaselineGatewayBudget,
  PerformanceBaselineGatewayCase,
  PerformanceBaselineGatewayRecord,
  PerformanceBaselineHistory,
  PerformanceBaselineHistoryRecord,
  PerformanceBaselineHistoryResult,
  PerformanceBaselinePosition,
  PerformanceBaselineProblem,
  PerformanceBaselineScope,
} from "../contracts/performance-baseline.ts";
import type { SourcePos } from "../contracts/source.ts";
import { DATA_BENCHMARK_CASES, readDataBenchmarkBudget } from "./benchmark.ts";
import { JsonPositionError, parseJsonWithPositions, type JsonNode } from "../surface/json-pos.ts";

/** The six performance dimensions version 1 covers, in canonical order. */
export const PERFORMANCE_BASELINE_SCOPE: readonly PerformanceBaselineScope[] = [
  "cold",
  "warm",
  "one-record",
  "memory",
  "search",
  "gateway",
];

/** The four gateway cases a baseline records, in canonical order. */
export const PERFORMANCE_BASELINE_GATEWAY_CASES: readonly PerformanceBaselineGatewayCase[] = [
  "startup",
  "snapshot",
  "session",
  "concurrent",
];

const BUDGET_KEYS = ["budgets", "gateway", "margin", "method", "note", "scope", "version"] as const;
const HISTORY_KEYS = ["records", "scope", "version"] as const;
const DATA_RECORD_KEYS = ["case", "cpuMs", "indexKb", "kind", "ms", "peakMb", "records"] as const;
const GATEWAY_RECORD_KEYS = ["calls", "case", "fingerprints", "kind", "ms", "perCallMs", "rebuilds"] as const;
const GATEWAY_ROW_KEYS = ["ms"] as const;

interface BareProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isWhole(value: unknown, minimum: number): value is number {
  return isCount(value) && Number.isInteger(value) && value >= minimum;
}

function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Decodes one JSON Pointer segment (`~1` is `/`, `~0` is `~`). */
function segmentOf(part: string): string {
  return part.replace(/~1/g, "/").replace(/~0/g, "~");
}

/**
 * The source position of the key or value at `pointer`, falling back to the nearest existing ancestor and then the
 * root document. Every position comes from the positioned parse, never a text search.
 */
export function baselinePosition(root: JsonNode, pointer: string): SourcePos | undefined {
  const parts = pointer.split("/").slice(1).map(segmentOf);
  let node: JsonNode | undefined = root;
  let resolved: JsonNode = root;
  let hasKey = false;
  for (const part of parts) {
    if (node === undefined) break;
    const child: JsonNode | undefined = node.members?.get(part) ?? (/^\d+$/.test(part) ? node.items?.[Number(part)] : undefined);
    if (child === undefined) break;
    node = child;
    resolved = child;
    hasKey = child.keySpan !== undefined;
  }
  return hasKey ? resolved.keySpan : resolved.span;
}

/** Maps data-budget reader diagnostics onto the official baseline's stable code family. */
function budgetCode(code: string): string {
  switch (code) {
    case "benchmark.unknown-key":
      return "performance-baseline.unknown-key";
    case "benchmark.number":
      return "performance-baseline.number";
    case "benchmark.string":
      return "performance-baseline.string";
    case "benchmark.margin":
      return "performance-baseline.margin";
    default:
      return "performance-baseline.budget";
  }
}

/** Refuses keys `allowed` does not name, in code-point order. */
function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], base: string, problems: BareProblem[]): void {
  for (const key of Object.keys(value).sort(byCodePoint)) {
    if (!allowed.includes(key)) {
      problems.push({
        path: `${base}/${key}`,
        code: "performance-baseline.unknown-key",
        message: `Unknown field \`${key}\`; remove it or use a field version 1 names.`,
      });
    }
  }
}

/** Reads the six-item scope array: every dimension once, in canonical order. */
function readScope(value: unknown, problems: BareProblem[]): PerformanceBaselineScope[] | undefined {
  if (value === undefined) {
    problems.push({ path: "/scope", code: "performance-baseline.missing-scope", message: "`scope` is required and must name every baseline dimension." });
    return undefined;
  }
  if (!Array.isArray(value)) {
    problems.push({ path: "/scope", code: "performance-baseline.scope", message: "`scope` must be an array of baseline dimension names." });
    return undefined;
  }
  const before = problems.length;
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    if (typeof entry !== "string" || !PERFORMANCE_BASELINE_SCOPE.includes(entry as PerformanceBaselineScope)) {
      problems.push({
        path: `/scope/${index}`,
        code: "performance-baseline.scope",
        message: `\`scope\` entry must be one of ${PERFORMANCE_BASELINE_SCOPE.map((name) => `"${name}"`).join(", ")}.`,
      });
    } else if (seen.has(entry)) {
      problems.push({ path: `/scope/${index}`, code: "performance-baseline.scope", message: `\`scope\` repeats "${entry}".` });
    } else {
      seen.add(entry);
    }
  });
  const missing = PERFORMANCE_BASELINE_SCOPE.filter((name) => !seen.has(name));
  if (missing.length > 0) {
    problems.push({
      path: "/scope",
      code: "performance-baseline.missing-scope",
      message: `\`scope\` is missing ${missing.map((name) => `"${name}"`).join(", ")}.`,
    });
  }
  if (problems.length !== before) return undefined;
  if (value.some((entry, index) => entry !== PERFORMANCE_BASELINE_SCOPE[index])) {
    problems.push({ path: "/scope", code: "performance-baseline.scope", message: "`scope` must list every dimension in canonical order." });
    return undefined;
  }
  return [...PERFORMANCE_BASELINE_SCOPE];
}

/** Finalizes bare problems with source positions, sorted by path then code. */
function positioned(root: JsonNode, bare: readonly BareProblem[]): PerformanceBaselineProblem[] {
  return [...bare]
    .sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code))
    .map((entry) => {
      const pos = baselinePosition(root, entry.path);
      return pos === undefined ? entry : { ...entry, pos };
    });
}

/** Parses a JSON document with positions; a malformed document returns one positioned problem. */
function parse(text: string, file: string): { root: JsonNode; problems: PerformanceBaselineProblem[] } | { problems: PerformanceBaselineProblem[] } {
  try {
    return { root: parseJsonWithPositions(text, file, true), problems: [] };
  } catch (error) {
    if (!(error instanceof JsonPositionError)) throw error;
    return {
      problems: [
        {
          path: "",
          code: "performance-baseline.json",
          message: error.message,
          pos: error.pos,
        },
      ],
    };
  }
}

/** Reads the gateway ceilings: one `{ ms }` row for each gateway case. */
function readGateway(value: unknown, problems: BareProblem[]): PerformanceBaselineGatewayBudget | undefined {
  if (value === undefined || !isRecord(value)) {
    problems.push({
      path: "/gateway",
      code: "performance-baseline.gateway",
      message: `\`gateway\` must be an object with ceilings for ${PERFORMANCE_BASELINE_GATEWAY_CASES.map((name) => `"${name}"`).join(", ")}.`,
    });
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, PERFORMANCE_BASELINE_GATEWAY_CASES, "/gateway", problems);
  const rows: Partial<Record<PerformanceBaselineGatewayCase, { ms: number }>> = {};
  for (const name of PERFORMANCE_BASELINE_GATEWAY_CASES) {
    const path = `/gateway/${name}`;
    const row = value[name];
    if (row === undefined) {
      problems.push({ path, code: "performance-baseline.missing-case", message: `\`gateway\` is missing the "${name}" ceiling.` });
      continue;
    }
    if (!isRecord(row)) {
      problems.push({ path, code: "performance-baseline.gateway", message: "A gateway ceiling must be an object with `ms`." });
      continue;
    }
    unknownKeys(row, GATEWAY_ROW_KEYS, path, problems);
    if (!isCount(row.ms)) {
      problems.push({ path: `${path}/ms`, code: "performance-baseline.number", message: "`ms` must be a finite number of at least 0." });
    } else {
      rows[name] = { ms: row.ms };
    }
  }
  if (problems.length !== before) return undefined;
  return rows as PerformanceBaselineGatewayBudget;
}

/** Reads the data budget with the existing strict reader and maps its diagnostics into the baseline family. */
function readDataBudget(value: Record<string, unknown>, problems: BareProblem[]): DataBenchmarkBudget | undefined {
  const data = readDataBenchmarkBudget({
    ...(value.note === undefined ? {} : { note: value.note }),
    ...(value.method === undefined ? {} : { method: value.method }),
    ...(value.margin === undefined ? {} : { margin: value.margin }),
    ...(value.budgets === undefined ? {} : { budgets: value.budgets }),
  });
  for (const entry of data.problems) {
    problems.push({ path: entry.path, code: budgetCode(entry.code), message: entry.message });
  }
  return data.problems.length === 0 ? data.budget : undefined;
}

/**
 * Reads `bench/budget.json` from its text. Every problem carries a source position, and a refused document returns no
 * budget. The returned `posOf` maps a JSON Pointer to the budget's line and column for later findings.
 */
export function readPerformanceBaselineBudget(
  text: string,
  file: string,
): PerformanceBaselineBudgetResult & { readonly posOf: PerformanceBaselinePosition } {
  const parsed = parse(text, file);
  if (!("root" in parsed)) return { problems: parsed.problems, posOf: () => undefined };
  const root = parsed.root;
  const posOf: PerformanceBaselinePosition = (pointer) => baselinePosition(root, pointer);
  const value = root.value;
  if (!isRecord(value)) {
    return {
      problems: positioned(root, [{ path: "", code: "performance-baseline.type", message: "A baseline budget must be a JSON object." }]),
      posOf,
    };
  }
  const problems: BareProblem[] = [];
  unknownKeys(value, BUDGET_KEYS, "", problems);
  if (value.version !== 1) {
    problems.push({ path: "/version", code: "performance-baseline.version", message: "`version` must be 1." });
  }
  const scope = readScope(value.scope, problems);
  const data = readDataBudget(value, problems);
  const gateway = readGateway(value.gateway, problems);
  if (problems.length > 0) return { problems: positioned(root, problems), posOf };
  const budget: PerformanceBaselineBudget = {
    version: 1,
    scope: scope as readonly PerformanceBaselineScope[],
    ...(data?.note === undefined ? {} : { note: data.note }),
    ...(data?.method === undefined ? {} : { method: data.method }),
    ...(data?.margin === undefined ? {} : { margin: data.margin }),
    budgets: (data as DataBenchmarkBudget).budgets,
    gateway: gateway as PerformanceBaselineGatewayBudget,
  };
  return { budget, problems: [], posOf };
}

/** Reads one data record; returns undefined when any field was refused. */
function dataRecordOf(
  value: Record<string, unknown>,
  path: string,
  seen: Set<string>,
  problems: BareProblem[],
): PerformanceBaselineDataRecord | undefined {
  const before = problems.length;
  unknownKeys(value, DATA_RECORD_KEYS, path, problems);
  if (!isWhole(value.records, 1)) {
    problems.push({ path: `${path}/records`, code: "performance-baseline.record", message: "`records` must be a whole number of at least 1." });
  }
  const validCase = DATA_BENCHMARK_CASES.includes(value.case as DataBenchmarkCase);
  if (!validCase) {
    problems.push({ path: `${path}/case`, code: "performance-baseline.case", message: `\`case\` must be one of ${DATA_BENCHMARK_CASES.map((name) => `"${name}"`).join(", ")}.` });
  }
  if (!isCount(value.ms)) {
    problems.push({ path: `${path}/ms`, code: "performance-baseline.number", message: "`ms` must be a finite number of at least 0." });
  }
  if (!isCount(value.peakMb)) {
    problems.push({ path: `${path}/peakMb`, code: "performance-baseline.number", message: "`peakMb` must be a finite number of at least 0." });
  }
  for (const field of ["cpuMs", "indexKb"] as const) {
    if (value[field] !== undefined && !isCount(value[field])) {
      problems.push({ path: `${path}/${field}`, code: "performance-baseline.number", message: `\`${field}\` must be a finite number of at least 0.` });
    }
  }
  if (isWhole(value.records, 1) && validCase) {
    const key = `${value.records}/${value.case}`;
    if (seen.has(key)) {
      problems.push({ path, code: "performance-baseline.duplicate-record", message: `The baseline repeats the ${value.records}-record "${value.case}" case.` });
    } else {
      seen.add(key);
    }
  }
  if (problems.length !== before) return undefined;
  return {
    kind: "data",
    records: value.records as number,
    case: value.case as DataBenchmarkCase,
    ms: value.ms as number,
    ...(value.cpuMs === undefined ? {} : { cpuMs: value.cpuMs as number }),
    peakMb: value.peakMb as number,
    ...(value.indexKb === undefined ? {} : { indexKb: value.indexKb as number }),
  };
}

/** Reads one gateway record; returns undefined when any field was refused. */
function gatewayRecordOf(
  value: Record<string, unknown>,
  path: string,
  seen: Set<string>,
  problems: BareProblem[],
): PerformanceBaselineGatewayRecord | undefined {
  const before = problems.length;
  unknownKeys(value, GATEWAY_RECORD_KEYS, path, problems);
  const validCase = PERFORMANCE_BASELINE_GATEWAY_CASES.includes(value.case as PerformanceBaselineGatewayCase);
  if (!validCase) {
    problems.push({
      path: `${path}/case`,
      code: "performance-baseline.case",
      message: `\`case\` must be one of ${PERFORMANCE_BASELINE_GATEWAY_CASES.map((name) => `"${name}"`).join(", ")}.`,
    });
  }
  for (const field of ["ms", "perCallMs"] as const) {
    if (!isCount(value[field])) {
      problems.push({ path: `${path}/${field}`, code: "performance-baseline.number", message: `\`${field}\` must be a finite number of at least 0.` });
    }
  }
  if (!isWhole(value.calls, 1)) {
    problems.push({ path: `${path}/calls`, code: "performance-baseline.count", message: "`calls` must be a whole number of at least 1." });
  }
  for (const field of ["fingerprints", "rebuilds"] as const) {
    if (!isWhole(value[field], 0)) {
      problems.push({ path: `${path}/${field}`, code: "performance-baseline.count", message: `\`${field}\` must be a whole number of at least 0.` });
    }
  }
  if (validCase) {
    const name = value.case as PerformanceBaselineGatewayCase;
    if (seen.has(name)) {
      problems.push({ path, code: "performance-baseline.duplicate-record", message: `The baseline repeats the gateway "${name}" case.` });
    } else {
      seen.add(name);
    }
  }
  if (problems.length !== before) return undefined;
  return {
    kind: "gateway",
    case: value.case as PerformanceBaselineGatewayCase,
    ms: value.ms as number,
    calls: value.calls as number,
    perCallMs: value.perCallMs as number,
    fingerprints: value.fingerprints as number,
    rebuilds: value.rebuilds as number,
  };
}

/**
 * Reads `bench/history/performance-baseline.json` from its text. Every record is typed and unique, all four gateway
 * cases must be present, and every problem is positioned at its offending line and column.
 */
export function readPerformanceBaselineHistory(
  text: string,
  file: string,
): PerformanceBaselineHistoryResult & { readonly posOf: PerformanceBaselinePosition } {
  const parsed = parse(text, file);
  if (!("root" in parsed)) return { problems: parsed.problems, posOf: () => undefined };
  const root = parsed.root;
  const posOf: PerformanceBaselinePosition = (pointer) => baselinePosition(root, pointer);
  const value = root.value;
  if (!isRecord(value)) {
    return {
      problems: positioned(root, [{ path: "", code: "performance-baseline.type", message: "A baseline history must be a JSON object." }]),
      posOf,
    };
  }
  const problems: BareProblem[] = [];
  unknownKeys(value, HISTORY_KEYS, "", problems);
  if (value.version !== 1) {
    problems.push({ path: "/version", code: "performance-baseline.version", message: "`version` must be 1." });
  }
  const scope = readScope(value.scope, problems);
  const rows = value.records;
  if (!Array.isArray(rows) || rows.length === 0) {
    problems.push({ path: "/records", code: "performance-baseline.history", message: "`records` must be a non-empty array of baseline records." });
    return { problems: positioned(root, problems), posOf };
  }
  const dataKeys = new Set<string>();
  const gatewaySeen = new Set<string>();
  const records: PerformanceBaselineHistoryRecord[] = [];
  rows.forEach((row, index) => {
    const path = `/records/${index}`;
    if (!isRecord(row)) {
      problems.push({ path, code: "performance-baseline.history", message: "A baseline record must be a JSON object." });
    } else if (row.kind === "data") {
      const record = dataRecordOf(row, path, dataKeys, problems);
      if (record !== undefined) records.push(record);
    } else if (row.kind === "gateway") {
      const record = gatewayRecordOf(row, path, gatewaySeen, problems);
      if (record !== undefined) records.push(record);
    } else {
      problems.push({ path: `${path}/kind`, code: "performance-baseline.record", message: "`kind` must be \"data\" or \"gateway\"." });
    }
  });
  for (const name of PERFORMANCE_BASELINE_GATEWAY_CASES) {
    if (!gatewaySeen.has(name)) {
      problems.push({ path: "/records", code: "performance-baseline.missing-case", message: `The history is missing the gateway "${name}" baseline.` });
    }
  }
  if (!records.some((record) => record.kind === "data")) {
    problems.push({ path: "/records", code: "performance-baseline.history", message: "The history must record at least one data baseline." });
  }
  if (problems.length > 0) return { problems: positioned(root, problems), posOf };
  return { history: { version: 1, scope: scope as readonly PerformanceBaselineScope[], records }, problems: [], posOf };
}

/** Adds a finding, pointing at `position` when supplied. */
function finding(code: string, path: string, message: string, position?: PerformanceBaselinePosition): PerformanceBaselineFinding {
  const pos = position?.(path);
  return pos === undefined ? { code, path, message } : { code, path, message, pos };
}

/**
 * Compares recorded baselines with the budget ceilings. A missing record is a finding, and so is a measurement over its
 * ceiling; positions point at the budget key when `position` is supplied. Every finding is returned, sorted by path and
 * code, so a refused baseline prints the same lines every run.
 */
export function checkPerformanceBaselineHistory(
  history: PerformanceBaselineHistory,
  budget: PerformanceBaselineBudget,
  position?: PerformanceBaselinePosition,
): PerformanceBaselineCheckResult {
  const dataRecords = new Map<string, PerformanceBaselineDataRecord>();
  const gatewayRecords = new Map<PerformanceBaselineGatewayCase, PerformanceBaselineGatewayRecord>();
  for (const record of history.records) {
    if (record.kind === "data") dataRecords.set(`${record.records}/${record.case}`, record);
    else gatewayRecords.set(record.case, record);
  }
  const findings: PerformanceBaselineFinding[] = [];
  const compare = (path: string, metric: string, measured: number, ceiling: number, label: string): void => {
    if (measured > ceiling) {
      findings.push(
        finding("performance-baseline.regressed", `${path}/${metric}`, `${label} ${measured} exceeds the budget ceiling ${ceiling}.`, position),
      );
    }
  };
  for (const records of Object.keys(budget.budgets).sort((a, b) => Number(a) - Number(b))) {
    for (const name of DATA_BENCHMARK_CASES) {
      const row = budget.budgets[records]?.[name];
      if (row === undefined) continue;
      const path = `/budgets/${records}/${name}`;
      const record = dataRecords.get(`${records}/${name}`);
      if (record === undefined) {
        findings.push(
          finding("performance-baseline.missing-baseline", path, `No baseline record for ${records} records "${name}".`, position),
        );
        continue;
      }
      const label = `${records} records "${name}"`;
      if (row.cpuMs !== undefined && record.cpuMs !== undefined) compare(path, "cpuMs", record.cpuMs, row.cpuMs, label);
      else compare(path, "ms", record.ms, row.ms, label);
      compare(path, "peakMb", record.peakMb, row.peakMb, label);
      if (row.indexKb !== undefined && record.indexKb !== undefined) compare(path, "indexKb", record.indexKb, row.indexKb, label);
    }
  }
  for (const record of history.records) {
    if (record.kind === "data") {
      const row = budget.budgets[String(record.records)]?.[record.case];
      if (row === undefined) {
        const path = `/budgets/${record.records}/${record.case}`;
        findings.push(
          finding("performance-baseline.missing-budget", path, `The baseline records ${record.records} records "${record.case}", which the budget does not name.`, position),
        );
      }
    }
  }
  for (const name of PERFORMANCE_BASELINE_GATEWAY_CASES) {
    const path = `/gateway/${name}`;
    const record = gatewayRecords.get(name);
    if (record === undefined) {
      findings.push(finding("performance-baseline.missing-baseline", path, `No baseline record for the gateway "${name}" case.`, position));
      continue;
    }
    compare(path, "ms", record.ms, budget.gateway[name].ms, `Gateway "${name}"`);
  }
  findings.sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code));
  return { findings };
}

/** Formats one finding as `file:line:col  code pointer: message`, or `file  code pointer: message` without a position. */
export function formatPerformanceBaselineFinding(finding: PerformanceBaselineFinding, file = "<baseline>"): string {
  const at = finding.pos === undefined ? file : `${finding.pos.file}:${finding.pos.line}:${finding.pos.column}`;
  return `${at}  ${finding.code} ${finding.path}: ${finding.message}`;
}

/** Formats one problem the same way, so a refused document points at the exact key to fix. */
export function formatPerformanceBaselineProblem(problem: PerformanceBaselineProblem, file = "<baseline>"): string {
  const at = problem.pos === undefined ? file : `${problem.pos.file}:${problem.pos.line}:${problem.pos.column}`;
  return `${at}  ${problem.code} ${problem.path}: ${problem.message}`;
}


