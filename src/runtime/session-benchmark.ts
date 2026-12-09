/**
 * Read and write the MCP and Session Efficiency benchmark document (`0213-gateway-efficiency`, #2224–#2227).
 *
 * A report is read as data: every key it names must be one version 1 names, every time must be a finite non-negative
 * number, every count must be a whole number in its allowed range, and every one of the four cases must appear exactly
 * once. A refused document returns every problem and no report, so a caller never scores a number it could not read.
 * The reader is the one place the key set lives, so the benchmark, the release gate, and a consumer refuse the same
 * document the same way.
 */
import type {
  SessionBenchmarkCase,
  SessionBenchmarkMeasurement,
  SessionBenchmarkParseResult,
  SessionBenchmarkProblem,
  SessionBenchmarkReport,
  SessionBenchmarkVersion,
} from "../contracts/session-benchmark.ts";
import { SESSION_BENCHMARK_VERSION } from "../contracts/version.ts";

/** The cases version 1 measures, in report order. */
export const SESSION_BENCHMARK_CASES: readonly SessionBenchmarkCase[] = ["startup", "snapshot", "session", "concurrent"];

/** The report's top-level keys; anything else is refused. */
const REPORT_KEYS = ["version", "node", "platform", "arch", "runs", "digest", "measurements"] as const;

/** The keys one measurement may carry. */
const MEASUREMENT_KEYS = ["case", "ms", "calls", "perCallMs", "fingerprints", "rebuilds"] as const;

/** True for a plain object, not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a finite number of at least zero. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** A problem at `path`. */
function problem(path: string, code: string, message: string): SessionBenchmarkProblem {
  return { path, code, message };
}

/** Refuses every key `value` holds that `allowed` does not name, in code-point order. */
function unknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  base: string,
  problems: SessionBenchmarkProblem[],
): void {
  for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!allowed.includes(key)) {
      problems.push(
        problem(`${base}/${key}`, "session-benchmark.unknown-key", `Unknown field \`${key}\`; remove it or use a field version 1 names.`),
      );
    }
  }
}

/** Reads one measurement. Every field is required; `calls` is at least one and the other counts may be zero. */
function measurementOf(
  value: unknown,
  path: string,
  problems: SessionBenchmarkProblem[],
): SessionBenchmarkMeasurement | undefined {
  if (!isRecord(value)) {
    problems.push(
      problem(path, "session-benchmark.measurement", "A measurement must be an object with `case`, `ms`, `calls`, `perCallMs`, `fingerprints`, and `rebuilds`."),
    );
    return undefined;
  }
  const before = problems.length;
  unknownKeys(value, MEASUREMENT_KEYS, path, problems);
  if (!SESSION_BENCHMARK_CASES.includes(value.case as SessionBenchmarkCase)) {
    problems.push(
      problem(`${path}/case`, "session-benchmark.case", `\`case\` must be one of ${SESSION_BENCHMARK_CASES.map((name) => `"${name}"`).join(", ")}.`),
    );
  }
  for (const field of ["ms", "perCallMs"] as const) {
    if (!isCount(value[field])) {
      problems.push(problem(`${path}/${field}`, "session-benchmark.number", `\`${field}\` must be a finite number of at least 0.`));
    }
  }
  if (!isCount(value.calls) || !Number.isInteger(value.calls) || (value.calls as number) < 1) {
    problems.push(problem(`${path}/calls`, "session-benchmark.calls", "`calls` must be a whole number of at least 1."));
  }
  for (const field of ["fingerprints", "rebuilds"] as const) {
    if (!isCount(value[field]) || !Number.isInteger(value[field])) {
      problems.push(problem(`${path}/${field}`, "session-benchmark.count", `\`${field}\` must be a whole number of at least 0.`));
    }
  }
  if (problems.length !== before) return undefined;
  return {
    case: value.case as SessionBenchmarkCase,
    ms: value.ms as number,
    calls: value.calls as number,
    perCallMs: value.perCallMs as number,
    fingerprints: value.fingerprints as number,
    rebuilds: value.rebuilds as number,
  };
}

