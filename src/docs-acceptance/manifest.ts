/**
 * Reading and writing the versioned Documentation Acceptance documents.
 *
 * `docs-acceptance.json` at the site root is the manifest: every guide fence that is part of acceptance, named by its
 * page and page-local id, and the repository test that proves its command. `.mizzen/docs-acceptance.json` is the
 * report: one outcome per declared check. Both are version 1, both are closed, and both are canonical — checks are
 * sorted and the file ends with one LF — so the same input serializes the same bytes.
 *
 * A reader never guesses: an unknown key, a wrong version, an unknown state, a malformed page or test path, or a
 * check declared twice is a positioned problem, and a manifest the reader refuses produces no checks at all.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  DocsAcceptanceManifest,
  DocsAcceptanceManifestParseResult,
  DocsAcceptanceProblem,
  DocsAcceptanceReport,
  DocsAcceptanceReportParseResult,
  DocsAcceptanceResult,
  DocsAcceptanceState,
} from "../contracts/index.ts";
import { DOCS_ACCEPTANCE_VERSION } from "../contracts/version.ts";

/** The manifest file name at a site root. */
export const DOCS_ACCEPTANCE_MANIFEST = "docs-acceptance.json";

/** Where a run writes the report, relative to the site root. */
export const DOCS_ACCEPTANCE_REPORT_PATH = ".mizzen/docs-acceptance.json";

/** The states a check outcome may carry, in the order a report counts them. */
export const DOCS_ACCEPTANCE_STATES: readonly DocsAcceptanceState[] = ["passed", "failed", "not-run"];

/** The page path shape a check names: a Markdown file relative to the site root. */
const PAGE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_./ -]+\.(?:md|markdown)$/;

/** The test path shape a check names: a committed `.test.ts` file under `test/`. */
const TEST = /^test\/[A-Za-z0-9_./-]+\.test\.ts$/;

/** A fence id: lower-case letters, digits, and hyphens, starting with an alphanumeric. */
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** True for a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A positioned problem, sorted by path then code when several are reported. */
function problem(path: string, code: string, message: string): DocsAcceptanceProblem {
  return { path, code, message };
}

/** The problems of the document sorted by path, then code, then message, so a reader's order is stable. */
function ordered(problems: readonly DocsAcceptanceProblem[]): DocsAcceptanceProblem[] {
  return [...problems].sort(
    (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}

/** The keys version 1 names on each document. */
const MANIFEST_KEYS = ["version", "checks"] as const;
const CHECK_KEYS = ["page", "id", "test"] as const;
const REPORT_KEYS = ["version", "checks"] as const;
const RESULT_KEYS = ["page", "id", "test", "state", "detail"] as const;

/** The problems one check entry raises, at `/checks/<index>`. */
function checkProblems(value: unknown, path: string): DocsAcceptanceProblem[] {
  if (!isObject(value)) return [problem(path, "docs-acceptance.type", "Write each check as { page, id, test }.")];
  const problems: DocsAcceptanceProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(CHECK_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${key}`, "docs-acceptance.unknown-key", `Remove ${key}; a check names only page, id, and test.`));
    }
  }
  const page = value["page"];
  if (typeof page !== "string" || !PAGE.test(page)) {
    problems.push(
      problem(`${path}/page`, "docs-acceptance.page", "Write page as a Markdown file relative to the site root, with forward slashes."),
    );
  }
  const id = value["id"];
  if (typeof id !== "string" || !ID.test(id)) {
    problems.push(problem(`${path}/id`, "docs-acceptance.id", "Write id as the fence's page-local id, lower-case with hyphens."));
  }
  const test = value["test"];
  if (typeof test !== "string" || !TEST.test(test)) {
    problems.push(problem(`${path}/test`, "docs-acceptance.test", "Write test as a committed `test/…` file ending in `.test.ts`."));
  }
  return problems;
}

/** The problems one report entry raises, at `/checks/<index>`. */
function resultProblems(value: unknown, path: string): DocsAcceptanceProblem[] {
  if (!isObject(value)) {
    return [problem(path, "docs-acceptance.type", "Write each result as { page, id, test, state }.")];
  }
  const problems: DocsAcceptanceProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(RESULT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`${path}/${key}`, "docs-acceptance.unknown-key", `Remove ${key}; a result names only page, id, test, state, and detail.`));
    }
  }
  for (const key of ["page", "id", "test"] as const) {
    if (typeof value[key] !== "string" || value[key] === "") {
      problems.push(problem(`${path}/${key}`, "docs-acceptance.type", `Write ${key} as a non-empty string.`));
    }
  }
  const state = value["state"];
  if (typeof state !== "string" || !(DOCS_ACCEPTANCE_STATES as readonly string[]).includes(state)) {
    problems.push(problem(`${path}/state`, "docs-acceptance.state", `Write state as one of ${DOCS_ACCEPTANCE_STATES.join(", ")}.`));
  }
  if (value["detail"] !== undefined && (typeof value["detail"] !== "string" || value["detail"] === "")) {
    problems.push(problem(`${path}/detail`, "docs-acceptance.type", "Write detail as a non-empty string, or leave it out."));
  }
  return problems;
}

/** The duplicate page+id problems a list of entries raises, at the second entry. */
function duplicates(entries: readonly { readonly page?: unknown; readonly id?: unknown }[], path: (index: number) => string): DocsAcceptanceProblem[] {
  const seen = new Map<string, number>();
  const problems: DocsAcceptanceProblem[] = [];
  entries.forEach((entry, index) => {
    const page = entry.page;
    const id = entry.id;
    if (typeof page !== "string" || typeof id !== "string") return;
    const key = `${page}\0${id}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, index);
      return;
    }
    problems.push(problem(path(index), "docs-acceptance.duplicate", `Check "${id}" on ${page} is declared twice.`));
  });
  return problems;
}

