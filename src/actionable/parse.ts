/**
 * Read an untrusted actionable report into {@link ActionableReport}, or explain every way it is malformed.
 *
 * The document is closed: version 1 names the top-level fields and every nested field below, so an unknown key is a
 * positioned problem rather than a silent drop. A wrong version, an unknown source, bottleneck kind, measure unit, or
 * cause kind, a value of the wrong type, a negative count, or a malformed position is refused at its own JSON Pointer.
 * Problems are sorted by path, code, and message, so a reversed document gives the same list.
 *
 * Parsing reads no file, clock, network, or model.
 */
import type {
  ActionableBottleneck,
  ActionableCause,
  ActionableReport,
  ActionableReportParseResult,
  ActionableReportProblem,
  ActionableSource,
} from "../contracts/actionable.ts";
import type { SourcePos } from "../contracts/source.ts";
import { ACTIONABLE_REPORT_VERSION } from "../contracts/version.ts";

/** Every top-level field version 1 names. */
const REPORT_KEYS = ["version", "source", "bottleneck", "rebuild", "fix", "failures"] as const;

/** The sources this version reads. */
const SOURCES: ReadonlySet<ActionableSource> = new Set(["trace", "build"]);

/** The bottleneck kinds this version reads. */
const BOTTLENECK_KINDS: ReadonlySet<ActionableBottleneck["kind"]> = new Set(["stage", "output"]);

/** The measure units this version reads. */
const MEASURE_UNITS: ReadonlySet<ActionableBottleneck["measure"]["unit"]> = new Set(["ms", "events", "causes"]);

