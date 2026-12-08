/**
 * The Long-Running Reliability report model: the versioned `SoakReport` shape, its serializer, its text form, and its
 * reader. It is the pure half of the soak — no build, no filesystem, no entry layer — so the CLI and a consumer read the
 * same bytes and the same diagnostics. The scenarios that run a build, a watcher, or a gateway live in `run.ts` and the
 * `src/cli` layer.
 *
 * Nothing here reads a clock or an unordered map: two runs over the same site serialize byte-identical reports.
 */
import type { SoakParseResult, SoakProblem, SoakReport, SoakScenario, SoakScenarioId } from "../contracts/index.ts";

/** Every scenario, in the order a report lists it. */
export const SOAK_SCENARIO_ORDER: readonly SoakScenarioId[] = [
  "repeated-builds",
  "watch-session",
  "concurrent-gateway",
  "crash-recovery",
];

/** The leak kinds a scenario may report, in the order a report lists them. */
export const SOAK_LEAK_KINDS = ["staging", "temporary", "lock", "resource"] as const;

/** One finished output's identity: the digest a scenario must reproduce and how many files it held. */
export interface OutputDigest {
  readonly digest: string;
  readonly files: number;
}

/** Where a failed scenario points: one output or state file, never absolute. */
export function soakPos(file: string) {
  return { file: file.split("\\").join("/"), line: 1, column: 1, endLine: 1, endColumn: 1 };
}

/** The non-empty leak rows, in canonical order. */
export function leaksOf(counts: { staging?: number; temporary?: number; lock?: number; resource?: number }): readonly { kind: "staging" | "temporary" | "lock" | "resource"; count: number }[] {
  const rows: { kind: "staging" | "temporary" | "lock" | "resource"; count: number }[] = [];
  for (const kind of ["staging", "temporary", "lock", "resource"] as const) {
    const count = counts[kind] ?? 0;
    if (count > 0) rows.push({ kind, count });
  }
  return rows;
}

/** A clean scenario: the reference bytes came back and nothing leaked. */
export function passed(id: SoakScenarioId, cycles: number, reference: OutputDigest): SoakScenario {
  return { id, status: "passed", cycles, digest: reference.digest, files: reference.files };
}

/** A scenario that failed: it names what it found, and the leaks it left when it left any. */
export function failed(id: SoakScenarioId, cycles: number, leaks: SoakScenario["leaks"], file: string): SoakScenario {
  return {
    id,
    status: "failed",
    cycles,
    ...(leaks === undefined || leaks.length === 0 ? {} : { leaks }),
    pos: soakPos(file),
  };
}

/** A pass, unless a leak was found, in which case the same scenario fails and names it. */
export function withLeaks(id: SoakScenarioId, cycles: number, reference: OutputDigest, leaks: SoakScenario["leaks"]): SoakScenario {
  if (leaks === undefined || leaks.length === 0) return passed(id, cycles, reference);
  return failed(id, cycles, leaks, ".");
}

/** One scenario with its fields in a fixed order. */
function scenarioJson(scenario: SoakScenario): SoakScenario {
  return {
    id: scenario.id,
    status: scenario.status,
    cycles: scenario.cycles,
    ...(scenario.digest === undefined ? {} : { digest: scenario.digest }),
    ...(scenario.files === undefined ? {} : { files: scenario.files }),
    ...(scenario.leaks === undefined ? {} : { leaks: scenario.leaks.map((leak) => ({ kind: leak.kind, count: leak.count })) }),
    ...(scenario.note === undefined ? {} : { note: scenario.note }),
    ...(scenario.pos === undefined ? {} : { pos: { file: scenario.pos.file, line: scenario.pos.line, column: scenario.pos.column, endLine: scenario.pos.endLine, endColumn: scenario.pos.endColumn } }),
  };
}

/**
 * The report as JSON with a trailing newline. Scenarios are written in canonical order, so two runs over the same site
 * are byte-identical whatever order the caller used.
 */
