/**
 * The Test Architecture contract: the versioned `TestSuiteReport` that `npm test` writes to
 * `.mizzen/test-suites.json`.
 *
 * The suite splits the tests into three independent tiers. A `unit` test runs the engine in-process. A `contract`
 * test pins a versioned format, its schema, and its fixtures without building the artifact. A `package` test packs or
 * compiles the package and exercises the artifact a user installs. Naming the tier of a test file is the classifier's
 * job, so the split is one rule a reader checks instead of a folder a contributor has to remember.
 *
 * The report records each tier's outcome and its measured duration, so a slow tier shows up as a number rather than a
 * surprise in CI. A failing test is reported once, with its stable code and the source position the runner recorded,
 * instead of a wall of assertions.
 *
 * The runtime lives in `../testing/suites.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `TEST_SUITES_VERSION` in `version.ts`.
 */

/** The three independent tiers the test suite runs. */
export type TestSuiteId = "unit" | "contract" | "package";

/** Whether a tier passed: `failed` when at least one of its tests failed. */
export type TestSuiteStatus = "ok" | "failed";

/** One tier's outcome and its measured wall time. */
export interface TestSuite {
  /** The tier: `unit`, `contract`, or `package`. */
  readonly id: TestSuiteId;
  /** `failed` when at least one test in the tier failed; `ok` otherwise. */
  readonly status: TestSuiteStatus;
  /** How many tests ran in the tier. */
  readonly tests: number;
  /** How many passed. */
  readonly passed: number;
  /** How many failed. */
  readonly failed: number;
  /** How many were skipped or marked todo. */
  readonly skipped: number;
  /** Wall time the tier took, in whole milliseconds. It is a measurement, not a value two runs must agree on. */
  readonly ms: number;
}

/** One failing test, with the stable code and the source position the runner recorded. */
export interface TestSuiteFailure {
  /** The tier the failing test belongs to. */
  readonly suite: TestSuiteId;
  /** Stable identifier: always `test-suite.failed`. */
  readonly code: string;
  /** The test file, relative to the package root, when the runner recorded a position. */
  readonly file?: string;
  /** Line of the first failing assertion, when `file` is present. */
  readonly line?: number;
  /** Column of the first failing assertion, when `file` is present. */
  readonly column?: number;
  /** The test's name and the runner's first line of detail, in one sentence. */
  readonly message: string;
}

/** The report: every tier in canonical order, and every failing test, sorted. */
export interface TestSuiteReport {
  /** The tiers, one per {@link TestSuiteId}, in canonical order. */
  readonly suites: readonly TestSuite[];
  /** The failing tests, sorted by tier then source position; empty when the run passed. */
  readonly failures: readonly TestSuiteFailure[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer. */
export interface TestSuiteProblem {
  /** JSON Pointer to the offending value, such as `/suites/1/status`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `test-suite.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface TestSuiteParseResult {
  readonly report?: TestSuiteReport;
  readonly problems: readonly TestSuiteProblem[];
}
