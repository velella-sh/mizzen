/**
 * Reads a generated table back. `parseVersionTable` and `parseThemeContractTable` refuse an unknown column, a
 * malformed row, or a value of the wrong shape with a stable code and a 1-based line, so a documentation gate can tell
 * a stale table from an unreadable one. They are the reader half of `DOCS_TRUTH_VERSION` 1.
 */
import type {
  DocsTruthParseResult,
  DocsTruthProblem,
  DocsTruthTableId,
  DocsTruthThemeContractRow,
  DocsTruthVersionRow,
} from "../contracts/docs-truth.ts";
import { headerOf } from "./tables.ts";

/** Splits a Markdown table line into cells; the outer pipes are optional. */
function cells(line: string): readonly string[] {
  const trimmed = line.trim();
  const inner = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutTrailing = inner.endsWith("|") ? inner.slice(0, -1) : inner;
  return withoutTrailing.split("|").map((cell) => cell.trim());
}

/** A separator line such as `| --- | --- | --- |`, with optional alignment colons. */
function isSeparator(line: string): boolean {
  const parts = cells(line);
  return parts.length > 0 && parts.every((part) => /^:?-{3,}:?$/.test(part));
}

/** The index of the first non-empty line, or -1. */
function firstContent(lines: readonly string[]): number {
  return lines.findIndex((line) => line.trim() !== "");
}

/** Problems in a stable order: by line, then by id. */
function ordered(problems: readonly DocsTruthProblem[]): readonly DocsTruthProblem[] {
  return [...problems].sort((a, b) => a.line - b.line || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

interface Shape {
  readonly lines: readonly string[];
  readonly problems: readonly DocsTruthProblem[];
}

/** Checks the header and separator both readers share. */
function shape(id: DocsTruthTableId, text: string): Shape {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const first = firstContent(lines);
  if (first < 0) {
    return { lines, problems: [{ id: "docs-truth.invalid-table", line: 1, message: `The ${id} table is empty.` }] };
  }
  const header = cells(lines[first]!);
  const expected = headerOf(id);
  if (header.length !== expected.length || header.some((cell, at) => cell !== expected[at])) {
    return {
      lines,
      problems: [
        {
          id: "docs-truth.unknown-column",
          line: first + 1,
          message: `The ${id} table must have exactly the columns ${expected.map((cell) => `"${cell}"`).join(", ")}; found ${header.map((cell) => `"${cell}"`).join(", ")}.`,
        },
      ],
    };
  }
  const separator = first + 1;
  if (lines[separator] === undefined || !isSeparator(lines[separator]!)) {
    return {
      lines,
      problems: [
        {
          id: "docs-truth.invalid-table",
          line: separator + 1,
          message: `The ${id} table needs a header separator such as "| --- | --- | --- |".`,
        },
      ],
    };
  }
  return { lines, problems: [] };
}

/** The cell count of a table headed by `id`. */
const COLUMNS = 3;

/** Reads the version table this build generates. */
export function parseVersionTable(text: string): DocsTruthParseResult<DocsTruthVersionRow> {
  const checked = shape("version", text);
  if (checked.problems.length > 0) return { problems: ordered(checked.problems) };
  const rows: DocsTruthVersionRow[] = [];
  const problems: DocsTruthProblem[] = [];
  for (let at = firstContent(checked.lines) + 2; at < checked.lines.length; at++) {
    const line = checked.lines[at]!;
    if (line.trim() === "") continue;
    const row = cells(line);
    if (row.length !== COLUMNS) {
      problems.push({ id: "docs-truth.invalid-table", line: at + 1, message: `Expected ${COLUMNS} cells, found ${row.length}.` });
      continue;
    }
    const [contract = "", constant = "", value = ""] = row;
    if (contract.trim() === "") problems.push({ id: "docs-truth.invalid-value", line: at + 1, message: "Write the contract name." });
    if (constant.trim() === "") problems.push({ id: "docs-truth.invalid-value", line: at + 1, message: "Write the constant the row reads." });
    if (!/^\d+(?:\.\d+){0,2}$/.test(value)) {
      problems.push({ id: "docs-truth.invalid-value", line: at + 1, message: `Write the version as one to three dot-separated integers, not "${value}".` });
    }
    rows.push({ contract, constant, version: value });
  }
  return problems.length > 0 ? { problems: ordered(problems) } : { rows, problems: [] };
}

/** Reads the theme-contract table this build generates. */
export function parseThemeContractTable(text: string): DocsTruthParseResult<DocsTruthThemeContractRow> {
  const checked = shape("theme-contract", text);
  if (checked.problems.length > 0) return { problems: ordered(checked.problems) };
  const rows: DocsTruthThemeContractRow[] = [];
  const problems: DocsTruthProblem[] = [];
  for (let at = firstContent(checked.lines) + 2; at < checked.lines.length; at++) {
    const line = checked.lines[at]!;
    if (line.trim() === "") continue;
    const row = cells(line);
    if (row.length !== COLUMNS) {
      problems.push({ id: "docs-truth.invalid-table", line: at + 1, message: `Expected ${COLUMNS} cells, found ${row.length}.` });
      continue;
    }
    const [version = "", release = "", adds = ""] = row;
    if (!/^\d+\.\d+$/.test(version)) {
      problems.push({ id: "docs-truth.invalid-value", line: at + 1, message: `Write the contract version as major.minor, not "${version}".` });
    }
    if (!/^\d+\.\d+\.\d+$/.test(release)) {
      problems.push({ id: "docs-truth.invalid-value", line: at + 1, message: `Write the Mizzen release as major.minor.patch, not "${release}".` });
    }
    if (adds.trim() === "") problems.push({ id: "docs-truth.invalid-value", line: at + 1, message: "Say what the version added." });
    rows.push({ version, release, adds });
  }
  return problems.length > 0 ? { problems: ordered(problems) } : { rows, problems: [] };
}

/** Reads either table this version names, dispatching on the marker's id. */
export function parseDocsTruthTable(
  id: DocsTruthTableId,
  text: string,
): DocsTruthParseResult<DocsTruthVersionRow | DocsTruthThemeContractRow> {
  return id === "version" ? parseVersionTable(text) : parseThemeContractTable(text);
}
