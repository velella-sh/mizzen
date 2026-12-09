/**
 * Reading, writing, and building the versioned Index and Sync Efficiency report, and reading the provider-neutral
 * index a previous build left for the next sync. Both documents are closed: an unknown key, a wrong version, a
 * malformed digest, or a count that is not a non-negative integer is a positioned problem, and a refused value
 * produces no document at all.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  SearchDocument,
  SearchEfficiencyChange,
  SearchEfficiencyIndex,
  SearchEfficiencyIndexParseResult,
  SearchEfficiencyPagefind,
  SearchEfficiencyPrevious,
  SearchEfficiencyProblem,
  SearchEfficiencyReport,
  SearchEfficiencyReportParseResult,
  SearchIndex,
} from "../contracts/index.ts";
import { SEARCH_EFFICIENCY_VERSION } from "../contracts/version.ts";
import { diffIndex } from "../outputs/search-sync.ts";

/** Where a build stores the index a later sync reads, relative to the site root. */
export const SEARCH_INDEX_PATH = ".mizzen/search-index.json";

/** Where `mizzen build --diagnose` writes the efficiency report, relative to the site root. */
export const SEARCH_EFFICIENCY_PATH = ".mizzen/search-efficiency.json";

/** A SHA-256 as the report and the index write it: 64 lower-case hexadecimal characters. */
const DIGEST = /^[0-9a-f]{64}$/;

/** The keys version 1 names on the report. */
const REPORT_KEYS = ["version", "index", "pagefind", "previous", "change"] as const;
const INDEX_KEYS = ["version", "digest", "documents"] as const;
const PAGEFIND_KEYS = ["mode", "records", "reused"] as const;
const PREVIOUS_KEYS = ["digest", "documents"] as const;
const CHANGE_KEYS = ["added", "updated", "deleted", "unchanged"] as const;

/** The keys a stored `SearchIndex` and its documents may carry. */
const STORED_INDEX_KEYS = ["version", "audience", "digest", "documents"] as const;
const DOCUMENT_KEYS = [
  "id",
  "url",
  "block",
  "lang",
  "version",
  "visibility",
  "title",
  "text",
  "facets",
] as const;

/** True for a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One positioned problem. */
function problem(path: string, code: string, message: string): SearchEfficiencyProblem {
  return { path, code, message };
}

/** The problems sorted by path, then code, then message, so two runs report the same order. */
function ordered(problems: readonly SearchEfficiencyProblem[]): SearchEfficiencyProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/** The problems unknown keys raise on one object. */
function unknownKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  path: string,
  what: string,
): SearchEfficiencyProblem[] {
  const problems: SearchEfficiencyProblem[] = [];
  for (const key of Object.keys(value)) {
    if (keys.includes(key)) continue;
    problems.push(problem(`${path}/${key}`, "search-efficiency.unknown-key", `Remove ${key}; ${what} names only ${keys.join(", ")}.`));
  }
  return problems;
}

/** True for a non-negative integer. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** True for a 64-character lower-case SHA-256. */
function isDigest(value: unknown): value is string {
  return typeof value === "string" && DIGEST.test(value);
}

/** The problems one `index` entry raises. */
function indexProblems(value: unknown, path: string): SearchEfficiencyProblem[] {
  if (!isObject(value)) return [problem(path, "search-efficiency.type", "Write index as { version, digest, documents }.")];
  const problems = unknownKeys(value, INDEX_KEYS, path, "index");
  if (value["version"] !== 1) problems.push(problem(`${path}/version`, "search-efficiency.version", "Write version as 1."));
  if (!isDigest(value["digest"])) {
    problems.push(problem(`${path}/digest`, "search-efficiency.digest", "Write digest as 64 lower-case hexadecimal characters."));
  }
  if (!isCount(value["documents"])) {
    problems.push(problem(`${path}/documents`, "search-efficiency.number", "Write documents as a non-negative integer."));
  }
  return problems;
}

/** The problems one `pagefind` entry raises. */
function pagefindProblems(value: unknown, path: string): SearchEfficiencyProblem[] {
  if (!isObject(value)) return [problem(path, "search-efficiency.type", "Write pagefind as { mode, records, reused }.")];
  const problems = unknownKeys(value, PAGEFIND_KEYS, path, "pagefind");
  if (value["mode"] !== "records" && value["mode"] !== "disabled") {
    problems.push(problem(`${path}/mode`, "search-efficiency.field", "Write mode as records or disabled."));
  }
  if (!isCount(value["records"])) {
    problems.push(problem(`${path}/records`, "search-efficiency.number", "Write records as a non-negative integer."));
  }
  if (typeof value["reused"] !== "boolean") {
    problems.push(problem(`${path}/reused`, "search-efficiency.field", "Write reused as true or false."));
  }
  return problems;
}

