/**
 * The production validation report: read an untrusted report, evaluate the pinned sites and workflows with the engine,
 * and compare the result with what was recorded. The report is one document a contributor diffs and commits; `mizzen
 * verify <dir> --validation <report>` refuses to pass when a pinned site no longer builds to the recorded hash, a
 * workflow removes a diagnostic the report recorded, a new error appears, a pack changes, or a case cannot run at all.
 *
 * Nothing here reads the network or a clock: the sites are checked in beside the report, and two evaluations of the
 * same sites compute the same report. Every recorded identity is derived from content, so a run at another absolute
 * path still matches.
 */
import { dirname, resolve } from "node:path";
import type {
  Diagnostic,
  ProductionValidation,
  ProductionValidationCase,
  ProductionValidationComparison,
  ProductionValidationDelta,
  ProductionValidationFinding,
  ProductionValidationPack,
  ProductionValidationProblem,
  ProductionValidationReadResult,
  ProductionValidationRunResult,
  ProductionValidationStatus,
  ProductionWorkflowKind,
} from "../contracts/index.ts";
import { canonicalJson } from "../data/lock.ts";

/** The document kind a report names, so a similarly shaped file is not read as one. */
export const PRODUCTION_VALIDATION_FORMAT = "mizzen-production-validation" as const;

const VERSION = 1;
const FORMAT = PRODUCTION_VALIDATION_FORMAT;

const REPORT_KEYS = ["cases", "format", "version"] as const;
const CASE_KEYS = ["build", "diagnostics", "files", "id", "pack", "site", "workflow"] as const;
const PACK_KEYS = ["digest", "format", "topic"] as const;
const FINDING_KEYS = ["file", "id", "line", "severity"] as const;
const WORKFLOWS: readonly ProductionWorkflowKind[] = ["build", "verify", "diff", "pack"];
const SEVERITIES = ["error", "warning", "info"] as const;
const PACK_FORMATS = ["markdown", "json"] as const;

/** The order a summary names statuses in, so the report reads the same whatever order the cases came in. */
const STATUS_ORDER: readonly ProductionValidationStatus[] = ["unchanged", "improved", "changed", "regressed", "missing"];

const HASH = /^[0-9a-f]{64}$/;

/** One workflow result reduced to the report case it records, or the reason it could not run. */
export type EvaluatedCase = { readonly case: ProductionValidationCase } | ProductionValidationProblem;

/** How a case's site and workflow are resolved and run, supplied by the caller so this module imports no CLI. */
export interface ProductionRunner {
  /**
   * Evaluates one case. `site` is the case's site folder already resolved against the report's folder. Returns the
   * reduced case (its `site` rewritten to the report-relative value), or the reason the case cannot run.
   */
  evaluate(entry: ProductionValidationCase, site: string): Promise<EvaluatedCase>;
}

/**
 * The report as its exact file text: canonical JSON, pretty-printed at two spaces with one trailing line feed. Keys are
 * sorted and every list is already ordered, so two evaluations of the same sites write the same bytes.
 */
export function validationJson(report: ProductionValidation): string {
  return `${JSON.stringify(JSON.parse(canonicalJson(report)), null, 2)}\n`;
}

/**
 * Reads an untrusted report document without reading any file. Every field must be one the contract names, the version
 * and format must match, cases ascend by id with no duplicate, and each case's diagnostics ascend by file then line then
 * id. A document that fails any rule returns every problem and no report.
 */
export function readProductionValidation(value: unknown): ProductionValidationReadResult {
  if (!isRecord(value)) {
    return { problems: [problem("", "production-validation.invalid", "A validation report must be a JSON object with `version`, `format`, and `cases`.")] };
  }
  const problems: ProductionValidationProblem[] = [];
  unknownKeys(value, REPORT_KEYS, "", problems);
  if (value.version !== VERSION) {
    problems.push(problem("/version", "production-validation.version", `Only production validation version ${VERSION} is supported; set \`version\` to ${VERSION}.`));
  }
  if (value.format !== FORMAT) {
    problems.push(problem("/format", "production-validation.format", `\`format\` must be "${FORMAT}".`));
  }
  const cases = casesOf(value.cases, problems);
  if (cases === undefined) return { problems };
  const report: ProductionValidation = { version: VERSION, format: FORMAT, cases };
  return problems.length === 0 ? { report, problems } : { problems };
}