/** The cause kinds this version reads. */
const CAUSE_KINDS: ReadonlySet<ActionableCause["kind"]> = new Set(["changed", "deleted", "renamed", "global", "unknown", "event"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): ActionableReportProblem {
  return { path, code, message };
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when a value is the non-empty string this version wants. */
function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Every key of `value` that version 1 does not name, at its own pointer. */
function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): ActionableReportProblem[] {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .sort(byCodePoint)
    .map((key) => {
      const where = path === "" ? `/${key}` : `${path}/${key}`;
      return problem(where, "actionable.unknown-key", `Remove ${where}; version ${ACTIONABLE_REPORT_VERSION} does not name that field.`);
    });
}

/** True for a source position this version may carry: a relative file and five consistent whole numbers. */
function isPos(value: unknown): value is SourcePos {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"] as const;
  if (Object.keys(value).some((key) => !(keys as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "" || value["file"].startsWith("/")) return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** Validates an optional position at `/…/pos`. */
function posProblems(value: unknown, path: string): ActionableReportProblem[] {
  if (value === undefined || isPos(value)) return [];
  return [problem(`${path}/pos`, "actionable.pos", "Write pos as { file, line, column, endLine, endColumn } with a relative file and whole numbers of at least 1.")];
}

/** Validates the bottleneck at `/bottleneck`. */
function bottleneckProblems(value: unknown): ActionableReportProblem[] {
  if (!isRecord(value)) return [problem("/bottleneck", "actionable.bottleneck", "Write bottleneck as { kind, id, detail, measure }.")];
  const problems = unknownKeys(value, ["kind", "id", "detail", "measure"], "/bottleneck");
  if (typeof value["kind"] !== "string" || !BOTTLENECK_KINDS.has(value["kind"] as ActionableBottleneck["kind"])) {
    problems.push(problem("/bottleneck/kind", "actionable.enum", 'Write bottleneck kind as "stage" or "output".'));
  }
  if (!nonEmpty(value["id"])) problems.push(problem("/bottleneck/id", "actionable.string", "Give the bottleneck a non-empty id: a stage, an output URL, or node."));
  if (!nonEmpty(value["detail"])) problems.push(problem("/bottleneck/detail", "actionable.string", "Give the bottleneck one sentence that says why it is first."));
  const measure = value["measure"];
  if (!isRecord(measure)) {
    problems.push(problem("/bottleneck/measure", "actionable.bottleneck", "Write measure as { unit, value }."));
  } else {
    problems.push(...unknownKeys(measure, ["unit", "value"], "/bottleneck/measure"));
    if (typeof measure["unit"] !== "string" || !MEASURE_UNITS.has(measure["unit"] as ActionableBottleneck["measure"]["unit"])) {
      problems.push(problem("/bottleneck/measure/unit", "actionable.enum", 'Write the unit as "ms", "events", or "causes".'));
    }
    if (typeof measure["value"] !== "number" || !Number.isInteger(measure["value"]) || (measure["value"] as number) < 0) {
      problems.push(problem("/bottleneck/measure/value", "actionable.number", "Write the measured value as a whole number of at least 0."));
    }
  }
  return problems;
}

/** Validates one cause at `/rebuild/<index>`. */
function causeProblems(value: unknown, path: string): ActionableReportProblem[] {
  if (!isRecord(value)) return [problem(path, "actionable.cause", "Write every cause as { kind, detail }, plus output and pos when known.")];
  const problems = unknownKeys(value, ["kind", "detail", "output", "pos"], path);
  if (typeof value["kind"] !== "string" || !CAUSE_KINDS.has(value["kind"] as ActionableCause["kind"])) {
    problems.push(problem(`${path}/kind`, "actionable.enum", `Write cause kind as one of ${[...CAUSE_KINDS].join(", ")}.`));
  }
  if (!nonEmpty(value["detail"])) problems.push(problem(`${path}/detail`, "actionable.string", "Give every cause one sentence that names it."));
  if (value["output"] !== undefined && !nonEmpty(value["output"])) problems.push(problem(`${path}/output`, "actionable.string", "Write output as the affected output or result, or leave it out."));
  problems.push(...posProblems(value["pos"], path));
  return problems;
}

/** Validates one fix at `/fix/<index>`. */
function fixProblems(value: unknown, path: string): ActionableReportProblem[] {
  if (!isRecord(value)) return [problem(path, "actionable.fix", "Write every fix as { code, detail }, plus pos when known.")];
  const problems = unknownKeys(value, ["code", "detail", "pos"], path);
  if (!nonEmpty(value["code"])) problems.push(problem(`${path}/code`, "actionable.string", "Give every fix a stable code."));
  if (!nonEmpty(value["detail"])) problems.push(problem(`${path}/detail`, "actionable.string", "Give every fix one concrete next action."));
  problems.push(...posProblems(value["pos"], path));
  return problems;
}

/** Validates one failure at `/failures/<index>`. */
function failureProblems(value: unknown, path: string): ActionableReportProblem[] {
  if (!isRecord(value)) return [problem(path, "actionable.failure", "Write every failure as { code, detail }, plus pos, sequence, or output when known.")];
  const problems = unknownKeys(value, ["code", "detail", "pos", "sequence", "output"], path);
  if (!nonEmpty(value["code"])) problems.push(problem(`${path}/code`, "actionable.string", "Give every failure a stable code."));
  if (!nonEmpty(value["detail"])) problems.push(problem(`${path}/detail`, "actionable.string", "Give every failure one sentence that says what failed."));
  problems.push(...posProblems(value["pos"], path));
  if (value["sequence"] !== undefined && (typeof value["sequence"] !== "number" || !Number.isInteger(value["sequence"]) || (value["sequence"] as number) < 0)) {
    problems.push(problem(`${path}/sequence`, "actionable.number", "Write sequence as the trace event's whole number, or leave it out."));
  }
  if (value["output"] !== undefined && !nonEmpty(value["output"])) problems.push(problem(`${path}/output`, "actionable.string", "Write output as the affected output, or leave it out."));
  return problems;
}

/** Every problem, in path then code then message order. */
function orderedProblems(problems: readonly ActionableReportProblem[]): ActionableReportProblem[] {
  return [...problems].sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message));
}

/**
 * Reads a serialized actionable report and rejects anything version 1 does not name. A shape problem stops the report,
 * because a report over a guessed shape is not the one a consumer reads.
 */
export function parseActionableReport(value: unknown): ActionableReportParseResult {
  if (!isRecord(value)) return { problems: [problem("", "actionable.type", "Supply the report as a JSON object.")] };
  const problems = unknownKeys(value, REPORT_KEYS, "");
  if (value["version"] !== ACTIONABLE_REPORT_VERSION) {
    problems.push(problem("/version", "actionable.version", `Set version to ${ACTIONABLE_REPORT_VERSION}; this release reads no other version.`));
  }
  if (typeof value["source"] !== "string" || !SOURCES.has(value["source"] as ActionableSource)) {
    problems.push(problem("/source", "actionable.enum", 'Write source as "trace" or "build".'));
  }
  problems.push(...bottleneckProblems(value["bottleneck"]));

  const rebuild = value["rebuild"];
  if (!Array.isArray(rebuild)) problems.push(problem("/rebuild", "actionable.type", "Write rebuild as a list of causes."));
  else rebuild.forEach((cause, index) => problems.push(...causeProblems(cause, `/rebuild/${index}`)));

  const fix = value["fix"];
  if (!Array.isArray(fix)) problems.push(problem("/fix", "actionable.type", "Write fix as a list of next actions."));
  else fix.forEach((entry, index) => problems.push(...fixProblems(entry, `/fix/${index}`)));

  const failures = value["failures"];
  if (!Array.isArray(failures)) problems.push(problem("/failures", "actionable.type", "Write failures as a list, empty when nothing failed."));
  else failures.forEach((entry, index) => problems.push(...failureProblems(entry, `/failures/${index}`)));

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { report: value as unknown as ActionableReport, problems: [] };
}

/** The report fields a producer computes, at the version this release writes. */
export type ActionableReportFields = Pick<ActionableReport, "source" | "bottleneck" | "rebuild" | "fix" | "failures">;

/** Builds one report at the current version from the fields a producer computed. */
export function actionableReport(fields: ActionableReportFields): ActionableReport {
  return { version: ACTIONABLE_REPORT_VERSION, ...fields };
}