/** Reads a serialized manifest, refusing every value version 1 does not name. */
export function parseDocsAcceptanceManifest(value: unknown): DocsAcceptanceManifestParseResult {
  if (!isObject(value)) return { problems: [problem("", "docs-acceptance.type", "Supply the manifest as a JSON object.")] };
  const problems: DocsAcceptanceProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(MANIFEST_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "docs-acceptance.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== DOCS_ACCEPTANCE_VERSION) {
    problems.push(problem("/version", "docs-acceptance.version", `Set version to ${DOCS_ACCEPTANCE_VERSION}; this release reads no other version.`));
  }
  const checks = value["checks"];
  if (!Array.isArray(checks)) {
    problems.push(problem("/checks", "docs-acceptance.type", "Write checks as a list; leave it empty when a site declares none."));
  } else {
    checks.forEach((check, index) => problems.push(...checkProblems(check, `/checks/${index}`)));
    problems.push(...duplicates(checks as readonly Record<string, unknown>[], (index) => `/checks/${index}`));
  }
  if (problems.length > 0) return { problems: ordered(problems) };
  return { manifest: value as unknown as DocsAcceptanceManifest, problems: [] };
}

/** Reads a serialized report, refusing every value version 1 does not name. */
export function parseDocsAcceptanceReport(value: unknown): DocsAcceptanceReportParseResult {
  if (!isObject(value)) return { problems: [problem("", "docs-acceptance.type", "Supply the report as a JSON object.")] };
  const problems: DocsAcceptanceProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "docs-acceptance.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== DOCS_ACCEPTANCE_VERSION) {
    problems.push(problem("/version", "docs-acceptance.version", `Set version to ${DOCS_ACCEPTANCE_VERSION}; this release reads no other version.`));
  }
  const checks = value["checks"];
  if (!Array.isArray(checks)) {
    problems.push(problem("/checks", "docs-acceptance.type", "Write checks as a list; leave it empty when nothing ran."));
  } else {
    checks.forEach((check, index) => problems.push(...resultProblems(check, `/checks/${index}`)));
    problems.push(...duplicates(checks as readonly Record<string, unknown>[], (index) => `/checks/${index}`));
  }
  if (problems.length > 0) return { problems: ordered(problems) };
  return { report: value as unknown as DocsAcceptanceReport, problems: [] };
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The sort key every list of results uses: page, then id, then test. */
function resultOrder(a: DocsAcceptanceResult, b: DocsAcceptanceResult): number {
  return (
    byCodePoint(a.page, b.page) ||
    byCodePoint(a.id, b.id) ||
    byCodePoint(a.test, b.test) ||
    byCodePoint(a.state, b.state)
  );
}

/** The report as canonical JSON: checks sorted by page then id, one trailing LF. */
export function serializeDocsAcceptanceReport(report: DocsAcceptanceReport): string {
  const checks = [...report.checks].sort(resultOrder).map((result) => ({
    page: result.page,
    id: result.id,
    test: result.test,
    state: result.state,
    ...(result.detail === undefined ? {} : { detail: result.detail }),
  }));
  return `${JSON.stringify({ version: DOCS_ACCEPTANCE_VERSION, checks }, null, 2)}\n`;
}

/** The manifest read from `root`, or `undefined` when the site declares none. */
export function readDocsAcceptanceManifest(root: string): { readonly manifest?: DocsAcceptanceManifest; readonly problems: readonly DocsAcceptanceProblem[] } {
  let text: string;
  try {
    text = readFileSync(join(root, DOCS_ACCEPTANCE_MANIFEST), "utf8");
  } catch {
    return { problems: [] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return { problems: [problem("", "docs-acceptance.invalid-json", `${DOCS_ACCEPTANCE_MANIFEST} is not valid JSON.`)] };
  }
  return parseDocsAcceptanceManifest(value);
}

/** The report a previous run wrote under `root`, or `undefined` when there is none or it is unreadable. */
export function readDocsAcceptanceReport(root: string): { readonly report?: DocsAcceptanceReport; readonly problems: readonly DocsAcceptanceProblem[] } {
  let text: string;
  try {
    text = readFileSync(join(root, DOCS_ACCEPTANCE_REPORT_PATH), "utf8");
  } catch {
    return { problems: [] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return { problems: [problem("", "docs-acceptance.invalid-json", `${DOCS_ACCEPTANCE_REPORT_PATH} is not valid JSON.`)] };
  }
  return parseDocsAcceptanceReport(value);
}