/**
 * Evaluates every case in `report` against its pinned site and compares the result. A case that cannot run is a
 * `missing` delta and a positioned diagnostic, not a thrown error, so the report names every problem in one run.
 */
export async function runValidation(report: ProductionValidation, reportPath: string, runner: ProductionRunner): Promise<ProductionValidationRunResult> {
  const base = dirname(resolve(reportPath));
  const observed: ProductionValidationCase[] = [];
  const diagnostics: Diagnostic[] = [];
  const failures = new Map<string, ProductionValidationProblem>();
  for (const entry of report.cases) {
    const outcome = await runner.evaluate(entry, resolve(base, entry.site));
    if ("path" in outcome) {
      failures.set(entry.id, outcome);
      diagnostics.push(caseDiagnostic(outcome, entry.site));
      continue;
    }
    observed.push(outcome.case);
  }
  const comparison = compareValidation(report, observed, failures);
  return { observed: { version: VERSION, format: FORMAT, cases: observed }, comparison, diagnostics };
}

/**
 * Compares a recorded report with what a run observed, keyed on `id` so the order never changes a status. `missing` is a
 * recorded case the run could not evaluate; a case is `regressed` when a recorded error or warning is gone, a new error
 * or warning appears, or the build hash or file count differs; `improved` when a recorded error or warning is gone and
 * nothing new appears; `changed` when both directions appear or a change is neither.
 */
export function compareValidation(
  report: ProductionValidation,
  observed: readonly ProductionValidationCase[],
  failures: ReadonlyMap<string, ProductionValidationProblem> = new Map(),
): ProductionValidationComparison {
  const seen = new Map(observed.map((entry) => [entry.id, entry]));
  const cases: ProductionValidationDelta[] = [];
  for (const [index, before] of report.cases.entries()) {
    const failure = failures.get(before.id);
    const after = seen.get(before.id);
    if (failure !== undefined || after === undefined) {
      const reason = failure ?? problem(`/cases/${index}`, "production-validation.missing", `The run did not evaluate the ${before.id} case.`);
      cases.push({ id: before.id, status: "missing", problems: [{ ...reason, path: `/cases/${index}` }] });
      continue;
    }
    cases.push(compareCase(before, after, `/cases/${index}`));
  }
  for (const after of observed) {
    if (report.cases.some((entry) => entry.id === after.id)) continue;
    cases.push({ id: after.id, status: "changed", problems: [problem("/cases", "production-validation.unrecorded", `The run evaluated a case the report does not record: ${after.id}.`)] });
  }
  const missing = cases.filter((entry) => entry.status === "missing");
  return missing.length === 0
    ? { version: 1, comparable: true, reasons: [], cases }
    : { version: 1, comparable: false, reasons: missing.map((entry) => `${entry.id} did not run`), cases };
}

