/**
 * Validate the data benchmark's public documents (`0210-streaming-scale`).
 *
 * A report or budget is read as data: every key it names must be one version 1 names, every number must be a
 * finite non-negative number, and every case and record count must be one the contract allows. A refused document
 * returns every problem and no value, so a caller never scores a number from a document it could not read. The
 * readers are the one place the key set lives, so the benchmark, the release gate, and a consumer all refuse the same
 * document the same way.
 */
import type {
  DataBenchmarkBudget,
  DataBenchmarkBudgetResult,
  DataBenchmarkBudgetRow,
  DataBenchmarkCase,
  DataBenchmarkMeasurement,
  DataBenchmarkMetric,
  DataBenchmarkProblem,
  DataBenchmarkRatchet,
  DataBenchmarkRatchetCheck,
  DataBenchmarkRatchetFinding,
  DataBenchmarkRatchetResult,
  DataBenchmarkReport,
  DataBenchmarkReportResult,
  DataBenchmarkStages,
  DataBenchmarkWorkers,
} from "../contracts/benchmark.ts";

/** The cases version 1 measures, in report order. */
export const DATA_BENCHMARK_CASES: readonly DataBenchmarkCase[] = ["cold", "warm", "one-record", "search"];

/** The metrics a budget row may gate and a ratchet may hold a ceiling for, in the order a ratchet reports them. */
export const DATA_BENCHMARK_METRICS: readonly DataBenchmarkMetric[] = ["ms", "cpuMs", "peakMb", "indexKb"];

/** Keys a report may carry; anything else is refused. */
const REPORT_KEYS = ["arch", "cpu", "measurements", "node", "platform", "runs", "theme"] as const;
/** Keys one measurement may carry. */
const MEASUREMENT_KEYS = ["cachedPages", "case", "cpuMs", "indexKb", "ms", "peakMb", "persistedDeps", "records", "renderedPages", "reusedFiles", "systemMs", "timings", "userMs", "writtenFiles"] as const;
/** Keys one stage-timing object may carry. */
const STAGES_KEYS = ["dataMs", "outputsMs", "renderMs", "workers", "writeMs"] as const;
/** Keys the optional worker-timing object inside `timings` may carry. */
const WORKERS_KEYS = ["count", "initMs", "renderWaitMs", "spawnMs", "transferMs"] as const;
/** Keys a budget may carry; the three prose keys are optional and never read by the check. `version`, `scope`, and `gateway` belong to the Official Performance Baseline contract and are validated there. */
const BUDGET_KEYS = ["budgets", "gateway", "margin", "method", "note", "scope", "version"] as const;
/** Keys one budget row may carry. */
const BUDGET_ROW_KEYS = ["cpuMs", "indexKb", "ms", "peakMb"] as const;

/** True for a plain object, not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a finite number of at least zero. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** A problem at `path`. */
function problem(path: string, code: string, message: string): DataBenchmarkProblem {
  return { path, code, message };
}

/** Refuses every key `value` holds that `allowed` does not name, in code-point order. */
function unknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  base: string,
  problems: DataBenchmarkProblem[],
  format: string,
): void {
  for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!allowed.includes(key)) {
      problems.push(
        problem(`${base}/${key}`, `${format}.unknown-key`, `Unknown field \`${key}\`; remove it or use a field version 1 names.`),
      );
    }
  }
}

/**
 * Reads one measurement. `records` and `case` are required and typed; every other named number is checked when it is
 * present, and `timings` is read as the four stage times plus the optional worker timings.
 */
