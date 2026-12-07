/**
 * The real-world corpus: read a baseline, evaluate the pinned public sites with the shipped importers, and compare the
 * result with what was recorded. The baseline is one document a contributor diffs and commits; `mizzen import --corpus`
 * refuses to pass when an importer carries less of a pinned site than the baseline says it did, when a common error a
 * person still had to resolve appears again, or when a case cannot run at all. Nothing here reads the network or a clock:
 * the snapshots are checked in, and two evaluations of the same snapshots compute the same report.
 */
import { dirname, resolve } from "node:path";
import type {
  Diagnostic,
  RealWorldCorpus,
  RealWorldCorpusCase,
  RealWorldCorpusComparison,
  RealWorldCorpusCoverage,
  RealWorldCorpusDelta,
  RealWorldCorpusFinding,
  RealWorldCorpusProblem,
  RealWorldCorpusReadResult,
  RealWorldCorpusRunResult,
  RealWorldCorpusStatus,
} from "../contracts/index.ts";
import { REAL_WORLD_CORPUS_VERSION } from "../contracts/index.ts";
import { canonicalJson } from "../data/lock.ts";
import type { ImportAnalysis } from "./analyze.ts";
import type { AccuracyCounts } from "./accuracy.ts";
import { COVERAGE_MEASURES, type CoverageCounts } from "./coverage.ts";

/** The document kind a baseline names, so a similarly shaped file is not read as one. */
export const REAL_WORLD_CORPUS_FORMAT = "mizzen-real-world-corpus" as const;

const VERSION = REAL_WORLD_CORPUS_VERSION;
const FORMAT = REAL_WORLD_CORPUS_FORMAT;

const CORPUS_KEYS = ["cases", "format", "version"] as const;
const CASE_KEYS = ["accuracy", "coverage", "findings", "importer", "source"] as const;
const ACCURACY_KEYS = ["blocks", "files"] as const;
const COVERAGE_KEYS = ["after", "before"] as const;
const COUNTS_KEYS = ["approximate", "full", "manual"] as const;
const MEASURE_KEYS = ["assets", "blocks", "links", "unsupported"] as const;
const FINDING_KEYS = ["file", "id", "line", "severity"] as const;
const SEVERITIES = ["error", "warning", "info"] as const;

/** The order a summary names statuses in, so the report reads the same whatever order the cases came in. */
const STATUS_ORDER: readonly RealWorldCorpusStatus[] = ["unchanged", "improved", "changed", "regressed", "missing"];

/** One import result reduced to the baseline case it records, or the reason it could not run. */
export type EvaluatedCase = { readonly case: RealWorldCorpusCase } | RealWorldCorpusProblem;

/** How a case's importer is resolved and run, supplied by the caller so this module imports no CLI registry. */
export interface CorpusRunner {
  /**
   * Evaluates one case. `source` is the case's snapshot folder already resolved against the baseline's folder. Returns
   * the reduced case (its `source` rewritten to the baseline-relative value), or the reason the case cannot run.
   */
  evaluate(entry: RealWorldCorpusCase, source: string): Promise<EvaluatedCase>;
}

/**
 * The baseline as its exact file text: canonical JSON, pretty-printed at two spaces with one trailing line feed. Keys are
 * sorted and every list is already ordered, so two evaluations of the same snapshots write the same bytes, and a person
 * reviews a diff line by line.
 */
export function corpusJson(corpus: RealWorldCorpus): string {
  return `${JSON.stringify(JSON.parse(canonicalJson(corpus)), null, 2)}\n`;
}

/**
 * Reads an untrusted baseline document without reading any file. Every field must be one the contract names, the version
 * and format must match, every count is a non-negative integer, cases ascend by importer with no duplicate, and each
 * case's findings ascend by file then line then id. A document that fails any rule returns every problem and no corpus.
 */