/** The report a command prints: one line per case, then a summary that names every case that did not pass. */
export function validationReport(comparison: ProductionValidationComparison, reportPath: string): string {
  const lines = [`production validation of ${reportPath}`];
  for (const entry of comparison.cases) {
    lines.push(`  ${entry.id}  ${entry.status}`);
    for (const detail of entry.problems) lines.push(`    ${detail.path}  ${detail.code}  ${detail.message}`);
  }
  const summary = STATUS_ORDER.map((status) => [status, comparison.cases.filter((entry) => entry.status === status).length] as const)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${status}`)
    .join(", ");
  const failed = comparison.cases
    .filter((entry) => entry.status === "regressed" || entry.status === "missing" || entry.status === "changed")
    .map((entry) => entry.id);
  lines.push(`${comparison.cases.length} cases: ${summary || "none"}.`);
  if (failed.length > 0) lines.push(`not passing: ${failed.join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

/** True when every case matches the report exactly or improved, so the command can exit 0. */
export function validationPasses(comparison: ProductionValidationComparison): boolean {
  return comparison.comparable && comparison.cases.every((entry) => entry.status === "unchanged" || entry.status === "improved");
}

/** The findings of a build or run, positioned, reduced to the sorted facts a report records. */
export function findingsOf(diagnostics: readonly Diagnostic[]): ProductionValidationFinding[] {
  return diagnostics
    .filter((finding) => finding.pos !== undefined)
    .map<ProductionValidationFinding>((finding) => ({ id: finding.id, severity: finding.severity, file: finding.pos!.file, line: finding.pos!.line }))
    .sort((a, b) => byCode(a.file, b.file) || a.line - b.line || byCode(a.id, b.id) || byCode(a.severity, b.severity));
}

/** Compares one case with its report and names every difference, worst direction first. */
function compareCase(before: ProductionValidationCase, after: ProductionValidationCase, base: string): ProductionValidationDelta {
  const problems: ProductionValidationProblem[] = [];
  let worse = false;
  let better = false;
  const note = (isWorse: boolean, path: string, message: string): void => {
    if (isWorse) worse = true;
    else better = true;
    problems.push(problem(path, isWorse ? "production-validation.regressed" : "production-validation.improved", message));
  };

  if (before.build !== undefined && after.build !== undefined && before.build !== after.build) {
    note(true, `${base}/build`, `The build hashes to ${after.build}, not the recorded ${before.build}.`);
  }
  if (before.files !== undefined && after.files !== undefined && before.files !== after.files) {
    note(true, `${base}/files`, `The build wrote ${after.files} files, not the recorded ${before.files}.`);
  }
  if (before.pack !== undefined && after.pack !== undefined) {
    const path = `${base}/pack/digest`;
    if (before.pack.topic !== after.pack.topic || before.pack.format !== after.pack.format) {
      note(true, `${base}/pack`, `The pack selects ${after.pack.format} of ${after.pack.topic}, not ${before.pack.format} of ${before.pack.topic}.`);
    } else if (before.pack.digest !== after.pack.digest) {
      note(true, path, `The ${before.pack.format} pack hashes to ${after.pack.digest}, not the recorded ${before.pack.digest}.`);
    }
  }

  const recorded = new Map(before.diagnostics.map((finding) => [findingKey(finding), finding]));
  const current = new Map(after.diagnostics.map((finding) => [findingKey(finding), finding]));
  after.diagnostics.forEach((finding, index) => {
    if (recorded.has(findingKey(finding))) return;
    note(finding.severity !== "info", `${base}/diagnostics/${index}`, `A finding the report did not record appeared: ${finding.id} at ${finding.file}:${finding.line}.`);
  });
  before.diagnostics.forEach((finding, index) => {
    if (current.has(findingKey(finding))) return;
    note(false, `${base}/diagnostics/${index}`, `A finding the report recorded is gone: ${finding.id} at ${finding.file}:${finding.line}.`);
  });

  const status: ProductionValidationStatus = problems.length === 0 ? "unchanged" : worse && better ? "changed" : worse ? "regressed" : "improved";
  return { id: before.id, status, problems };
}

/** The identity of a finding across runs: its id and its position, but not its message. */
function findingKey(finding: ProductionValidationFinding): string {
  return `${finding.id}\u0000${finding.file}\u0000${finding.line}`;
}

/** A diagnostic for a case that could not run, positioned at the site folder's first line. */
function caseDiagnostic(entry: ProductionValidationProblem, site: string): Diagnostic {
  return { id: entry.code, severity: "error", message: entry.message, pos: { file: site, line: 1, column: 1, endLine: 1, endColumn: 1 } };
}

/** Validates the `cases` array and each case; `undefined` when the array itself is not an array. */
function casesOf(value: unknown, problems: ProductionValidationProblem[]): ProductionValidationCase[] | undefined {
  if (!Array.isArray(value)) {
    problems.push(problem("/cases", "production-validation.shape", "`cases` must be an array, one entry per site and workflow."));
    return undefined;
  }
  const cases: ProductionValidationCase[] = [];
  let previous: string | undefined;
  value.forEach((entry, index) => {
    const at = `/cases/${index}`;
    if (!isRecord(entry)) {
      problems.push(problem(at, "production-validation.shape", "Each case must be an object."));
      return;
    }
    unknownKeys(entry, CASE_KEYS, at, problems);
    const id = text(entry.id, `${at}/id`, problems);
    const site = text(entry.site, `${at}/site`, problems);
    const workflow = workflowOf(entry.workflow, `${at}/workflow`, problems);
    if (id !== undefined && previous !== undefined && byCode(previous, id) >= 0) {
      problems.push(
        problem(
          `${at}/id`,
          "production-validation.unsorted",
          previous === id ? `The case \`${id}\` appears twice; a report records each case once.` : `Cases must ascend by id; \`${id}\` follows \`${previous}\`.`,
        ),
      );
    }
    if (id !== undefined) previous = id;
    const build = optionalHash(entry.build, `${at}/build`, problems);
    const files = optionalCount(entry.files, `${at}/files`, problems);
    const pack = entry.pack === undefined ? undefined : isRecord(entry.pack) ? packOf(entry.pack, `${at}/pack`, problems) : miss2(problems, `${at}/pack`);
    const diagnostics = findingsOf2(entry.diagnostics, `${at}/diagnostics`, problems);
    // A case records the fact its workflow produces: a build hash and file count for a build, a pack for a pack. A
    // case with neither is not a pin, so it is refused instead of comparing as unchanged.
    if (workflow === "pack") {
      if (pack === undefined) problems.push(problem(`${at}/pack`, "production-validation.missing", "A `pack` case must record its pack."));
    } else if (workflow !== undefined) {
      if (build === undefined) problems.push(problem(`${at}/build`, "production-validation.missing", `A \`${workflow}\` case must record its build hash.`));
      if (files === undefined) problems.push(problem(`${at}/files`, "production-validation.missing", `A \`${workflow}\` case must record its file count.`));
    }
    if (id === undefined || site === undefined || workflow === undefined || build === false || files === false || diagnostics === undefined) return;
    if (pack === false) return;
    cases.push({
      id,
      workflow,
      site,
      ...(build === undefined ? {} : { build }),
      ...(files === undefined ? {} : { files }),
      ...(pack === undefined ? {} : { pack }),
      diagnostics,
    });
  });
  return cases;
}

/** Validates a `pack` object: a topic, a format, and a digest. */
function packOf(value: Record<string, unknown>, base: string, problems: ProductionValidationProblem[]): ProductionValidationPack | false {
  unknownKeys(value, PACK_KEYS, base, problems);
  const topic = text(value.topic, `${base}/topic`, problems);
  const format = PACK_FORMATS.includes(value.format as (typeof PACK_FORMATS)[number]) ? (value.format as ProductionValidationPack["format"]) : undefined;
  if (format === undefined) problems.push(problem(`${base}/format`, "production-validation.shape", "`format` must be markdown or json."));
  const digest = hash(value.digest, `${base}/digest`, problems);
  return topic === undefined || format === undefined || digest === undefined ? false : { topic, format, digest };
}

/** Validates the `diagnostics` array and its ascending order. */
function findingsOf2(value: unknown, base: string, problems: ProductionValidationProblem[]): ProductionValidationFinding[] | undefined {
  if (!Array.isArray(value)) {
    problems.push(problem(base, "production-validation.shape", "`diagnostics` must be an array."));
    return undefined;
  }
  const findings: ProductionValidationFinding[] = [];
  let previous: ProductionValidationFinding | undefined;
  value.forEach((entry, index) => {
    const at = `${base}/${index}`;
    if (!isRecord(entry)) {
      problems.push(problem(at, "production-validation.shape", "Each finding must be an object."));
      return;
    }
    unknownKeys(entry, FINDING_KEYS, at, problems);
    const id = text(entry.id, `${at}/id`, problems);
    const file = text(entry.file, `${at}/file`, problems);
    const line = lineNumber(entry.line, `${at}/line`, problems);
    const severity = SEVERITIES.includes(entry.severity as (typeof SEVERITIES)[number]) ? (entry.severity as ProductionValidationFinding["severity"]) : undefined;
    if (severity === undefined) problems.push(problem(`${at}/severity`, "production-validation.shape", "`severity` must be error, warning, or info."));
    if (id === undefined || file === undefined || line === undefined || severity === undefined) return;
    const finding: ProductionValidationFinding = { id, severity, file, line };
    if (previous !== undefined && findingOrder(previous, finding) >= 0) problems.push(problem(at, "production-validation.unsorted", "Findings must ascend by file then line then id."));
    previous = finding;
    findings.push(finding);
  });
  return findings;
}

/** Reading order for findings: file, then line, then id. */
function findingOrder(a: ProductionValidationFinding, b: ProductionValidationFinding): number {
  return byCode(a.file, b.file) || a.line - b.line || byCode(a.id, b.id);
}

/** The workflow, one of the four names. */
function workflowOf(value: unknown, path: string, problems: ProductionValidationProblem[]): ProductionWorkflowKind | undefined {
  if (WORKFLOWS.includes(value as ProductionWorkflowKind)) return value as ProductionWorkflowKind;
  problems.push(problem(path, "production-validation.shape", "`workflow` must be build, verify, diff, or pack."));
  return undefined;
}

/** A required non-empty string. */
function text(value: unknown, path: string, problems: ProductionValidationProblem[]): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  problems.push(problem(path, "production-validation.shape", "Expected a non-empty string."));
  return undefined;
}

/** A SHA-256, 64 lowercase hex characters. */
function hash(value: unknown, path: string, problems: ProductionValidationProblem[]): string | undefined {
  if (typeof value === "string" && HASH.test(value)) return value;
  problems.push(problem(path, "production-validation.shape", "Expected 64 lowercase hexadecimal characters."));
  return undefined;
}

/** An optional SHA-256; `false` when the field is present but not a hash. */
function optionalHash(value: unknown, path: string, problems: ProductionValidationProblem[]): string | undefined | false {
  if (value === undefined) return undefined;
  const parsed = hash(value, path, problems);
  return parsed === undefined ? false : parsed;
}

/** A required non-negative integer. */
function count(value: unknown, path: string, problems: ProductionValidationProblem[]): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  problems.push(problem(path, "production-validation.shape", "Expected a non-negative integer."));
  return undefined;
}