/** The problems one `previous` entry raises; `null` is valid and names no previous index. */
function previousProblems(value: unknown, path: string): SearchEfficiencyProblem[] {
  if (value === null) return [];
  if (!isObject(value)) return [problem(path, "search-efficiency.type", "Write previous as null or { digest, documents }.")];
  const problems = unknownKeys(value, PREVIOUS_KEYS, path, "previous");
  if (!isDigest(value["digest"])) {
    problems.push(problem(`${path}/digest`, "search-efficiency.digest", "Write digest as 64 lower-case hexadecimal characters."));
  }
  if (!isCount(value["documents"])) {
    problems.push(problem(`${path}/documents`, "search-efficiency.number", "Write documents as a non-negative integer."));
  }
  return problems;
}

/** The problems one `change` entry raises; `null` is valid and names no previous index to compare. */
function changeProblems(value: unknown, path: string): SearchEfficiencyProblem[] {
  if (value === null) return [];
  if (!isObject(value)) {
    return [problem(path, "search-efficiency.type", "Write change as null or { added, updated, deleted, unchanged }.")];
  }
  const problems = unknownKeys(value, CHANGE_KEYS, path, "change");
  for (const key of CHANGE_KEYS) {
    if (!isCount(value[key])) problems.push(problem(`${path}/${key}`, "search-efficiency.number", `Write ${key} as a non-negative integer.`));
  }
  return problems;
}

/** Reads a report, refusing every value version 1 does not name. */
export function readSearchEfficiencyReport(value: unknown): SearchEfficiencyReportParseResult {
  if (!isObject(value)) return { problems: [problem("", "search-efficiency.type", "Supply the report as a JSON object.")] };
  const problems: SearchEfficiencyProblem[] = [
    ...unknownKeys(value, REPORT_KEYS, "", "the report"),
    ...indexProblems(value["index"], "/index"),
    ...pagefindProblems(value["pagefind"], "/pagefind"),
    ...previousProblems(value["previous"], "/previous"),
    ...changeProblems(value["change"], "/change"),
  ];
  if (value["version"] !== SEARCH_EFFICIENCY_VERSION) {
    problems.push(problem("/version", "search-efficiency.version", `Write version as ${SEARCH_EFFICIENCY_VERSION}.`));
  }
  const previous = value["previous"];
  const change = value["change"];
  if ((previous === null) !== (change === null)) {
    problems.push(
      problem(
        "/change",
        "search-efficiency.field",
        "Write change as null exactly when previous is null: a report compares two indexes or neither.",
      ),
    );
  }
  if (problems.length > 0) return { problems: ordered(problems) };
  return {
    report: {
      version: SEARCH_EFFICIENCY_VERSION,
      index: value["index"] as SearchEfficiencyIndex,
      pagefind: value["pagefind"] as SearchEfficiencyPagefind,
      previous: value["previous"] as SearchEfficiencyPrevious | null,
      change: value["change"] as SearchEfficiencyChange | null,
    },
    problems: [],
  };
}

/** The problems one stored document raises. */
function documentProblems(value: unknown, path: string): SearchEfficiencyProblem[] {
  if (!isObject(value)) return [problem(path, "search-efficiency.index-document", "Write each document as an object.")];
  const problems = unknownKeys(value, DOCUMENT_KEYS, path, "a document");
  for (const key of ["id", "url", "lang"] as const) {
    if (typeof value[key] !== "string" || value[key] === "") {
      problems.push(problem(`${path}/${key}`, "search-efficiency.index-document", `Write ${key} as a non-empty string.`));
    }
  }
  if (typeof value["title"] !== "string") {
    problems.push(problem(`${path}/title`, "search-efficiency.index-document", "Write title as a string."));
  }
  if (typeof value["text"] !== "string") {
    problems.push(problem(`${path}/text`, "search-efficiency.index-document", "Write text as a string."));
  }
  if (value["block"] !== null && typeof value["block"] !== "string") {
    problems.push(problem(`${path}/block`, "search-efficiency.index-document", "Write block as a string or null."));
  }
  if (value["version"] !== null && typeof value["version"] !== "string") {
    problems.push(problem(`${path}/version`, "search-efficiency.index-document", "Write version as a string or null."));
  }
  const visibility = value["visibility"];
  const visibilityOk =
    visibility === "public" ||
    visibility === "private" ||
    (Array.isArray(visibility) && visibility.every((item) => typeof item === "string"));
  if (!visibilityOk) {
    problems.push(
      problem(`${path}/visibility`, "search-efficiency.index-document", "Write visibility as public, private, or a list of audiences."),
    );
  }
  if (!isObject(value["facets"])) {
    problems.push(problem(`${path}/facets`, "search-efficiency.index-document", "Write facets as an object of string lists."));
  } else {
    for (const [name, values] of Object.entries(value["facets"])) {
      if (!Array.isArray(values) || !values.every((item) => typeof item === "string")) {
        problems.push(
          problem(`${path}/facets/${name}`, "search-efficiency.index-document", `Write facet ${name} as a list of strings.`),
        );
      }
    }
  }
  return problems;
}

