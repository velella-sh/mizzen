/**
 * The Support and Backport Policy runtime (#2280): reads the version 1 support matrix, computes the end of each
 * release's support and backport window, renders the matrix block `SECURITY.md` carries, and checks that the matrix,
 * `SECURITY.md`, and `package.json` agree.
 *
 * The reader is deterministic and offline: it sorts releases newest first, reads no clock, and points each refusal at
 * the JSON Pointer that justifies it or at the line of `SECURITY.md` that disagrees.
 */
import type {
  SupportMatrix,
  SupportMatrixParseResult,
  SupportPolicyInput,
  SupportPolicyReport,
  SupportProblem,
  SupportRelease,
  SupportReleaseRow,
} from "../contracts/support-policy.ts";
import { SUPPORT_POLICY_VERSION } from "../contracts/version.ts";

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const KEYS = ["version", "node", "supportMonths", "securityBackportMonths", "releases"] as const;
const RELEASE_KEYS = ["version", "released", "securityBackport"] as const;

/** The release version and Node.js engines range shapes version 1 reads. */
const RELEASE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const NODE_RANGE = /^>=\d+(?:\.\d+){0,2}$/u;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** The markers around the rendered matrix block in `SECURITY.md`. */
export const SUPPORT_MATRIX_START = "<!-- support-policy:start -->";
export const SUPPORT_MATRIX_END = "<!-- support-policy:end -->";

function problem(path: string, code: string, message: string, line?: number, column?: number): SupportProblem {
  return {
    path,
    code,
    message,
    ...(line === undefined ? {} : { line, ...(column === undefined ? {} : { column }) }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Escapes one JSON Pointer segment so a key containing `~` or `/` resolves to the field it names. */
function pointerSegment(key: string): string {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  return (left[0]! - right[0]!) || (left[1]! - right[1]!) || (left[2]! - right[2]!);
}

function orderedReleases(releases: readonly SupportRelease[]): SupportRelease[] {
  return [...releases].sort((a, b) => compareVersions(b.version, a.version));
}

function orderedProblems(problems: readonly SupportProblem[]): SupportProblem[] {
  return [...problems].sort(
    (a, b) => byCode(a.path, b.path) || byCode(a.code, b.code) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0),
  );
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isDate(value: string): boolean {
  const match = DATE.exec(value);
  if (match === null) return false;
  const year = Number(match[1]!);
  const month = Number(match[2]!);
  const day = Number(match[3]!);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const index = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const nextDay = Math.min(day, daysInMonth(nextYear, nextMonth));
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-${String(nextDay).padStart(2, "0")}`;
}

/** The problems one release entry at `/releases/<i>` has. */
function releaseProblems(value: unknown, path: string): SupportProblem[] {
  if (!isRecord(value)) return [problem(path, "support.type", "Write every release as { version, released, securityBackport }.")];
  const problems: SupportProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(RELEASE_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${pointerSegment(key)}`, "support.unknown-key", `Remove ${key}; version 1 does not name that release field.`));
    }
  }
  if (typeof value["version"] !== "string" || !RELEASE.test(value["version"])) {
    problems.push(problem(`${path}/version`, "support.version-format", "Write version as a release version like `0.2.13`."));
  }
  if (typeof value["released"] !== "string" || !isDate(value["released"])) {
    problems.push(problem(`${path}/released`, "support.released", "Write released as a real date `YYYY-MM-DD`."));
  }
  if (typeof value["securityBackport"] !== "boolean") {
    problems.push(problem(`${path}/securityBackport`, "support.security-backport", "Write securityBackport as true or false."));
  }
  return problems;
}

/**
 * Reads a serialized support matrix and rejects anything version 1 does not name: a wrong version, an unsupported
 * Node.js range, a bad period, an unknown key, a malformed release, a bad date, or a duplicate version. An invalid
 * document returns problems and no matrix, never a partially valid one.
 */
export function parseSupportMatrix(value: unknown): SupportMatrixParseResult {
  if (!isRecord(value)) return { problems: [problem("", "support.type", "Supply the support matrix as a JSON object.")] };
  const problems: SupportProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${pointerSegment(key)}`, "support.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== SUPPORT_POLICY_VERSION) {
    problems.push(problem("/version", "support.version", `Set version to ${SUPPORT_POLICY_VERSION}; this release reads no other version.`));
  }
  if (typeof value["node"] !== "string" || !NODE_RANGE.test(value["node"])) {
    problems.push(problem("/node", "support.node", "Write node as an engines range like `>=24`."));
  }
  const supportMonths = value["supportMonths"];
  const validSupportMonths = typeof supportMonths === "number" && Number.isInteger(supportMonths) && supportMonths >= 1;
  if (!validSupportMonths) {
    problems.push(problem("/supportMonths", "support.support-months", "Write supportMonths as a positive whole number of months."));
  }
  const securityMonths = value["securityBackportMonths"];
  if (typeof securityMonths !== "number" || !Number.isInteger(securityMonths) || securityMonths < 1) {
    problems.push(problem("/securityBackportMonths", "support.security-months", "Write securityBackportMonths as a positive whole number of months."));
  } else if (validSupportMonths && securityMonths < (supportMonths as number)) {
    problems.push(problem("/securityBackportMonths", "support.security-months", "Write securityBackportMonths at least as long as supportMonths."));
  }
  const releases = value["releases"];
  if (!Array.isArray(releases) || releases.length === 0) {
    problems.push(problem("/releases", "support.releases", "Write releases as a non-empty list."));
  } else {
    releases.forEach((entry, index) => problems.push(...releaseProblems(entry, `/releases/${index}`)));
    const seen = new Set<string>();
    releases.forEach((entry, index) => {
      if (!isRecord(entry) || typeof entry["version"] !== "string" || !RELEASE.test(entry["version"])) return;
      const version = entry["version"];
      if (seen.has(version)) {
        problems.push(problem(`/releases/${index}`, "support.duplicate-version", `\`${version}\` appears more than once; keep one release entry.`));
      }
      seen.add(version);
    });
  }
  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return {
    matrix: {
      version: SUPPORT_POLICY_VERSION,
      node: value["node"] as string,
      supportMonths: supportMonths as number,
      securityBackportMonths: securityMonths as number,
      releases: orderedReleases(releases as SupportRelease[]),
    },
    problems: [],
  };
}