function measurementOf(
  value: unknown,
  path: string,
  problems: DataBenchmarkProblem[],
): DataBenchmarkMeasurement | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "benchmark.measurement", "A measurement must be an object with `records`, `case`, `ms`, and `peakMb`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, MEASUREMENT_KEYS, path, problems, "benchmark");
  if (!isCount(value.records) || !Number.isInteger(value.records)) {
    problems.push(problem(`${path}/records`, "benchmark.records", "`records` must be a whole number of at least 0."));
  }
  if (!DATA_BENCHMARK_CASES.includes(value.case as DataBenchmarkCase)) {
    problems.push(problem(`${path}/case`, "benchmark.case", `\`case\` must be one of ${DATA_BENCHMARK_CASES.map((name) => `"${name}"`).join(", ")}.`));
  }
  for (const field of ["ms", "peakMb", "renderedPages", "cachedPages", "indexKb", "cpuMs", "userMs", "systemMs", "writtenFiles", "reusedFiles", "persistedDeps"] as const) {
    if (value[field] !== undefined && !isCount(value[field])) {
      problems.push(problem(`${path}/${field}`, "benchmark.number", `\`${field}\` must be a finite number of at least 0.`));
    }
  }
  if (value.ms === undefined) problems.push(problem(`${path}/ms`, "benchmark.number", "`ms` is required."));
  if (value.peakMb === undefined) problems.push(problem(`${path}/peakMb`, "benchmark.number", "`peakMb` is required."));
  const timings = value.timings === undefined ? undefined : stagesOf(value.timings, `${path}/timings`, problems);
  if (problems.length !== before) return undefined;
  return {
    records: value.records as number,
    case: value.case as DataBenchmarkCase,
    ms: value.ms as number,
    peakMb: value.peakMb as number,
    ...(value.renderedPages === undefined ? {} : { renderedPages: value.renderedPages as number }),
    ...(value.cachedPages === undefined ? {} : { cachedPages: value.cachedPages as number }),
    ...(value.indexKb === undefined ? {} : { indexKb: value.indexKb as number }),
    ...(value.cpuMs === undefined ? {} : { cpuMs: value.cpuMs as number }),
    ...(value.userMs === undefined ? {} : { userMs: value.userMs as number }),
    ...(value.systemMs === undefined ? {} : { systemMs: value.systemMs as number }),
    ...(value.writtenFiles === undefined ? {} : { writtenFiles: value.writtenFiles as number }),
    ...(value.reusedFiles === undefined ? {} : { reusedFiles: value.reusedFiles as number }),
    ...(value.persistedDeps === undefined ? {} : { persistedDeps: value.persistedDeps as number }),
    ...(timings === undefined ? {} : { timings }),
  };
}

/** Reads the optional worker timings inside a stage-timing object. */
function workersOf(value: unknown, path: string, problems: DataBenchmarkProblem[]): DataBenchmarkWorkers | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "benchmark.workers", "`workers` must be an object with `count`, `spawnMs`, `transferMs`, `initMs`, and `renderWaitMs`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, WORKERS_KEYS, path, problems, "benchmark");
  if (typeof value.count !== "number" || !Number.isInteger(value.count) || value.count < 1) {
    problems.push(problem(`${path}/count`, "benchmark.number", "`count` must be a whole number of at least 1."));
  }
  for (const field of ["spawnMs", "transferMs", "initMs", "renderWaitMs"] as const) {
    if (!isCount(value[field]) || !Number.isInteger(value[field])) {
      problems.push(problem(`${path}/${field}`, "benchmark.number", `\`${field}\` must be a whole number of at least 0.`));
    }
  }
  if (problems.length !== before) return undefined;
  return {
    count: value.count as number,
    spawnMs: value.spawnMs as number,
    transferMs: value.transferMs as number,
    initMs: value.initMs as number,
    renderWaitMs: value.renderWaitMs as number,
  };
}

/** Reads the four stage times, each required and each a count, and the optional worker timings. */
function stagesOf(value: unknown, path: string, problems: DataBenchmarkProblem[]): DataBenchmarkStages | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "benchmark.stages", "`timings` must be an object with `dataMs`, `renderMs`, `outputsMs`, and `writeMs`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, STAGES_KEYS, path, problems, "benchmark");
  for (const field of ["dataMs", "renderMs", "outputsMs", "writeMs"] as const) {
    if (!isCount(value[field])) problems.push(problem(`${path}/${field}`, "benchmark.number", `\`${field}\` must be a finite number of at least 0.`));
  }
  const workers = value.workers === undefined ? undefined : workersOf(value.workers, `${path}/workers`, problems);
  if (problems.length !== before) return undefined;
  return {
    dataMs: value.dataMs as number,
    renderMs: value.renderMs as number,
    outputsMs: value.outputsMs as number,
    writeMs: value.writeMs as number,
    ...(workers === undefined ? {} : { workers }),
  };
}

/**
 * Reads a report from an untrusted document. Every key version 1 does not name is refused, `runs` and each measurement
 * are checked, and a report that fails returns every problem and no report.
 */