/** Sorts problems by path, then code, so two reads of one document report them the same way. */
function sortedProblems(problems: readonly SessionBenchmarkProblem[]): SessionBenchmarkProblem[] {
  return [...problems].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** Reads every measurement, refusing a duplicate case, and names any case the document left out. */
function measurementsOf(value: unknown, problems: SessionBenchmarkProblem[]): SessionBenchmarkMeasurement[] {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push(problem("/measurements", "session-benchmark.measurements", "`measurements` must be a non-empty array, one entry per case."));
    return [];
  }
  const rows: SessionBenchmarkMeasurement[] = [];
  const seen = new Set<SessionBenchmarkCase>();
  for (const [index, entry] of value.entries()) {
    // A case the document named is present even when its row is invalid, so a bad row never reads as a missing case;
    // the same set catches a duplicate before the second row is read.
    const named = isRecord(entry) && SESSION_BENCHMARK_CASES.includes(entry.case as SessionBenchmarkCase)
      ? (entry.case as SessionBenchmarkCase)
      : undefined;
    if (named !== undefined) {
      if (seen.has(named)) {
        problems.push(problem(`/measurements/${index}/case`, "session-benchmark.duplicate-case", `\`${named}\` appears more than once; each case appears exactly once.`));
        continue;
      }
      seen.add(named);
    }
    const row = measurementOf(entry, `/measurements/${index}`, problems);
    if (row !== undefined) rows.push(row);
  }
  for (const name of SESSION_BENCHMARK_CASES) {
    if (!seen.has(name)) {
      problems.push(problem("/measurements", "session-benchmark.missing-case", `Missing the \`${name}\` measurement; every case appears exactly once.`));
    }
  }
  return rows;
}

/**
 * Reads a report from an untrusted document. Every key version 1 does not name is refused, every number and count is
 * checked, and every case must appear once; a document that fails returns every problem and no report.
 */
export function readSessionBenchmarkReport(value: unknown): SessionBenchmarkParseResult {
  if (!isRecord(value)) {
    return {
      problems: [
        problem("", "session-benchmark.type", "A report must be a JSON object with `version`, `node`, `platform`, `arch`, `runs`, `digest`, and `measurements`."),
      ],
    };
  }
  const problems: SessionBenchmarkProblem[] = [];
  unknownKeys(value, REPORT_KEYS, "", problems);
  if (value.version !== SESSION_BENCHMARK_VERSION) {
    problems.push(problem("/version", "session-benchmark.version", `\`version\` must be ${SESSION_BENCHMARK_VERSION}.`));
  }
  for (const field of ["node", "platform", "arch"] as const) {
    if (typeof value[field] !== "string" || value[field] === "") {
      problems.push(problem(`/${field}`, "session-benchmark.string", `\`${field}\` must be a non-empty string.`));
    }
  }
  if (!isCount(value.runs) || !Number.isInteger(value.runs) || (value.runs as number) < 1) {
    problems.push(problem("/runs", "session-benchmark.runs", "`runs` must be a whole number of at least 1."));
  }
  if (typeof value.digest !== "string" || !/^[0-9a-f]{64}$/.test(value.digest)) {
    problems.push(problem("/digest", "session-benchmark.digest", "`digest` must be a SHA-256 written as 64 lowercase hexadecimal characters."));
  }
  const measurements = measurementsOf(value.measurements, problems);
  if (problems.length !== 0) return { problems: sortedProblems(problems) };
  return {
    report: {
      version: SESSION_BENCHMARK_VERSION,
      node: value.node as string,
      platform: value.platform as string,
      arch: value.arch as string,
      runs: value.runs as number,
      digest: value.digest as string,
      measurements,
    },
    problems,
  };
}

/** One measurement with its fields in a fixed order. */
function measurementJson(row: SessionBenchmarkMeasurement): SessionBenchmarkMeasurement {
  return {
    case: row.case,
    ms: row.ms,
    calls: row.calls,
    perCallMs: row.perCallMs,
    fingerprints: row.fingerprints,
    rebuilds: row.rebuilds,
  };
}

/** The report as JSON with a trailing newline, measurements in canonical order, so two runs differ only in times. */
export function serializeSessionBenchmarkReport(report: SessionBenchmarkReport): string {
  const byCase = new Map(report.measurements.map((row) => [row.case, row] as const));
  const measurements = SESSION_BENCHMARK_CASES.map((name) => byCase.get(name)).filter(
    (row): row is SessionBenchmarkMeasurement => row !== undefined,
  );
  return `${JSON.stringify(
    {
      version: SESSION_BENCHMARK_VERSION,
      node: report.node,
      platform: report.platform,
      arch: report.arch,
      runs: report.runs,
      digest: report.digest,
      measurements: measurements.map(measurementJson),
    },
    null,
    2,
  )}\n`;
}

/** The report as one human line for stderr: the digest and each case's time and work counts. */
export function formatSessionBenchmark(report: SessionBenchmarkReport): string {
  const cases = report.measurements
    .map((row) => `${row.case} ${row.ms.toFixed(1)}ms/${row.calls} (${row.fingerprints} walks, ${row.rebuilds} builds)`)
    .join(", ");
  return `session benchmark: ${cases}; output digest ${report.digest.slice(0, 12)}\n`;
}
