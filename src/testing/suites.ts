/**
 * The Test Architecture runtime: it classifies a test file into one of three tiers, folds the runner's TAP output into a
 * versioned `TestSuiteReport`, and reads a serialized report back.
 *
 * The classifier is the whole seam. A `package` test compiles or packs the artifact and exercises it as a consumer; a
 * `contract` test pins a versioned format, its schema, and its checked-in fixtures; everything else is a `unit` test
 * that runs the engine in process. The rule reads only the file's location and its imports, so a contributor gets the
 * same tier locally and in CI without a list to keep in step.
 *
 * The report is derived from the test runner's own output, never a second measurement: each tier's counts and wall time
 * are summed from the TAP records the runner wrote, and a failing test keeps the code and source position the runner
 * recorded. The tiers, statuses, counts, and failures are deterministic; only `ms` measures time, so two runs of the
 * same tests agree on everything else.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type {
  TestSuite,
  TestSuiteFailure,
  TestSuiteId,
  TestSuiteParseResult,
  TestSuiteProblem,
  TestSuiteReport,
  TestSuiteStatus,
} from "../contracts/index.ts";
import { TEST_SUITES_VERSION } from "../contracts/version.ts";

/** Where `npm test` writes the report, relative to the package root. */
export const TEST_SUITES_PATH = ".mizzen/test-suites.json";

/** The three tiers, in the order the report lists them: the cheap, in-process tier first. */
export const TEST_SUITE_ORDER: readonly TestSuiteId[] = ["unit", "contract", "package"];

/** Where the test files live, relative to the package root. */
export const TEST_ROOT = "test";

/** The stable code every failing test is reported with. */
export const TEST_FAILURE_CODE = "test-suite.failed";

/**
 * Classifies one test file, by its path relative to the package root and the text of the file. A file under
 * `test/verified-change/` is a `package` test: that folder is where every case packs or compiles the artifact and runs it
 * as a consumer. A `*-contract.test.ts` or `*-spec.test.ts` file pins a versioned format, its schema, and its fixtures,
 * so it is a `contract` test. Everything else is a `unit` test. The compile check is the tie-break for a package test
 * outside that folder: a file that actually invokes `tsc` or `npm pack` builds the artifact, so it is a package test.
 */
export function suiteOf(relativeFile: string, text = ""): TestSuiteId {
  const path = relativeFile.split(sep).join("/");
  if (path.startsWith(`${TEST_ROOT}/verified-change/`)) return "package";
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (base.endsWith("-spec.test.ts") || base.endsWith("-contract.test.ts")) return "contract";
  // The narrow signal that a test builds the artifact: a tsc invocation or an `npm` pack/install, not a mention of one
  // in prose or the engine's own `pack` command.
  if (/typescript["'],?\s*["']bin["'],?\s*["']tsc|["']pack-destination["']|"npm",\s*\[\s*"(?:pack|install)"/.test(text)) return "package";
  return "unit";
}

/** True for a value the report may carry as a tier. */
function isSuiteId(value: string): value is TestSuiteId {
  return (TEST_SUITE_ORDER as readonly string[]).includes(value);
}

/**
 * One TAP record the runner wrote: the test's name, its outcome, the file and position it came from, its wall time, and
 * the first line of its failure detail. A record is assembled from a `# Subtest:` header, the `ok`/`not ok` result line,
 * and the `---` block that follows.
 */
export interface TapRecord {
  readonly name: string;
  readonly ok: boolean;
  readonly skip: boolean;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  readonly duration: number;
  readonly detail: string;
}

/** The first meaningful line of a failure's `error:` block, skipping the block-scalar marker and blank lines. */
function firstDetail(block: readonly string[], start: number): string {
  for (let index = start + 1; index < block.length; index += 1) {
    const line = (block[index] ?? "").trim();
    if (line !== "") return line;
  }
  return "";
}

/**
 * Parses a TAP stream into records. It reads only the fields a suite report needs: the result line, the `duration_ms`
 * field, and the `location` and `error` a failure carries. A run that crashes before a test registers yields the
 * file-level record Node writes, which is the case a reader cares about most.
 */
export function parseTap(stream: string): TapRecord[] {
  const records: TapRecord[] = [];
  const lines = stream.split(/\r?\n/);
  let header: string | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index] ?? "";
    const subtest = /^# Subtest: (.*)$/.exec(text);
    if (subtest) {
      header = subtest[1] ?? "";
      continue;
    }
    const result = /^(not ok|ok) \d+ - (.*?)(?: # (?:SKIP|TODO))?$/.exec(text);
    if (!result) continue;
    const ok = result[1] === "ok";
    const skip = / # (?:SKIP|TODO)$/.test(text);
    const name = (result[2] ?? "").trim();
    let duration = 0;
    let file: string | undefined;
    let line: number | undefined;
    let column: number | undefined;
    let detail = "";
    if ((lines[index + 1] ?? "").trim() === "---") {
      const block: string[] = [];
      index += 2;
      while (index < lines.length && (lines[index] ?? "").trim() !== "...") {
        block.push(lines[index] ?? "");
        index += 1;
      }
      for (let at = 0; at < block.length; at += 1) {
        const entry = block[at] ?? "";
        const elapsed = /^ {2}duration_ms: ([\d.]+)/.exec(entry);
        if (elapsed) duration = Number(elapsed[1]);
        const location = /^ {2}location: '(.*)'$/.exec(entry);
        if (location) {
          // The runner writes `file:line:column`; keep the three parts.
          const parts = /^(.*):(\d+):(\d+)$/.exec(location[1] ?? "");
          if (parts) {
            file = parts[1];
            line = Number(parts[2]);
            column = Number(parts[3]);
          } else {
            file = location[1];
          }
        }
        if (/^ {2}error: /.test(entry)) detail = firstDetail(block, at);
      }
    }
    records.push({
      name: header ?? name,
      ok,
      skip,
      ...(file === undefined ? {} : { file }),
      ...(line === undefined ? {} : { line }),
      ...(column === undefined ? {} : { column }),
      duration,
      detail,
    });
    header = undefined;
  }
  return records;
}

