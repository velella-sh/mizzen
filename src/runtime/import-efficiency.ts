/**
 * Read and write the Existing Importer Efficiency report (`0213-import-efficiency`, #2232–#2235).
 *
 * A report is read as data: every key it names must be one version 1 names, every count must be a whole number of at
 * least zero, and `savings` must not claim more than the counts allow. A refused document returns every problem and no
 * report, so a caller never scores a number it could not read. The reader is the one place the key set lives, so the
 * command, the release gate, and a consumer refuse the same document the same way.
 */
import type {
  ImportEfficiencyCounts,
  ImportEfficiencyParseResult,
  ImportEfficiencyProblem,
  ImportEfficiencyReport,
  ImportEfficiencyVersion,
} from "../contracts/import-efficiency.ts";
import { IMPORT_EFFICIENCY_VERSION } from "../contracts/version.ts";

/** The report's top-level keys; anything else is refused. */
const REPORT_KEYS = ["version", "importer", "source", "counts", "savings"] as const;

/** The keys the nested `counts` object may carry. */
const COUNTS_KEYS = ["pages", "markdownParses", "frontMatterParses", "reads", "diskReads", "cacheReads", "temporaryFiles"] as const;

/** The keys the nested `savings` object may carry. */
const SAVINGS_KEYS = ["parsesSaved", "readsSaved"] as const;

/** True for a plain object, not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a whole number of at least zero. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** A problem at `path`. */
function problem(path: string, code: string, message: string): ImportEfficiencyProblem {
  return { path, code, message };
}

/** Refuses every key `value` holds that `allowed` does not name, in code-point order. */
function unknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  base: string,
  problems: ImportEfficiencyProblem[],
): void {
  for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!allowed.includes(key)) {
      problems.push(problem(`${base}/${key}`, "import-efficiency.unknown-key", `Unknown field \`${key}\`; remove it or use a field version 1 names.`));
    }
  }
}

/** Reads one nested count object, refusing a missing key, an unknown key, and a value that is not a whole count. */
function countsOf(value: unknown, base: string, problems: ImportEfficiencyProblem[]): ImportEfficiencyCounts | undefined {
  if (!isRecord(value)) {
    problems.push(problem(base, "import-efficiency.counts", `\`${base.slice(1)}\` must be an object with every count.`));
    return undefined;
  }
  unknownKeys(value, COUNTS_KEYS, base, problems);
  const before = problems.length;
  for (const key of COUNTS_KEYS) {
    if (!isCount(value[key])) {
      problems.push(problem(`${base}/${key}`, "import-efficiency.count", `\`${key}\` must be a whole number of at least 0.`));
    }
  }
  if (problems.length !== before) return undefined;
  const counts: ImportEfficiencyCounts = {
    pages: value.pages as number,
    markdownParses: value.markdownParses as number,
    frontMatterParses: value.frontMatterParses as number,
    reads: value.reads as number,
    diskReads: value.diskReads as number,
    cacheReads: value.cacheReads as number,
    temporaryFiles: value.temporaryFiles as number,
  };
  // The counts describe one source: a cached read and a disk read are each one of the reads, and every page was split
  // for its front matter once. A report that breaks these is internally inconsistent, not merely unusual.
  const consistent = problems.length;
  if (counts.cacheReads + counts.diskReads !== counts.reads) {
    problems.push(problem(`${base}/reads`, "import-efficiency.reads", "`reads` must equal `diskReads` plus `cacheReads`."));
  }
  if (counts.frontMatterParses !== counts.pages) {
    problems.push(problem(`${base}/frontMatterParses`, "import-efficiency.frontMatterParses", "`frontMatterParses` must equal `pages`: the stage splits each page's front matter once."));
  }
  return problems.length === consistent ? counts : undefined;
}

/** Reads the nested `savings` object; a saving may not exceed what the counts allow. */
function savingsOf(
  value: unknown,
  counts: ImportEfficiencyCounts | undefined,
  base: string,
  problems: ImportEfficiencyProblem[],
): ImportEfficiencyReport["savings"] | undefined {
  if (!isRecord(value)) {
    problems.push(problem(base, "import-efficiency.savings", "`savings` must be an object with `parsesSaved` and `readsSaved`."));
    return undefined;
  }
  unknownKeys(value, SAVINGS_KEYS, base, problems);
  const before = problems.length;
  for (const key of SAVINGS_KEYS) {
    if (!isCount(value[key])) {
      problems.push(problem(`${base}/${key}`, "import-efficiency.saving", `\`${key}\` must be a whole number of at least 0.`));
    }
  }
  if (problems.length !== before || counts === undefined) return undefined;
  const savings = { parsesSaved: value.parsesSaved as number, readsSaved: value.readsSaved as number };
  if (savings.readsSaved > counts.cacheReads) {
    problems.push(problem(`${base}/readsSaved`, "import-efficiency.readsSaved", "`readsSaved` cannot exceed `cacheReads`: a saved read is a read the cache served."));
  }
  if (problems.some((entry) => entry.path.startsWith(base))) return undefined;
  return savings;
}

/** Sorts problems by path, then code, so two reads of one document report them the same way. */
function sortedProblems(problems: readonly ImportEfficiencyProblem[]): ImportEfficiencyProblem[] {
  return [...problems].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level, count, or savings key,
 * a wrong version, an importer or source that is not a non-empty string, a count that is not a whole number of at least
 * zero, counts that do not agree with each other, and a saving larger than the counts allow. Every problem is reported
 * before deciding, and any problem stops the report, because a report over a guessed shape is not the one a consumer
 * reads.
 */
export function readImportEfficiencyReport(value: unknown): ImportEfficiencyParseResult {
  if (!isRecord(value)) {
    return { problems: [problem("", "import-efficiency.type", "Supply the report as a JSON object.")] };
  }

  const problems: ImportEfficiencyProblem[] = [];
  unknownKeys(value, REPORT_KEYS, "", problems);
  if (value.version !== IMPORT_EFFICIENCY_VERSION) {
    problems.push(problem("/version", "import-efficiency.version", `Set version to ${IMPORT_EFFICIENCY_VERSION}; this release reads no other version.`));
  }
  for (const key of ["importer", "source"] as const) {
    if (typeof value[key] !== "string" || value[key] === "") {
      problems.push(problem(`/${key}`, "import-efficiency.string", `\`${key}\` must be a non-empty string.`));
    }
  }
  const counts = countsOf(value.counts, "/counts", problems);
  const savings = savingsOf(value.savings, counts, "/savings", problems);

  if (problems.length > 0) return { problems: sortedProblems(problems) };
  const report: ImportEfficiencyReport = {
    version: value.version as ImportEfficiencyVersion,
    importer: value.importer as string,
    source: value.source as string,
    counts: counts as ImportEfficiencyCounts,
    savings: savings as ImportEfficiencyReport["savings"],
  };
  return { report, problems: [] };
}