export function readRealWorldCorpus(value: unknown): RealWorldCorpusReadResult {
  if (!isRecord(value)) {
    return { problems: [problem("", "real-world-corpus.invalid", "A baseline must be a JSON object with `version`, `format`, and `cases`.")] };
  }
  const problems: RealWorldCorpusProblem[] = [];
  unknownKeys(value, CORPUS_KEYS, "", problems);
  if (value.version !== VERSION) {
    problems.push(problem("/version", "real-world-corpus.version", `Only real-world corpus version ${VERSION} is supported; set \`version\` to ${VERSION}.`));
  }
  if (value.format !== FORMAT) {
    problems.push(problem("/format", "real-world-corpus.format", `\`format\` must be "${FORMAT}".`));
  }
  const cases = casesOf(value.cases, problems);
  if (cases === undefined) return { problems };
  const corpus: RealWorldCorpus = { version: VERSION, format: FORMAT, cases };
  return problems.length === 0 ? { corpus, problems } : { problems };
}

/**
 * Evaluates every case in `baseline` against its pinned snapshot and compares the result. A case that cannot run is a
 * `missing` delta and a positioned diagnostic, not a thrown error, so the report names every problem in one run. A case
 * that ran keeps its findings in the observed corpus; they are the baseline's own content, not diagnostics of the check.
 */
export async function runCorpus(baseline: RealWorldCorpus, baselinePath: string, runner: CorpusRunner): Promise<RealWorldCorpusRunResult> {
  const base = dirname(resolve(baselinePath));
  const observed: RealWorldCorpusCase[] = [];
  const diagnostics: Diagnostic[] = [];
  const failures = new Map<string, RealWorldCorpusProblem>();
  for (const entry of baseline.cases) {
    const outcome = await runner.evaluate(entry, resolve(base, entry.source));
    if ("path" in outcome) {
      failures.set(entry.importer, outcome);
      diagnostics.push(caseDiagnostic(outcome, entry.source));
      continue;
    }
    observed.push(outcome.case);
  }
  const comparison = compareCorpus(baseline, observed, failures);
  return { observed: { version: VERSION, format: FORMAT, cases: observed }, comparison, diagnostics };
}

/**
 * Compares a recorded baseline with what a run observed, keyed on `importer` so the order reports list cases in never
 * matters. `missing` is a baseline case the run could not evaluate; a case is `regressed` when any difference is for the
 * worse, `improved` when every difference is for the better, and `changed` when both directions appear or a change is
 * neither (a moved finding at the same count). Whether a change is worse is fixed per measure: more `manual` is worse,
 * fewer `full` is worse, a lower post-conversion coverage measure is worse, and a new error or warning finding is worse.
 */
export function compareCorpus(
  baseline: RealWorldCorpus,
  observed: readonly RealWorldCorpusCase[],
  failures: ReadonlyMap<string, RealWorldCorpusProblem> = new Map(),
): RealWorldCorpusComparison {
  const seen = new Map(observed.map((entry) => [entry.importer, entry]));
  const cases: RealWorldCorpusDelta[] = [];
  for (const [index, before] of baseline.cases.entries()) {
    const failure = failures.get(before.importer);
    const after = seen.get(before.importer);
    if (failure !== undefined || after === undefined) {
      const reason = failure ?? problem(`/cases/${index}`, "real-world-corpus.missing", `The run did not evaluate the ${before.importer} case.`);
      cases.push({ importer: before.importer, status: "missing", problems: [{ ...reason, path: `/cases/${index}` }] });
      continue;
    }
    cases.push(compareCase(before, after, `/cases/${index}`));
  }
  for (const after of observed) {
    if (baseline.cases.some((entry) => entry.importer === after.importer)) continue;
    cases.push({ importer: after.importer, status: "changed", problems: [problem("/cases", "real-world-corpus.unrecorded", `The run evaluated an importer the baseline does not record: ${after.importer}.`)] });
  }
  const missing = cases.filter((entry) => entry.status === "missing");
  return missing.length === 0
    ? { version: 1, comparable: true, reasons: [], cases }
    : { version: 1, comparable: false, reasons: missing.map((entry) => `${entry.importer} did not run`), cases };
}