export function readDataBenchmarkReport(value: unknown): DataBenchmarkReportResult {
  if (!isRecord(value)) {
    return { problems: [problem("", "benchmark.invalid", "A report must be a JSON object with `node`, `platform`, `arch`, `runs`, and `measurements`.")] };
  }
  const problems: DataBenchmarkProblem[] = [];
  unknownKeys(value, REPORT_KEYS, "", problems, "benchmark");
  for (const field of ["node", "platform", "arch"] as const) {
    if (typeof value[field] !== "string" || value[field] === "") {
      problems.push(problem(`/${field}`, "benchmark.string", `\`${field}\` must be a non-empty string.`));
    }
  }
  for (const field of ["cpu", "theme"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      problems.push(problem(`/${field}`, "benchmark.string", `\`${field}\` must be a string when present.`));
    }
  }
  if (!isCount(value.runs) || !Number.isInteger(value.runs) || value.runs < 1) {
    problems.push(problem("/runs", "benchmark.runs", "`runs` must be a whole number of at least 1."));
  }
  const measurements = Array.isArray(value.measurements) ? value.measurements : undefined;
  if (measurements === undefined || measurements.length === 0) {
    problems.push(problem("/measurements", "benchmark.measurements", "`measurements` must be a non-empty array."));
  }
  const rows: DataBenchmarkMeasurement[] = [];
  if (measurements !== undefined) {
    for (const [index, entry] of measurements.entries()) {
      const row = measurementOf(entry, `/measurements/${index}`, problems);
      if (row !== undefined) rows.push(row);
    }
  }
  if (problems.length !== 0) return { problems };
  return {
    report: {
      node: value.node as string,
      platform: value.platform as string,
      arch: value.arch as string,
      runs: value.runs as number,
      measurements: rows,
      ...(value.cpu === undefined ? {} : { cpu: value.cpu as string }),
      ...(value.theme === undefined ? {} : { theme: value.theme as string }),
    },
    problems,
  };
}

/** Reads one budget row. `ms` and `peakMb` are required; `cpuMs` and `indexKb` are checked when present. */
function budgetRowOf(value: unknown, path: string, problems: DataBenchmarkProblem[]): DataBenchmarkBudgetRow | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "benchmark.budget-row", "A budget row must be an object with `ms` and `peakMb`."));
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, BUDGET_ROW_KEYS, path, problems, "benchmark");
  for (const field of ["ms", "peakMb"] as const) {
    if (!isCount(value[field])) problems.push(problem(`${path}/${field}`, "benchmark.number", `\`${field}\` must be a finite number of at least 0.`));
  }
  for (const field of ["cpuMs", "indexKb"] as const) {
    if (value[field] !== undefined && !isCount(value[field])) {
      problems.push(problem(`${path}/${field}`, "benchmark.number", `\`${field}\` must be a finite number of at least 0 when present.`));
    }
  }
  if (problems.length !== before) return undefined;
  return {
    ms: value.ms as number,
    peakMb: value.peakMb as number,
    ...(value.cpuMs === undefined ? {} : { cpuMs: value.cpuMs as number }),
    ...(value.indexKb === undefined ? {} : { indexKb: value.indexKb as number }),
  };
}

/**
 * Reads a budget from an untrusted document. Every key version 1 does not name is refused, each record count must be a
 * whole number and each case one of the four, and a document that fails returns every problem and no budget.
 */
export function readDataBenchmarkBudget(value: unknown): DataBenchmarkBudgetResult {
  if (!isRecord(value)) {
    return { problems: [problem("", "benchmark.invalid", "A budget must be a JSON object with `budgets`.")] };
  }
  const problems: DataBenchmarkProblem[] = [];
  unknownKeys(value, BUDGET_KEYS, "", problems, "benchmark");
  for (const field of ["note", "method"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      problems.push(problem(`/${field}`, "benchmark.string", `\`${field}\` must be a string when present.`));
    }
  }
  if (value.margin !== undefined) {
    if (!isRecord(value.margin)) problems.push(problem("/margin", "benchmark.margin", "`margin` must be an object of numbers."));
    else for (const [key, amount] of Object.entries(value.margin)) {
      if (!isCount(amount)) problems.push(problem(`/margin/${key}`, "benchmark.number", "A margin must be a finite number of at least 0."));
    }
  }
  const budgets = isRecord(value.budgets) ? value.budgets : undefined;
  if (budgets === undefined) problems.push(problem("/budgets", "benchmark.budgets", "`budgets` must map a record count to its cases."));
  const rows: Record<string, Record<string, DataBenchmarkBudgetRow>> = {};
  if (budgets !== undefined) {
    for (const records of Object.keys(budgets).sort((a, b) => Number(a) - Number(b))) {
      const path = `/budgets/${records}`;
      if (!/^\d+$/.test(records) || Number(records) < 1) {
        problems.push(problem(path, "benchmark.records", "A record count must be a whole number written as a string, such as \"10000\"."));
        continue;
      }
      const cases = budgets[records];
      if (!isRecord(cases)) {
        problems.push(problem(path, "benchmark.cases", "A record count must map to its cases."));
        continue;
      }
      const read: Record<string, DataBenchmarkBudgetRow> = {};
      for (const name of Object.keys(cases).sort()) {
        if (!DATA_BENCHMARK_CASES.includes(name as DataBenchmarkCase)) {
          problems.push(problem(`${path}/${name}`, "benchmark.case", `\`${name}\` is not one of ${DATA_BENCHMARK_CASES.map((entry) => `"${entry}"`).join(", ")}.`));
          continue;
        }
        const row = budgetRowOf(cases[name], `${path}/${name}`, problems);
        if (row !== undefined) read[name] = row;
      }
      rows[records] = read;
    }
  }
  if (problems.length !== 0) return { problems };
  return {
    budget: {
      budgets: rows,
      ...(value.note === undefined ? {} : { note: value.note as string }),
      ...(value.method === undefined ? {} : { method: value.method as string }),
      ...(value.margin === undefined ? {} : { margin: value.margin as Record<string, number> }),
    },
    problems,
  };
}