export function serializeSoakReport(report: SoakReport): string {
  const byId = new Map(report.scenarios.map((scenario) => [scenario.id, scenario] as const));
  const scenarios = SOAK_SCENARIO_ORDER.map((id) => byId.get(id)).filter((scenario): scenario is SoakScenario => scenario !== undefined);
  return `${JSON.stringify({ version: 1, digest: report.digest, scenarios: scenarios.map(scenarioJson) }, null, 2)}\n`;
}

/** The report as the text the CLI prints: the counts, then every scenario that did not pass. */
export function formatSoak(report: SoakReport): string {
  const counts = { passed: 0, failed: 0, skipped: 0 };
  for (const scenario of report.scenarios) counts[scenario.status] += 1;
  const lines = [
    `soak: ${report.scenarios.length} scenarios, ${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped`,
    `reference digest: ${report.digest}`,
  ];
  for (const scenario of report.scenarios.filter((candidate) => candidate.status !== "passed")) {
    const detail =
      scenario.note ??
      (scenario.leaks === undefined || scenario.leaks.length === 0
        ? undefined
        : scenario.leaks.map((leak) => `${leak.kind} ${leak.count}`).join(", "));
    lines.push(`  ${scenario.status}: ${scenario.id} (${scenario.cycles} cycles)${detail === undefined ? "" : `: ${detail}`}`);
  }
  return `${lines.join("\n")}\n`;
}

/** True when every scenario left the reference bytes exactly as they were and nothing behind. */
export function soakPasses(report: SoakReport): boolean {
  return report.scenarios.every((scenario) => scenario.status !== "failed");
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const REPORT_KEYS = ["version", "digest", "scenarios"] as const;
const SCENARIO_KEYS = ["id", "status", "cycles", "digest", "files", "leaks", "note", "pos"] as const;
const STATUSES: ReadonlySet<string> = new Set(["passed", "failed", "skipped"]);
const SCENARIOS: ReadonlySet<string> = new Set(SOAK_SCENARIO_ORDER);
const LEAK_KINDS: ReadonlySet<string> = new Set(SOAK_LEAK_KINDS);
const SHA256 = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): SoakProblem {
  return { path, code, message };
}