/** The report a command prints: one line per case, then a summary that names every importer that did not pass. */
export function corpusReport(comparison: RealWorldCorpusComparison, baselinePath: string): string {
  const lines = [`real-world corpus of ${baselinePath}`];
  for (const entry of comparison.cases) {
    lines.push(`  ${entry.importer}  ${entry.status}`);
    for (const detail of entry.problems) lines.push(`    ${detail.path}  ${detail.code}  ${detail.message}`);
  }
  const summary = STATUS_ORDER.map((status) => [status, comparison.cases.filter((entry) => entry.status === status).length] as const)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${status}`)
    .join(", ");
  const failed = comparison.cases
    .filter((entry) => entry.status === "regressed" || entry.status === "missing" || entry.status === "changed")
    .map((entry) => entry.importer);
  lines.push(`${comparison.cases.length} cases: ${summary || "none"}.`);
  if (failed.length > 0) lines.push(`not passing: ${failed.join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

/** True when every case matches the baseline exactly or improved, so the command can exit 0. */
export function corpusPasses(comparison: RealWorldCorpusComparison): boolean {
  return comparison.comparable && comparison.cases.every((entry) => entry.status === "unchanged" || entry.status === "improved");
}

/** Reduces one import's report into a baseline case, keeping the given baseline-relative `source`. */
export function caseOf(importer: string, source: string, analysis: ImportAnalysis): RealWorldCorpusCase {
  const findings = analysis.diagnostics
    .filter((finding) => finding.pos !== undefined)
    .map<RealWorldCorpusFinding>((finding) => ({ id: finding.id, severity: finding.severity, file: finding.pos!.file, line: finding.pos!.line }))
    .sort((a, b) => byCode(a.file, b.file) || a.line - b.line || byCode(a.id, b.id) || byCode(a.severity, b.severity));
  return {
    importer,
    source,
    accuracy: { files: countsOf(analysis.accuracy.counts.files), blocks: countsOf(analysis.accuracy.counts.blocks) },
    coverage: { before: measureOf(analysis.coverage.totals.before), after: measureOf(analysis.coverage.totals.after) },
    findings,
  };
}

/** Compares one case with its baseline and names every difference, worst direction first. */
function compareCase(before: RealWorldCorpusCase, after: RealWorldCorpusCase, base: string): RealWorldCorpusDelta {
  const problems: RealWorldCorpusProblem[] = [];
  let worse = false;
  let better = false;
  const note = (isWorse: boolean, path: string, message: string): void => {
    if (isWorse) worse = true;
    else better = true;
    problems.push(problem(path, isWorse ? "real-world-corpus.regressed" : "real-world-corpus.improved", message));
  };

  for (const [scope, earlier, later] of [
    ["accuracy/files", before.accuracy.files, after.accuracy.files],
    ["accuracy/blocks", before.accuracy.blocks, after.accuracy.blocks],
  ] as const) {
    for (const key of COUNTS_KEYS) {
      if (earlier[key] === later[key]) continue;
      const isWorse = key === "manual" ? later[key] > earlier[key] : later[key] < earlier[key];
      note(isWorse, `${base}/${scope}/${key}`, `${scope} ${key} went from ${earlier[key]} to ${later[key]}.`);
    }
  }

  const coverageDelta: RealWorldCorpusCoverage = {
    blocks: after.coverage.after.blocks - before.coverage.after.blocks,
    links: after.coverage.after.links - before.coverage.after.links,
    assets: after.coverage.after.assets - before.coverage.after.assets,
    unsupported: after.coverage.after.unsupported - before.coverage.after.unsupported,
  };
  for (const measure of COVERAGE_MEASURES) {
    const delta = coverageDelta[measure];
    if (delta === 0) continue;
    note(delta < 0, `${base}/coverage/after/${measure}`, `coverage.after ${measure} went from ${before.coverage.after[measure]} to ${after.coverage.after[measure]}.`);
  }

  const recorded = new Set(before.findings.map(findingKey));
  const current = new Set(after.findings.map(findingKey));
  after.findings.forEach((finding, index) => {
    if (recorded.has(findingKey(finding))) return;
    note(finding.severity !== "info", `${base}/findings/${index}`, `A finding the baseline did not record appeared: ${finding.id} at ${finding.file}:${finding.line}.`);
  });
  before.findings.forEach((finding, index) => {
    if (current.has(findingKey(finding))) return;
    note(false, `${base}/findings/${index}`, `A finding the baseline recorded is gone: ${finding.id} at ${finding.file}:${finding.line}.`);
  });

  const status: RealWorldCorpusStatus = problems.length === 0 ? "unchanged" : worse && better ? "changed" : worse ? "regressed" : "improved";
  const changed = COVERAGE_MEASURES.some((measure) => coverageDelta[measure] !== 0);
  return { importer: before.importer, status, problems, ...(changed ? { coverageDelta } : {}) };
}

/** The identity of a finding across runs: its id and its position, but not its message. */
function findingKey(finding: RealWorldCorpusFinding): string {
  return `${finding.id}\u0000${finding.file}\u0000${finding.line}`;
}

/** A diagnostic for a case that could not run, positioned at the snapshot folder's first line. */
function caseDiagnostic(entry: RealWorldCorpusProblem, source: string): Diagnostic {
  return { id: entry.code, severity: "error", message: entry.message, pos: { file: source, line: 1, column: 1, endLine: 1, endColumn: 1 } };
}

/** Validates the `cases` array and each case; `undefined` when the array itself is not an array. */
function casesOf(value: unknown, problems: RealWorldCorpusProblem[]): RealWorldCorpusCase[] | undefined {
  if (!Array.isArray(value)) {
    problems.push(problem("/cases", "real-world-corpus.shape", "`cases` must be an array, one entry per importer."));
    return undefined;
  }
  const cases: RealWorldCorpusCase[] = [];
  let previous: string | undefined;
  value.forEach((entry, index) => {
    const at = `/cases/${index}`;
    if (!isRecord(entry)) {
      problems.push(problem(at, "real-world-corpus.shape", "Each case must be an object."));
      return;
    }
    unknownKeys(entry, CASE_KEYS, at, problems);
    const importer = text(entry.importer, `${at}/importer`, problems);
    const source = text(entry.source, `${at}/source`, problems);
    if (importer !== undefined && previous !== undefined && byCode(previous, importer) >= 0) {
      problems.push(
        problem(
          `${at}/importer`,
          "real-world-corpus.unsorted",
          previous === importer ? `The importer \`${importer}\` appears twice; a baseline records each importer once.` : `Cases must ascend by importer; \`${importer}\` follows \`${previous}\`.`,
        ),
      );
    }
    if (importer !== undefined) previous = importer;
    const accuracy = isRecord(entry.accuracy) ? accuracyOf(entry.accuracy, `${at}/accuracy`, problems) : miss(problems, `${at}/accuracy`);
    const coverage = isRecord(entry.coverage) ? coverageOf(entry.coverage, `${at}/coverage`, problems) : miss(problems, `${at}/coverage`);
    const findings = findingsOf(entry.findings, `${at}/findings`, problems);
    if (importer === undefined || source === undefined || accuracy === undefined || coverage === undefined || findings === undefined) return;
    cases.push({ importer, source, accuracy, coverage, findings });
  });
  return cases;
}

/** Validates `accuracy`: file and block counts. */
function accuracyOf(value: Record<string, unknown>, base: string, problems: RealWorldCorpusProblem[]): RealWorldCorpusCase["accuracy"] | undefined {
  unknownKeys(value, ACCURACY_KEYS, base, problems);
  const files = isRecord(value.files) ? countsOf2(value.files, `${base}/files`, problems) : miss(problems, `${base}/files`);
  const blocks = isRecord(value.blocks) ? countsOf2(value.blocks, `${base}/blocks`, problems) : miss(problems, `${base}/blocks`);
  return files === undefined || blocks === undefined ? undefined : { files, blocks };
}

/** Validates `coverage`: before and after measures. */
function coverageOf(value: Record<string, unknown>, base: string, problems: RealWorldCorpusProblem[]): RealWorldCorpusCase["coverage"] | undefined {
  unknownKeys(value, COVERAGE_KEYS, base, problems);
  const before = isRecord(value.before) ? measureOf2(value.before, `${base}/before`, problems) : miss(problems, `${base}/before`);
  const after = isRecord(value.after) ? measureOf2(value.after, `${base}/after`, problems) : miss(problems, `${base}/after`);
  return before === undefined || after === undefined ? undefined : { before, after };
}

/** Validates a `{ full, approximate, manual }` count object, refusing an unknown key. */
function countsOf2(value: Record<string, unknown>, base: string, problems: RealWorldCorpusProblem[]): RealWorldCorpusCase["accuracy"]["files"] | undefined {
  unknownKeys(value, COUNTS_KEYS, base, problems);
  const full = count(value.full, `${base}/full`, problems);
  const approximate = count(value.approximate, `${base}/approximate`, problems);
  const manual = count(value.manual, `${base}/manual`, problems);
  return full === undefined || approximate === undefined || manual === undefined ? undefined : { full, approximate, manual };
}

/** Validates a `{ blocks, links, assets, unsupported }` measure object, refusing an unknown key. */
function measureOf2(value: Record<string, unknown>, base: string, problems: RealWorldCorpusProblem[]): RealWorldCorpusCoverage | undefined {
  unknownKeys(value, MEASURE_KEYS, base, problems);
  const blocks = count(value.blocks, `${base}/blocks`, problems);
  const links = count(value.links, `${base}/links`, problems);
  const assets = count(value.assets, `${base}/assets`, problems);
  const unsupported = count(value.unsupported, `${base}/unsupported`, problems);
  return blocks === undefined || links === undefined || assets === undefined || unsupported === undefined
    ? undefined
    : { blocks, links, assets, unsupported };
}

/** Validates the `findings` array and its ascending order. */
function findingsOf(value: unknown, base: string, problems: RealWorldCorpusProblem[]): RealWorldCorpusFinding[] | undefined {
  if (!Array.isArray(value)) {
    problems.push(problem(base, "real-world-corpus.shape", "`findings` must be an array."));
    return undefined;
  }
  const findings: RealWorldCorpusFinding[] = [];
  let previous: RealWorldCorpusFinding | undefined;
  value.forEach((entry, index) => {
    const at = `${base}/${index}`;
    if (!isRecord(entry)) {
      problems.push(problem(at, "real-world-corpus.shape", "Each finding must be an object."));
      return;
    }
    unknownKeys(entry, FINDING_KEYS, at, problems);
    const id = text(entry.id, `${at}/id`, problems);
    const file = text(entry.file, `${at}/file`, problems);
    const line = count(entry.line, `${at}/line`, problems);
    const severity = SEVERITIES.includes(entry.severity as (typeof SEVERITIES)[number]) ? (entry.severity as RealWorldCorpusFinding["severity"]) : undefined;
    if (severity === undefined) problems.push(problem(`${at}/severity`, "real-world-corpus.shape", "`severity` must be error, warning, or info."));
    if (id === undefined || file === undefined || line === undefined || severity === undefined) return;
    const finding: RealWorldCorpusFinding = { id, severity, file, line };
    if (previous !== undefined && findingOrder(previous, finding) >= 0) problems.push(problem(at, "real-world-corpus.unsorted", "Findings must ascend by file then line then id."));
    previous = finding;
    findings.push(finding);
  });
  return findings;
}

/** Reading order for findings: file, then line, then id. */
function findingOrder(a: RealWorldCorpusFinding, b: RealWorldCorpusFinding): number {
  return byCode(a.file, b.file) || a.line - b.line || byCode(a.id, b.id);
}

/** A required text field. */
function text(value: unknown, path: string, problems: RealWorldCorpusProblem[]): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  problems.push(problem(path, "real-world-corpus.shape", "Expected a non-empty string."));
  return undefined;
}

/** A required non-negative integer. */
function count(value: unknown, path: string, problems: RealWorldCorpusProblem[]): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  problems.push(problem(path, "real-world-corpus.shape", "Expected a non-negative integer."));
  return undefined;
}

/** Records a missing required object and returns `undefined`. */
function miss(problems: RealWorldCorpusProblem[], path: string): undefined {
  problems.push(problem(path, "real-world-corpus.missing", "This field is required."));
  return undefined;
}

/** The accuracy counts of a report, always naming all three. */
function countsOf(counts: AccuracyCounts): RealWorldCorpusCase["accuracy"]["files"] {
  return { full: counts.full, approximate: counts.approximate, manual: counts.manual };
}

/** The coverage measures of a report, always naming all four. */
function measureOf(counts: CoverageCounts): RealWorldCorpusCoverage {
  return { blocks: counts.blocks, links: counts.links, assets: counts.assets, unsupported: counts.unsupported };
}

/** Refuses every field the contract does not name, in code point order. */
function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], base: string, problems: RealWorldCorpusProblem[]): void {
  for (const key of Object.keys(value).sort(byCode)) {
    if (!allowed.includes(key)) problems.push(problem(`${base}/${key}`, "real-world-corpus.unknown-key", `Unknown field \`${key}\`; remove it or use a field the baseline contract names.`));
  }
}

/** Builds one problem. */
function problem(path: string, code: string, message: string): RealWorldCorpusProblem {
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