/** A path with its symlinks resolved, or the path itself when it no longer exists, so a comparison never throws. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** A test record's file, relative to the package root, or undefined when it is outside the package or unrecorded. */
function relativeOf(file: string, root: string): string | undefined {
  // The runner records a real path; the root a caller hands in may be reached through a symlink (macOS `/var` is
  // `/private/var`), so both sides are resolved before one is subtracted from the other.
  const path = relative(real(root), real(file)).split(sep).join("/");
  return path.startsWith("..") ? undefined : path;
}

/** The sort key every list of failures uses: tier, then file, then line, then message. */
function failureOrder(a: TestSuiteFailure, b: TestSuiteFailure): number {
  const tier = TEST_SUITE_ORDER.indexOf(a.suite) - TEST_SUITE_ORDER.indexOf(b.suite);
  if (tier !== 0) return tier;
  const file = (a.file ?? "").localeCompare(b.file ?? "");
  if (file !== 0) return file;
  return (a.line ?? 0) - (b.line ?? 0) || a.message.localeCompare(b.message);
}

/** One failing record as a report failure, keeping only the position the runner actually recorded. */
function failureOf(record: TapRecord, suite: TestSuiteId, relativeFile: string | undefined): TestSuiteFailure {
  const detail = record.detail === "" ? record.name : record.detail;
  const message = record.detail === "" || record.detail === record.name ? record.name : `${record.name}: ${detail}`;
  return {
    suite,
    code: TEST_FAILURE_CODE,
    ...(relativeFile === undefined ? {} : { file: relativeFile }),
    ...(record.line === undefined ? {} : { line: record.line }),
    ...(record.column === undefined ? {} : { column: record.column }),
    message,
  };
}

/** The counts the runner writes in its closing summary: the whole tier in one block. */
export interface TapSummary {
  readonly tests: number;
  readonly passed: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly skipped: number;
  readonly todo: number;
  readonly ms: number;
}

/** Reads the runner's closing summary, which counts every test in the stream, not only the ones it placed. */
export function parseSummary(stream: string): TapSummary {
  const summary: Record<string, number> = {};
  for (const match of stream.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)\s*$/gm)) {
    summary[match[1]!] = Number(match[2]);
  }
  return {
    tests: summary["tests"] ?? 0,
    passed: summary["pass"] ?? 0,
    failed: summary["fail"] ?? 0,
    cancelled: summary["cancelled"] ?? 0,
    skipped: summary["skipped"] ?? 0,
    todo: summary["todo"] ?? 0,
    ms: Math.round(summary["duration_ms"] ?? 0),
  };
}

/**
 * Folds one tier's TAP stream into its suite row and its failures. The counts come from the runner's summary, which is
 * exact for a whole tier; the failures come from the `not ok` records, each keeping the file and position Node recorded.
 * `cancelled` tests count as failed, because a cancelled test did not pass. A tier that reports a failure is `failed`,
 * even if the summary is inconsistent with the records.
 */
