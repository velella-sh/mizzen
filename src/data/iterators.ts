/**
 * The Lazy Data Processing runtime: it turns the facts of one collection's load into a versioned `DataIteratorReport`,
 * names how each step processed the records, and reads a serialized report back.
 *
 * A collection is read once and processed one record at a time. The report is derived from the values the loader
 * already produced (the source kind, the read and kept counts, the steps the config declares, whether a join or an
 * aggregation ran), never from a second read of the site. Two loads over the same input produce byte-identical
 * reports.
 */
import type {
  DataIteratorCollection,
  DataIteratorMode,
  DataIteratorOperator,
  DataIteratorOperatorKind,
  DataIteratorParseResult,
  DataIteratorProblem,
  DataIteratorRead,
  DataIteratorReport,
} from "../contracts/index.ts";
import { DATA_ITERATOR_VERSION } from "../contracts/version.ts";

/** Every operator kind version 1 names. */
export const DATA_ITERATOR_OPERATOR_KINDS: readonly DataIteratorOperatorKind[] = [
  "transform",
  "filter",
  "select",
  "remove",
  "dedupe",
  "join",
  "aggregate",
];

/** Every read kind version 1 names. */
export const DATA_ITERATOR_READS: readonly DataIteratorRead[] = ["whole", "lines", "rows"];

const OPERATOR_KEYS = ["name", "kind", "mode", "buffered"] as const;
const COLLECTION_KEYS = ["name", "source", "read", "records", "held", "materialized", "operators"] as const;
const REPORT_KEYS = ["version", "collections"] as const;

/** How a source's bytes are read, from the source kind the loader already decided. */
export function readKindOf(format: "csv" | "json" | "yaml" | "lines" | "rows"): DataIteratorRead {
  if (format === "lines") return "lines";
  if (format === "rows") return "rows";
  return "whole";
}

/**
 * One operator entry. A streaming step holds the one record it is working on; a blocking step holds however many
 * records it indexed before it emits, which the caller reads from the step that ran.
 */
export function operatorOf(
  name: string,
  kind: DataIteratorOperatorKind,
  mode: DataIteratorMode,
  buffered?: number,
): DataIteratorOperator {
  return { name, kind, mode, buffered: mode === "streaming" ? 1 : buffered ?? 0 };
}

/** The operator kind a transformation step maps to. */
export function operatorKindOf(op: string): DataIteratorOperatorKind {
  if (op === "filter") return "filter";
  if (op === "select") return "select";
  if (op === "remove") return "remove";
  if (op === "dedupe") return "dedupe";
  if (op === "join") return "join";
  if (op === "aggregate") return "aggregate";
  return "transform";
}

/**
 * A step that emits a record as it reads it is `streaming`; a join joins every source into an index before it emits
 * its primary records, and an aggregation keeps one accumulator per group. A transform, a filter, a select, a remove,
 * and a dedupe each read one record at a time; a dedupe keeps only the keys it has seen, not the records themselves.
 */
export function operatorModeOf(kind: DataIteratorOperatorKind): DataIteratorMode {
  return kind === "join" || kind === "aggregate" ? "blocking" : "streaming";
}

/** The facts one collection hands to {@link buildDataIteratorReport}; every value is already computed by the load. */
export interface DataIteratorFacts {
  readonly name: string;
  readonly source: string;
  readonly read: DataIteratorRead;
  readonly records: { readonly read: number; readonly kept: number };
  /** Every step that touched the records, in the order it ran. */
  readonly operators: readonly DataIteratorOperator[];
}

/**
 * The report for one collection: its source read kind, its record counts, and its operators. The collection keeps its
 * records as an array because pages read them more than once; that is the one materialized thing a build needs.
 */
export function dataIteratorReportOf(facts: readonly DataIteratorFacts[]): DataIteratorReport {
  return {
    collections: facts.map((entry) => ({
      name: entry.name,
      source: entry.source,
      read: entry.read,
      records: { read: entry.records.read, kept: entry.records.kept },
      held: { records: entry.records.kept },
      materialized: true,
      operators: entry.operators.map((operator) => operatorOf(operator.name, operator.kind, operator.mode, operator.buffered)),
    })),
  };
}