/** True for a source position a scenario may carry: five fields, with the end not before the start. */
function isPos(value: unknown): boolean {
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

/** Validates one scenario at `/scenarios/<i>`. */
function scenarioProblems(value: unknown, path: string): SoakProblem[] {
  if (!isRecord(value)) return [problem(path, "soak.scenario", "Write every scenario as { id, status, cycles }, plus digest, files, leaks, note, and pos when it has them.")];
  const problems: SoakProblem[] = [];
  if (Object.keys(value).some((key) => !(SCENARIO_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "soak.scenario", "A scenario names only id, status, cycles, digest, files, leaks, note, and pos."));
  }
  if (typeof value["id"] !== "string" || !SCENARIOS.has(value["id"] as string)) {
    problems.push(problem(`${path}/id`, "soak.scenario", `Write id as one of ${SOAK_SCENARIO_ORDER.join(", ")}.`));
  }
  if (typeof value["status"] !== "string" || !STATUSES.has(value["status"] as string)) {
    problems.push(problem(`${path}/status`, "soak.scenario", "Write status as passed, failed, or skipped."));
  }
  if (typeof value["cycles"] !== "number" || !Number.isInteger(value["cycles"]) || (value["cycles"] as number) < 1) {
    problems.push(problem(`${path}/cycles`, "soak.scenario", "Write cycles as a whole number of at least 1."));
  }
  if (value["digest"] !== undefined && (typeof value["digest"] !== "string" || !SHA256.test(value["digest"]))) {
    problems.push(problem(`${path}/digest`, "soak.scenario", "Write digest as 64 lowercase hex characters, or leave it out."));
  }
  if (value["files"] !== undefined && (typeof value["files"] !== "number" || !Number.isInteger(value["files"]) || (value["files"] as number) < 0)) {
    problems.push(problem(`${path}/files`, "soak.scenario", "Write files as a whole number of at least 0, or leave it out."));
  }
  if (value["leaks"] !== undefined) {
    if (!Array.isArray(value["leaks"])) problems.push(problem(`${path}/leaks`, "soak.scenario", "Write leaks as a list."));
    else {
      value["leaks"].forEach((leak, index) => {
        const at = `${path}/leaks/${index}`;
        if (!isRecord(leak)) {
          problems.push(problem(at, "soak.scenario", "Write every leak as { kind, count }."));
          return;
        }
        if (Object.keys(leak).some((key) => key !== "kind" && key !== "count")) {
          problems.push(problem(at, "soak.scenario", "A leak names only kind and count."));
        }
        if (typeof leak["kind"] !== "string" || !LEAK_KINDS.has(leak["kind"] as string)) {
          problems.push(problem(`${at}/kind`, "soak.scenario", `Write kind as one of ${SOAK_LEAK_KINDS.join(", ")}.`));
        }
        if (typeof leak["count"] !== "number" || !Number.isInteger(leak["count"]) || (leak["count"] as number) < 1) {
          problems.push(problem(`${at}/count`, "soak.scenario", "Write count as a whole number of at least 1."));
        }
      });
    }
  }
  if (value["note"] !== undefined && (typeof value["note"] !== "string" || value["note"] === "")) {
    problems.push(problem(`${path}/note`, "soak.scenario", "Write note as a non-empty sentence, or leave it out."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "soak.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  // A passed scenario names the bytes it reproduced; a failed one names where it found the failure; a skipped one
  // names why it could not run. A failed scenario names the leaks it found only when it leaked something: a build that
  // wrote the wrong bytes is a failure but not a leak.
  if (value["status"] === "passed" && value["digest"] === undefined) {
    problems.push(problem(`${path}/digest`, "soak.scenario", "A passed scenario names the digest it reproduced."));
  }
  if (value["status"] === "failed" && value["pos"] === undefined) {
    problems.push(problem(`${path}/pos`, "soak.scenario", "A failed scenario points at the state or output it found."));
  }
  if (value["status"] === "skipped" && value["note"] === undefined) {
    problems.push(problem(`${path}/note`, "soak.scenario", "A skipped scenario says why the platform cannot run it."));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly SoakProblem[]): SoakProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level key, a wrong version,
 * a malformed digest, an unknown scenario, status, or leak kind, and a scenario that does not name what its status
 * requires.
 */
export function parseSoakReport(value: unknown): SoakParseResult {
  if (!isRecord(value)) return { problems: [problem("", "soak.type", "Supply the report as a JSON object.")] };

  const problems: SoakProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "soak.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== 1) {
    problems.push(problem("/version", "soak.version", "Set version to 1; this release reads no other version."));
  }
  if (typeof value["digest"] !== "string" || !SHA256.test(value["digest"])) {
    problems.push(problem("/digest", "soak.digest", "Write digest as the 64 lowercase hex characters of the reference output."));
  }

  const scenarios = value["scenarios"];
  if (!Array.isArray(scenarios)) {
    problems.push(problem("/scenarios", "soak.type", "Write scenarios as a list."));
  } else {
    scenarios.forEach((scenario, index) => problems.push(...scenarioProblems(scenario, `/scenarios/${index}`)));
    if (problems.length === 0) {
      const seen = new Set(scenarios.map((scenario) => (scenario as SoakScenario).id));
      if (seen.size !== scenarios.length) problems.push(problem("/scenarios", "soak.duplicate-scenario", "Name each scenario once; an id appears twice."));
      for (const id of SOAK_SCENARIO_ORDER) {
        if (!seen.has(id)) problems.push(problem("/scenarios", "soak.missing-scenario", `List the ${id} scenario; the report names every scenario.`));
      }
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { report: value as unknown as SoakReport, problems: [] };
}