export function reportOfTier(stream: string, id: TestSuiteId, root: string): { suite: TestSuite; failures: TestSuiteFailure[] } {
  const summary = parseSummary(stream);
  const failures = parseTap(stream)
    .filter((record) => !record.ok && !record.skip)
    .map((record) => failureOf(record, id, record.file === undefined ? undefined : relativeOf(record.file, root)));
  const failed = Math.max(summary.failed + summary.cancelled, failures.length);
  const suite: TestSuite = {
    id,
    status: failed > 0 ? "failed" : "ok",
    tests: summary.tests,
    passed: summary.passed,
    failed,
    skipped: summary.skipped + summary.todo,
    ms: summary.ms,
  };
  return { suite, failures: failures.sort(failureOrder) };
}

/** One suite as JSON: its fields in a fixed order, so a report reads the same every time. */
function suiteJson(suite: TestSuite): Record<string, unknown> {
  return {
    id: suite.id,
    status: suite.status,
    tests: suite.tests,
    passed: suite.passed,
    failed: suite.failed,
    skipped: suite.skipped,
    ms: suite.ms,
  };
}

/** One failure as JSON: only the keys it has, so a failure without a position writes no empty fields. */
function failureJson(failure: TestSuiteFailure): Record<string, unknown> {
  return {
    suite: failure.suite,
    code: failure.code,
    ...(failure.file === undefined ? {} : { file: failure.file }),
    ...(failure.line === undefined ? {} : { line: failure.line }),
    ...(failure.column === undefined ? {} : { column: failure.column }),
    message: failure.message,
  };
}

/**
 * The report as JSON with a trailing newline. Suites are written in canonical order and failures are sorted, so two
 * reports for the same tests are byte-identical apart from the `ms` values, which measure time.
 */
