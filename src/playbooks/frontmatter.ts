/**
 * Reads the version 1 front matter of one maintenance playbook page.
 *
 * The front matter is the YAML mapping between the first `---` and the next one. It is a closed document: version 1
 * names `version`, `scope`, and `title`, and every other key is refused with `playbook.unknown-key` at the key's own
 * line and column. The reader returns either the document and the first body line, or every positioned problem, and
 * never both.
 */
import { LineCounter, isMap, isScalar, parseDocument } from "yaml";
import type { PlaybookFrontMatter, PlaybookParseResult, PlaybookProblem, PlaybookScope } from "../contracts/index.ts";
import { MAINTENANCE_PLAYBOOKS_VERSION } from "../contracts/version.ts";

/** The scopes version 1 names, in the order CONTRIBUTING lists them. */
export const PLAYBOOK_SCOPES: readonly PlaybookScope[] = ["development", "regression", "performance", "incident", "release"];

/** The keys version 1 names on a playbook's front matter. */
const KEYS = ["version", "scope", "title"] as const;

/** The front matter opener and closer. */
const DELIMITER = "---";

/** A positioned problem. */
function problem(path: string, code: string, message: string, line: number, column: number): PlaybookProblem {
  return { path, code, message, line, column };
}

/** Sorts problems by line, then column, then code, so a reader's order is deterministic. */
function ordered(problems: readonly PlaybookProblem[]): PlaybookProblem[] {
  return [...problems].sort((a, b) => a.line - b.line || a.column - b.column || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** The 1-based line the front matter opens on, or 0 when the page does not start with one. */
function openingLine(lines: readonly string[]): number {
  return lines[0]?.trimEnd() === DELIMITER ? 1 : 0;
}

/** The 0-based index of the closing delimiter, or -1. */
function closingIndex(lines: readonly string[], open: number): number {
  for (let index = open; index < lines.length; index++) {
    if (lines[index]!.trimEnd() === DELIMITER) return index;
  }
  return -1;
}

/** Reads one playbook page's front matter; `path` is the page's name in every problem. */
export function parsePlaybookFrontMatter(text: string, path = "playbook.md"): PlaybookParseResult {
  const lines = text.split("\n");
  const open = openingLine(lines);
  if (open === 0) {
    return { bodyLine: 1, problems: [problem(path, "playbook.front-matter", "Start the page with a `---` front matter block.", 1, 1)] };
  }
  const close = closingIndex(lines, open);
  if (close < 0) {
    return { bodyLine: 1, problems: [problem(path, "playbook.front-matter", "Close the front matter with a second `---` line.", 1, 1)] };
  }
  const bodyLine = close + 2;
  const lineCounter = new LineCounter();
  const document = parseDocument(lines.slice(open, close).join("\n"), { lineCounter, uniqueKeys: true });
  // A YAML offset is 1-based within the block, and the block starts on the page's second line.
  const position = (offset: number): { line: number; column: number } => {
    const found = lineCounter.linePos(offset);
    return { line: found.line + 1, column: found.col };
  };
  const problems: PlaybookProblem[] = [];
  for (const error of document.errors) {
    const at = position(error.pos[0]);
    problems.push(problem(path, "playbook.front-matter", `Fix the front matter YAML: ${error.message.split("\n")[0]!}`, at.line, at.column));
  }
  if (problems.length > 0) return { bodyLine, problems: ordered(problems) };
  if (!isMap(document.contents)) {
    return {
      bodyLine,
      problems: [problem(path, "playbook.front-matter", "Write the front matter as a mapping of version, scope, and title.", open + 1, 1)],
    };
  }
  const found = new Map<string, { node: unknown; line: number; column: number }>();
  for (const item of document.contents.items) {
    const key = item.key;
    const name = isScalar(key) ? String(key.value) : "";
    const at = key !== null && typeof key === "object" && "range" in key ? position((key as { range: [number, number, number] }).range[0]) : { line: open + 1, column: 1 };
    if (!(KEYS as readonly string[]).includes(name)) {
      problems.push(problem(path, "playbook.unknown-key", `Remove \`${name}\`; version 1 names only version, scope, and title.`, at.line, at.column));
      continue;
    }
    const node = item.value;
    const valueAt =
      node !== null && typeof node === "object" && "range" in node ? position((node as { range: [number, number, number] }).range[0]) : at;
    found.set(name, { node, ...valueAt });
  }
  for (const name of ["version", "scope", "title"] as const) {
    const entry = found.get(name);
    const fallback = { line: 1, column: 1 };
    if (entry === undefined) {
      problems.push(problem(path, "playbook.required", `Add \`${name}\` to the front matter.`, fallback.line, fallback.column));
      continue;
    }
    const value = isScalar(entry.node) ? entry.node.value : undefined;
    if (name === "version") {
      if (typeof value !== "number") {
        problems.push(problem(path, "playbook.type", "Write version as the number 1.", entry.line, entry.column));
      } else if (value !== MAINTENANCE_PLAYBOOKS_VERSION) {
        problems.push(problem(path, "playbook.version", `Set version to ${MAINTENANCE_PLAYBOOKS_VERSION}; this release reads no other version.`, entry.line, entry.column));
      }
    } else if (name === "scope") {
      if (typeof value !== "string") {
        problems.push(problem(path, "playbook.type", `Write scope as one of ${PLAYBOOK_SCOPES.join(", ")}.`, entry.line, entry.column));
      } else if (!(PLAYBOOK_SCOPES as readonly string[]).includes(value)) {
        problems.push(problem(path, "playbook.scope", `Write scope as one of ${PLAYBOOK_SCOPES.join(", ")}.`, entry.line, entry.column));
      }
    } else if (typeof value !== "string") {
      problems.push(problem(path, "playbook.type", "Write title as one non-empty line.", entry.line, entry.column));
    } else if (value.trim() === "") {
      problems.push(problem(path, "playbook.required", "Write title as one non-empty line.", entry.line, entry.column));
    }
  }
  if (problems.length > 0) return { bodyLine, problems: ordered(problems) };
  const frontMatter = document.toJS() as PlaybookFrontMatter;
  return { frontMatter, bodyLine, problems: [] };
}