/** The matrix as JSON with a trailing newline, releases in canonical newest-first order. */
export function serializeSupportMatrix(matrix: SupportMatrix): string {
  const releases = orderedReleases(matrix.releases).map((release) => ({
    version: release.version,
    released: release.released,
    securityBackport: release.securityBackport,
  }));
  return `${JSON.stringify(
    {
      version: SUPPORT_POLICY_VERSION,
      node: matrix.node,
      supportMonths: matrix.supportMonths,
      securityBackportMonths: matrix.securityBackportMonths,
      releases,
    },
    null,
    2,
  )}\n`;
}

/** One row per release with its support and security backport end dates, newest first. */
export function supportPolicyRows(matrix: SupportMatrix): SupportReleaseRow[] {
  return orderedReleases(matrix.releases).map((release) => ({
    version: release.version,
    released: release.released,
    supportUntil: addMonths(release.released, matrix.supportMonths),
    securityUntil: release.securityBackport ? addMonths(release.released, matrix.securityBackportMonths) : null,
  }));
}

/** The Markdown support matrix block `SECURITY.md` carries, generated from the parsed matrix. */
export function renderSupportMatrix(matrix: SupportMatrix): string {
  return [
    SUPPORT_MATRIX_START,
    "| Version | Released | Supported until | Security backports until |",
    "| --- | --- | --- | --- |",
    ...supportPolicyRows(matrix).map(
      (row) => `| \`${row.version}\` | ${row.released} | ${row.supportUntil} | ${row.securityUntil ?? "none"} |`,
    ),
    "",
    `Node.js: \`${matrix.node}\`. Support period: \`${matrix.supportMonths}\` months. Security backports: \`${matrix.securityBackportMonths}\` months.`,
    SUPPORT_MATRIX_END,
  ].join("\n");
}

/** The problems the matrix block in `SECURITY.md` has, positioned at the line that disagrees. */
function securityProblems(matrix: SupportMatrix, security: string): SupportProblem[] {
  const expected = renderSupportMatrix(matrix).split("\n");
  const lines = security.split("\n");
  const start = lines.indexOf(SUPPORT_MATRIX_START);
  const end = lines.indexOf(SUPPORT_MATRIX_END);
  const duplicated = start !== lines.lastIndexOf(SUPPORT_MATRIX_START) || end !== lines.lastIndexOf(SUPPORT_MATRIX_END);
  if (start < 0 || end < 0 || end < start || duplicated) {
    return [
      problem(
        "SECURITY.md",
        "support.security-block",
        `Add one support matrix block between ${SUPPORT_MATRIX_START} and ${SUPPORT_MATRIX_END}.`,
        1,
        1,
      ),
    ];
  }
  const actual = lines.slice(start, end + 1);
  const count = Math.max(actual.length, expected.length);
  for (let index = 0; index < count; index++) {
    if (actual[index] !== expected[index]) {
      const line = Math.min(start + index + 1, lines.length);
      return [
        problem(
          "SECURITY.md",
          "support.security-mismatch",
          `Write the support matrix from support/matrix.json: expected "${expected[index] ?? ""}".`,
          line,
          1,
        ),
      ];
    }
  }
  return [];
}

/**
 * Checks a parsed matrix against the package it describes and `SECURITY.md`: the Node.js range matches
 * `package.json` `engines.node`, the current package version is listed, and the `SECURITY.md` block is the rendered
 * matrix. `passed` is true exactly when there are no problems.
 */
export function checkSupportPolicy(matrix: SupportMatrix, input: SupportPolicyInput): SupportPolicyReport {
  const problems: SupportProblem[] = [];
  if (matrix.node !== input.nodeEngine) {
    problems.push(
      problem(
        "/node",
        "support.node-mismatch",
        `The matrix supports ${matrix.node}, but package.json engines.node is ${input.nodeEngine}; write one range.`,
      ),
    );
  }
  if (!matrix.releases.some((release) => release.version === input.packageVersion)) {
    problems.push(
      problem(
        "/releases",
        "support.current-unlisted",
        `List the current release ${input.packageVersion} in the support matrix.`,
      ),
    );
  }
  problems.push(...securityProblems(matrix, input.security));
  const ordered = orderedProblems(problems);
  return {
    version: SUPPORT_POLICY_VERSION,
    passed: ordered.length === 0,
    releases: supportPolicyRows(matrix),
    problems: ordered,
  };
}