export function serializeTestSuiteReport(report: TestSuiteReport): string {
  const byId = new Map(report.suites.map((suite) => [suite.id, suite]));
  const suites = TEST_SUITE_ORDER.map((id) => byId.get(id)).filter((suite): suite is TestSuite => suite !== undefined);
  const failures = [...report.failures].sort(failureOrder);
  return `${JSON.stringify({ version: TEST_SUITES_VERSION, suites: suites.map(suiteJson), failures: failures.map(failureJson) }, null, 2)}\n`;
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const REPORT_KEYS = ["version", "suites", "failures"] as const;
const SUITE_KEYS = ["id", "status", "tests", "passed", "failed", "skipped", "ms"] as const;
const FAILURE_KEYS = ["suite", "code", "file", "line", "column", "message"] as const;

const SUITE_STATUSES: ReadonlySet<TestSuiteStatus> = new Set(["ok", "failed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): TestSuiteProblem {
  return { path, code, message };
}

/** True for a whole number of at least 0. */
function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Validates one suite at `/suites/<i>`. */
function suiteProblems(value: unknown, path: string): TestSuiteProblem[] {
  if (!isRecord(value)) return [problem(path, "test-suite.suite", "Write every suite as { id, status, tests, passed, failed, skipped, ms }.")];
  const problems: TestSuiteProblem[] = [];
  if (Object.keys(value).some((key) => !(SUITE_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "test-suite.suite", "A suite names only id, status, tests, passed, failed, skipped, and ms."));
  }
  if (typeof value["id"] !== "string" || !isSuiteId(value["id"])) {
    problems.push(problem(`${path}/id`, "test-suite.suite", `Write id as one of ${TEST_SUITE_ORDER.join(", ")}.`));
  }
  if (typeof value["status"] !== "string" || !SUITE_STATUSES.has(value["status"] as TestSuiteStatus)) {
    problems.push(problem(`${path}/status`, "test-suite.suite", "Write status as ok or failed."));
  }
  for (const key of ["tests", "passed", "failed", "skipped", "ms"] as const) {
    if (!isCount(value[key])) problems.push(problem(`${path}/${key}`, "test-suite.count", `Write ${key} as a whole number of at least 0.`));
  }
  return problems;
}

/** Validates one failure at `/failures/<i>`. */
function failureProblems(value: unknown, path: string): TestSuiteProblem[] {
  if (!isRecord(value)) return [problem(path, "test-suite.failure", "Write every failure as { suite, code, message }.")];
  const problems: TestSuiteProblem[] = [];
  if (Object.keys(value).some((key) => !(FAILURE_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "test-suite.failure", "A failure names only suite, code, file, line, column, and message."));
  }
  if (typeof value["suite"] !== "string" || !isSuiteId(value["suite"])) {
    problems.push(problem(`${path}/suite`, "test-suite.failure", `Write suite as one of ${TEST_SUITE_ORDER.join(", ")}.`));
  }
  if (typeof value["code"] !== "string" || value["code"] === "") {
    problems.push(problem(`${path}/code`, "test-suite.failure", "Give every failure its stable code, such as test-suite.failed."));
  }
  if (typeof value["message"] !== "string" || value["message"] === "") {
    problems.push(problem(`${path}/message`, "test-suite.failure", "Give every failure a one-sentence message."));
  }
  if (value["file"] !== undefined && (typeof value["file"] !== "string" || value["file"] === "")) {
    problems.push(problem(`${path}/file`, "test-suite.failure", "Write file as a non-empty package-relative path, or leave it out."));
  }
  for (const key of ["line", "column"] as const) {
    if (value[key] !== undefined && (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1)) {
      problems.push(problem(`${path}/${key}`, "test-suite.failure", `Write ${key} as a whole number of at least 1, or leave it out.`));
    }
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly TestSuiteProblem[]): TestSuiteProblem[] {
  return [...problems].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0));
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown key, a wrong version, an
 * unknown tier or status, a negative count, or a failure without a code or message. Every problem is reported before
 * deciding, and a shape problem stops the report. A tier that appears twice, or a tier this version names that the
 * report omits, is refused too.
 */
export function parseTestSuiteReport(value: unknown): TestSuiteParseResult {
  if (!isRecord(value)) return { problems: [problem("", "test-suite.type", "Supply the report as a JSON object.")] };

  const problems: TestSuiteProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "test-suite.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== TEST_SUITES_VERSION) {
    problems.push(problem("/version", "test-suite.version", `Set version to ${TEST_SUITES_VERSION}; this release reads no other version.`));
  }

  const suites = value["suites"];
  if (!Array.isArray(suites)) {
    problems.push(problem("/suites", "test-suite.type", "Write suites as a list."));
  } else {
    suites.forEach((suite, index) => problems.push(...suiteProblems(suite, `/suites/${index}`)));
    if (problems.length === 0) {
      const seen = suites.map((suite) => (suite as { id: string }).id);
      const unique = new Set(seen);
      if (unique.size !== seen.length) problems.push(problem("/suites", "test-suite.duplicate-suite", "Name each tier once; an id appears twice."));
      for (const id of TEST_SUITE_ORDER) {
        if (!unique.has(id)) problems.push(problem("/suites", "test-suite.missing-suite", `List the ${id} tier; the report names every tier.`));
      }
    }
  }

  const failures = value["failures"];
  if (!Array.isArray(failures)) {
    problems.push(problem("/failures", "test-suite.type", "Write failures as a list; leave it empty when the run passed."));
  } else {
    failures.forEach((failure, index) => problems.push(...failureProblems(failure, `/failures/${index}`)));
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { report: value as unknown as TestSuiteReport, problems: [] };
}

/** The report a previous `npm test` wrote under `root`, or undefined when it wrote none or the file is not readable. */
export function readTestSuiteReport(root: string): TestSuiteReport | undefined {
  const file = join(root, TEST_SUITES_PATH);
  if (!existsSync(file)) return undefined;
  return parseTestSuiteReport(JSON.parse(readFileSync(file, "utf8"))).report;
}

/** A human summary of one report: one line per tier, then the failures, so a terminal shows the split at a glance. */
export function formatTestSuiteReport(report: TestSuiteReport): string {
  const lines = report.suites.map(
    (suite) =>
      `${suite.id.padEnd(8)} ${suite.status === "ok" ? "ok" : "FAIL"}  ${String(suite.tests).padStart(5)} tests  ${String(suite.failed).padStart(3)} failed  ${String(suite.skipped).padStart(3)} skipped  ${String(suite.ms).padStart(7)} ms`,
  );
  for (const failure of report.failures) {
    const where =
      failure.file === undefined ? "" : `${failure.file}${failure.line === undefined ? "" : `:${failure.line}${failure.column === undefined ? "" : `:${failure.column}`}`}  `;
    lines.push(`  ${where}${failure.code}  ${failure.message}`);
  }
  return `${lines.join("\n")}\n`;
}

/** True when any tier failed, so a caller can decide the exit code from the report alone. */
export function reportFailed(report: TestSuiteReport): boolean {
  return report.suites.some((suite) => suite.status === "failed");
}