/** The report as JSON with a trailing newline, in config order, so two equal reports serialize the same bytes. */
export function serializeDataIteratorReport(report: DataIteratorReport): string {
  return `${JSON.stringify({ version: DATA_ITERATOR_VERSION, collections: report.collections }, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): DataIteratorProblem {
  return { path, code, message };
}

/** True for a whole number of at least zero. */
function isCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Validates one operator at `/collections/<i>/operators/<j>`. */
function operatorProblems(value: unknown, path: string): DataIteratorProblem[] {
  if (!isRecord(value)) return [problem(path, "data-iterator.operator", "Write every operator as { name, kind, mode, buffered }.")];
  const problems: DataIteratorProblem[] = [];
  if (Object.keys(value).some((key) => !(OPERATOR_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "data-iterator.operator", "An operator names only name, kind, mode, and buffered."));
  }
  if (typeof value["name"] !== "string" || value["name"] === "") problems.push(problem(`${path}/name`, "data-iterator.operator", "Give every operator a non-empty name."));
  if (typeof value["kind"] !== "string" || !DATA_ITERATOR_OPERATOR_KINDS.includes(value["kind"] as DataIteratorOperatorKind)) {
    problems.push(problem(`${path}/kind`, "data-iterator.operator", `Write kind as one of ${DATA_ITERATOR_OPERATOR_KINDS.join(", ")}.`));
  }
  if (value["mode"] !== "streaming" && value["mode"] !== "blocking") {
    problems.push(problem(`${path}/mode`, "data-iterator.operator", "Write mode as streaming or blocking."));
  }
  if (!isCount(value["buffered"])) {
    problems.push(problem(`${path}/buffered`, "data-iterator.operator", "Write buffered as a whole number of at least 0."));
  }
  return problems;
}

/** Validates the operator list at `/collections/<i>/operators`. */
function operatorsProblems(value: unknown, path: string): DataIteratorProblem[] {
  if (!Array.isArray(value)) return [problem(path, "data-iterator.type", "Write operators as a list.")];
  return value.flatMap((operator, index) => operatorProblems(operator, `${path}/${index}`));
}

/** Validates one collection at `/collections/<i>`. */
function collectionProblems(value: unknown, path: string): DataIteratorProblem[] {
  if (!isRecord(value)) return [problem(path, "data-iterator.collection", "Write every collection as { name, source, read, records, held, materialized, operators }.")];
  const problems: DataIteratorProblem[] = [];
  if (Object.keys(value).some((key) => !(COLLECTION_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "data-iterator.collection", "A collection names only name, source, read, records, held, materialized, and operators."));
  }
  if (typeof value["name"] !== "string" || value["name"] === "") problems.push(problem(`${path}/name`, "data-iterator.collection", "Give every collection a non-empty name."));
  if (typeof value["source"] !== "string") problems.push(problem(`${path}/source`, "data-iterator.collection", "Write source as the collection's source as the config writes it."));
  if (typeof value["read"] !== "string" || !DATA_ITERATOR_READS.includes(value["read"] as DataIteratorRead)) {
    problems.push(problem(`${path}/read`, "data-iterator.collection", `Write read as one of ${DATA_ITERATOR_READS.join(", ")}.`));
  }
  const records = value["records"];
  if (!isRecord(records) || !isCount(records["read"]) || !isCount(records["kept"])) {
    problems.push(problem(`${path}/records`, "data-iterator.collection", "Write records as { read, kept }, each a whole number of at least 0."));
  }
  const held = value["held"];
  if (!isRecord(held) || !isCount(held["records"])) {
    problems.push(problem(`${path}/held`, "data-iterator.collection", "Write held as { records }, a whole number of at least 0."));
  }
  if (typeof value["materialized"] !== "boolean") {
    problems.push(problem(`${path}/materialized`, "data-iterator.collection", "Write materialized as true or false."));
  }
  problems.push(...operatorsProblems(value["operators"], `${path}/operators`));
  return problems;
}

/** Every problem, in path then code order, so a reversed document gives the same list. */
function orderedProblems(problems: readonly DataIteratorProblem[]): DataIteratorProblem[] {
  return [...problems].sort(
    (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level key, a wrong
 * version, an unknown read, operator kind, or mode, and a count that is not a whole number of at least zero. Every
 * problem is reported before deciding, and a shape problem stops the report.
 */
export function parseDataIteratorReport(value: unknown): DataIteratorParseResult {
  if (!isRecord(value)) return { problems: [problem("", "data-iterator.type", "Supply the report as a JSON object.")] };

  const problems: DataIteratorProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "data-iterator.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== DATA_ITERATOR_VERSION) {
    problems.push(problem("/version", "data-iterator.version", `Set version to ${DATA_ITERATOR_VERSION}; this release reads no other version.`));
  }
  const collections = value["collections"];
  if (!Array.isArray(collections)) {
    problems.push(problem("/collections", "data-iterator.type", "Write collections as a list."));
  } else {
    collections.forEach((collection, index) => problems.push(...collectionProblems(collection, `/collections/${index}`)));
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { report: value as unknown as DataIteratorReport, problems: [] };
}