/** Keys a ratchet may carry; the two prose keys are optional and never read by the check. */
const RATCHET_KEYS = ["budgets", "method", "note"] as const;

/**
 * Reads one ratchet row: a metric-to-ceiling map. Every key must be one `DATA_BENCHMARK_METRICS` names, and every value
 * a finite number of at least zero. An unknown metric is refused at its path so a typo never sets no ceiling at all.
 */
function ratchetRowOf(value: unknown, path: string, problems: DataBenchmarkProblem[]): Partial<Record<DataBenchmarkMetric, number>> | undefined {
  if (!isRecord(value)) {
    problems.push(problem(path, "benchmark.ratchet-row", "A ratchet row must be an object from a metric name to a number."));
    return undefined;
  }
  const before = problems.length;
  for (const metric of Object.keys(value).sort()) {
    if (!DATA_BENCHMARK_METRICS.includes(metric as DataBenchmarkMetric)) {
      problems.push(problem(`${path}/${metric}`, "benchmark.unknown-key", `Unknown metric \`${metric}\`; a ceiling is one of ${DATA_BENCHMARK_METRICS.join(", ")}.`));
      continue;
    }
    if (!isCount(value[metric])) problems.push(problem(`${path}/${metric}`, "benchmark.number", `\`${metric}\` must be a finite number of at least 0.`));
  }
  if (problems.length !== before) return undefined;
  return Object.fromEntries(Object.entries(value)) as Partial<Record<DataBenchmarkMetric, number>>;
}

/**
 * Reads a ratchet from an untrusted document. Every key version 1 does not name is refused, each record count must be a
 * whole number and each case one of the four, and a document that fails returns every problem and no ratchet.
 */
export function readDataBenchmarkRatchet(value: unknown): DataBenchmarkRatchetResult {
  if (!isRecord(value)) {
    return { problems: [problem("", "benchmark.invalid", "A ratchet must be a JSON object with `budgets`.")] };
  }
  const problems: DataBenchmarkProblem[] = [];
  unknownKeys(value, RATCHET_KEYS, "", problems, "benchmark");
  for (const field of ["note", "method"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      problems.push(problem(`/${field}`, "benchmark.string", `\`${field}\` must be a string when present.`));
    }
  }
  const budgets = isRecord(value.budgets) ? value.budgets : undefined;
  if (budgets === undefined) problems.push(problem("/budgets", "benchmark.budgets", "`budgets` must map a record count to its cases."));
  const rows: Record<string, Record<string, Partial<Record<DataBenchmarkMetric, number>>>> = {};
  if (budgets !== undefined) {
    for (const records of Object.keys(budgets).sort((a, b) => Number(a) - Number(b))) {
      const path = `/budgets/${records}`;
      if (!/^\d+$/.test(records) || Number(records) < 1) {
        problems.push(problem(path, "benchmark.records", "A record count must be a whole number written as a string, such as \"10000\"."));
        continue;
      }
      const cases = budgets[records];
      if (!isRecord(cases)) {
        problems.push(problem(path, "benchmark.cases", "A record count must map to its cases."));
        continue;
      }
      const read: Record<string, Partial<Record<DataBenchmarkMetric, number>>> = {};
      for (const name of Object.keys(cases).sort()) {
        if (!DATA_BENCHMARK_CASES.includes(name as DataBenchmarkCase)) {
          problems.push(problem(`${path}/${name}`, "benchmark.case", `\`${name}\` is not one of ${DATA_BENCHMARK_CASES.map((entry) => `"${entry}"`).join(", ")}.`));
          continue;
        }
        const row = ratchetRowOf(cases[name], `${path}/${name}`, problems);
        if (row !== undefined) read[name] = row;
      }
      rows[records] = read;
    }
  }
  if (problems.length !== 0) return { problems };
  return {
    ratchet: {
      budgets: rows,
      ...(value.note === undefined ? {} : { note: value.note as string }),
      ...(value.method === undefined ? {} : { method: value.method as string }),
    },
    problems,
  };
}