/** A required 1-based line number. */
function lineNumber(value: unknown, path: string, problems: ProductionValidationProblem[]): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) return value;
  problems.push(problem(path, "production-validation.shape", "Expected a whole line number, at least 1."));
  return undefined;
}

/** An optional non-negative integer; `false` when the field is present but not a count. */
function optionalCount(value: unknown, path: string, problems: ProductionValidationProblem[]): number | undefined | false {
  if (value === undefined) return undefined;
  const parsed = count(value, path, problems);
  return parsed === undefined ? false : parsed;
}

/** Records a missing required object as `false` after reporting it. */
function miss2(problems: ProductionValidationProblem[], path: string): false {
  problems.push(problem(path, "production-validation.missing", "This field is required."));
  return false;
}

/** Refuses every field the contract does not name, in code point order. */
function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], base: string, problems: ProductionValidationProblem[]): void {
  for (const key of Object.keys(value).sort(byCode)) {
    if (!allowed.includes(key)) problems.push(problem(`${base}/${key}`, "production-validation.unknown-key", `Unknown field \`${key}\`; remove it or use a field the report contract names.`));
  }
}

/** Builds one problem. */
function problem(path: string, code: string, message: string): ProductionValidationProblem {
  return { path, code, message };
}

/** True for a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Sorts by code point so every platform reports the same order. */
function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