/** Reads the provider-neutral index a previous build stored. */
export function readSearchIndex(value: unknown): SearchEfficiencyIndexParseResult {
  if (!isObject(value)) return { problems: [problem("", "search-efficiency.index-type", "Supply the index as a JSON object.")] };
  const problems: SearchEfficiencyProblem[] = [...unknownKeys(value, STORED_INDEX_KEYS, "", "the index")];
  if (value["version"] !== 1) problems.push(problem("/version", "search-efficiency.index-version", "Write version as 1."));
  const audience = value["audience"];
  if (!Array.isArray(audience) || !audience.every((item) => typeof item === "string")) {
    problems.push(problem("/audience", "search-efficiency.index-field", "Write audience as a list of strings."));
  }
  if (!isDigest(value["digest"])) {
    problems.push(problem("/digest", "search-efficiency.index-digest", "Write digest as 64 lower-case hexadecimal characters."));
  }
  const documents = value["documents"];
  if (!Array.isArray(documents)) {
    problems.push(problem("/documents", "search-efficiency.index-field", "Write documents as a list."));
  } else {
    documents.forEach((document, position) => problems.push(...documentProblems(document, `/documents/${position}`)));
  }
  if (problems.length > 0) return { problems: ordered(problems) };
  return { index: value as unknown as SearchIndex, problems: [] };
}

/**
 * Reads the index a previous build left at `<root>/.mizzen/search-index.json`. An absent file is no previous index and
 * no problem; a file that cannot be read or parsed is one positioned problem at the document.
 */
export async function readStoredSearchIndex(root: string): Promise<SearchEfficiencyIndexParseResult> {
  let text: string;
  try {
    text = await readFile(join(root, SEARCH_INDEX_PATH), "utf8");
  } catch (error) {
    if ((error as { readonly code?: unknown }).code === "ENOENT") return { problems: [] };
    return { problems: [problem("", "search-efficiency.index-type", "The previous search index cannot be read.")] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    return {
      problems: [
        problem("", "search-efficiency.index-type", `The previous search index is not JSON: ${(error as Error).message}`),
      ],
    };
  }
  return readSearchIndex(value);
}

/** The report as canonical bytes: two-space JSON and one trailing LF. */
export function serializeSearchEfficiencyReport(report: SearchEfficiencyReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** The stored index as canonical bytes: two-space JSON and one trailing LF. */
export function serializeSearchIndex(index: SearchIndex): string {
  return `${JSON.stringify(index, null, 2)}\n`;
}

/** What one build knows about its index and Pagefind when the report is built. */
export interface SearchEfficiencyInput {
  /** The index this build wrote. */
  readonly index: SearchIndex;
  /** The index the previous build left, or `null` when there was none. */
  readonly previous: SearchIndex | null;
  /** How Pagefind read the index. */
  readonly pagefind: SearchEfficiencyPagefind;
}

/** Builds the version 1 report from the build's own values; the change is the same diff a sync sends. */
export function searchEfficiencyReport(input: SearchEfficiencyInput): SearchEfficiencyReport {
  const previous =
    input.previous === null
      ? null
      : { digest: input.previous.digest, documents: input.previous.documents.length };
  const change =
    input.previous === null
      ? null
      : countsOf(diffIndex(input.previous, input.index));
  return {
    version: SEARCH_EFFICIENCY_VERSION,
    index: { version: 1, digest: input.index.digest, documents: input.index.documents.length },
    pagefind: input.pagefind,
    previous,
    change,
  };
}

/** The document counts of a diff, in the report's field order. */
function countsOf(diff: {
  readonly added: readonly SearchDocument[];
  readonly updated: readonly SearchDocument[];
  readonly deleted: readonly string[];
  readonly unchanged: readonly SearchDocument[];
}): SearchEfficiencyChange {
  return {
    added: diff.added.length,
    updated: diff.updated.length,
    deleted: diff.deleted.length,
    unchanged: diff.unchanged.length,
  };
}