/**
 * Checks a committed budget against its ratchet. A budget row above its ceiling is a regression and is a
 * `benchmark.ratchet-loosened` finding; a metric the ratchet names that the budget row no longer carries, or a whole case
 * it names that the budget dropped, is a `benchmark.ratchet-dropped` finding, because a dropped limit is a quiet
 * loosening. Findings are sorted by record count, then case, then metric, so two checks agree.
 *
 * `next` is the ratchet with each ceiling lowered to the committed row's own number where that number is below it, so a
 * caller writes it back after it lowers the budget and the next checkout can only tighten further. It is absent when a
 * limit loosened, because lowering the ratchet to hide a regression is exactly what the check exists to refuse.
 */
export function checkRatchet(budget: DataBenchmarkBudget, ratchet: DataBenchmarkRatchet): DataBenchmarkRatchetCheck {
  const findings: DataBenchmarkRatchetFinding[] = [];
  let tightened = 0;
  const recordsOrder = Object.keys(ratchet.budgets).map(Number).sort((a, b) => a - b);
  const next: Record<string, Record<string, Partial<Record<DataBenchmarkMetric, number>>>> = {};
  for (const records of recordsOrder) {
    const ceilingsByCase = ratchet.budgets[String(records)] ?? {};
    const budgetCases = budget.budgets[String(records)] ?? {};
    const nextCases: Record<string, Partial<Record<DataBenchmarkMetric, number>>> = {};
    for (const name of Object.keys(ceilingsByCase).sort() as DataBenchmarkCase[]) {
      const ceilings = ceilingsByCase[name] ?? {};
      const budgetRow = budgetCases[name];
      const nextRow: Partial<Record<DataBenchmarkMetric, number>> = {};
      for (const metric of DATA_BENCHMARK_METRICS) {
        const ceiling = ceilings[metric];
        if (ceiling === undefined) continue;
        const value = budgetRow?.[metric];
        if (value === undefined) {
          findings.push({
            code: "benchmark.ratchet-dropped",
            path: `/budgets/${records}/${name}`,
            message: `The budget no longer carries ${metric} at ${records}/${name}; the ratchet holds it at ${ceiling}. Restore the row or lower the ratchet.`,
            metric,
            records,
            case: name,
          });
          nextRow[metric] = ceiling;
          continue;
        }
        if (value > ceiling) {
          findings.push({
            code: "benchmark.ratchet-loosened",
            path: `/budgets/${records}/${name}/${metric}`,
            message: `${records}/${name} ${metric} is ${value}, above the ratchet's ${ceiling}; the budget may only tighten.`,
            metric,
            records,
            case: name,
          });
          nextRow[metric] = ceiling;
          continue;
        }
        if (value < ceiling) tightened += 1;
        nextRow[metric] = value;
      }
      nextCases[name] = nextRow;
    }
    next[String(records)] = nextCases;
  }
  const sorted = findings.sort(
    (a, b) =>
      a.records - b.records ||
      (a.case < b.case ? -1 : a.case > b.case ? 1 : 0) ||
      DATA_BENCHMARK_METRICS.indexOf(a.metric) - DATA_BENCHMARK_METRICS.indexOf(b.metric),
  );
  return {
    findings: sorted,
    ...(sorted.length === 0 ? { next: { budgets: next } } : {}),
    tightened,
  };
}

/** The ratchet a budget describes: every metric a committed row carries becomes its ceiling at the same number. */
export function ratchetOfBudget(budget: DataBenchmarkBudget): DataBenchmarkRatchet {
  const budgets: Record<string, Record<string, Partial<Record<DataBenchmarkMetric, number>>>> = {};
  for (const records of Object.keys(budget.budgets).sort((a, b) => Number(a) - Number(b))) {
    const cases = budget.budgets[records] ?? {};
    const row: Record<string, Partial<Record<DataBenchmarkMetric, number>>> = {};
    for (const name of Object.keys(cases).sort()) {
      const source = (cases[name] ?? {}) as Record<string, number | undefined>;
      const ceilings: Partial<Record<DataBenchmarkMetric, number>> = {};
      for (const metric of DATA_BENCHMARK_METRICS) {
        const value = source[metric];
        if (value !== undefined) ceilings[metric] = value;
      }
      row[name] = ceilings;
    }
    budgets[records] = row;
  }
  return { budgets };
}
