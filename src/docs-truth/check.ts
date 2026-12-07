/**
 * The documentation gate: every generated table a site carries must be the one this build renders.
 *
 * `mizzen check site` adds these findings to its own diagnostics. A table between a known marker pair is parsed and
 * compared with `renderDocsTruthTable`; a marker this version does not know, a missing closing marker, a malformed
 * table, and a stale table each get a stable `docs-truth.*` code at the source line. `synchronizeDocsTruth` rewrites
 * the tables from code, so `scripts/docs-truth.ts --write` is the one-step fix.
 *
 * Nothing is checked unless a page opts in with a marker pair: a site that carries no generated table gets nothing.
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Diagnostic } from "../contracts/diagnostic.ts";
import type { DocsTruthProblem } from "../contracts/docs-truth.ts";
import { sortDiagnostics } from "../pipeline/diagnostics.ts";
import { parseDocsTruthTable } from "./table.ts";
import {
  DOCS_TRUTH_END,
  DOCS_TRUTH_START,
  DOCS_TRUTH_TABLE_IDS,
  isDocsTruthTableId,
  renderDocsTruthTable,
} from "./tables.ts";

/** Folders that hold build output or dependencies, never a page a gate reads. */
const SKIP = new Set([".git", ".mizzen", ".tmp", "_site", "node_modules"]);

/** Every Markdown file under `root`, in a deterministic order, without build output or dependencies. */
async function markdownFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
        await walk(path);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(path);
      }
    }
  };
  await walk(root);
  return out;
}

/** One marker-delimited table: the ids of its opening and closing marker lines. */
interface Block {
  readonly id: string;
  readonly start: number;
  readonly end: number;
}

interface Scan {
  readonly blocks: readonly Block[];
  readonly problems: readonly DocsTruthProblem[];
}

/** A fenced code block's opening run: three or more backticks or tildes. */
const FENCE = /^\s*(`{3,}|~{3,})/;

/** Finds the marker-delimited tables in `lines`; a malformed marker set is a problem, not a block. */
function scan(lines: readonly string[]): Scan {
  const blocks: Block[] = [];
  const problems: DocsTruthProblem[] = [];
  let open: { readonly id: string; readonly start: number } | undefined;
  let fence: { readonly char: string; readonly length: number } | undefined;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    // A marker inside a code fence is an example, not a table the page carries.
    const fenced = FENCE.exec(line);
    if (fenced !== null) {
      const run = fenced[1]!;
      if (fence === undefined) fence = { char: run[0]!, length: run.length };
      else if (run[0] === fence.char && run.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    const start = DOCS_TRUTH_START.exec(line);
    const end = DOCS_TRUTH_END.exec(line);
    if (start !== null) {
      if (open !== undefined) {
        problems.push({
          id: "docs-truth.unclosed-table",
          line: open.start + 1,
          message: `The ${open.id} table has no closing marker before line ${at + 1}.`,
        });
      }
      open = { id: start[1]!, start: at };
      continue;
    }
    if (end !== null) {
      if (open === undefined) {
        problems.push({
          id: "docs-truth.unknown-table",
          line: at + 1,
          message: `The ${end[1]} closing marker has no opening marker.`,
        });
        continue;
      }
      if (end[1] !== open.id) {
        problems.push({
          id: "docs-truth.unclosed-table",
          line: open.start + 1,
          message: `The ${open.id} table is closed by a ${end[1]} marker.`,
        });
      } else {
        blocks.push({ id: open.id, start: open.start, end: at });
      }
      open = undefined;
    }
  }
  if (open !== undefined) {
    problems.push({ id: "docs-truth.unclosed-table", line: open.start + 1, message: `The ${open.id} table has no closing marker.` });
  }
  return { blocks, problems };
}

/** One finding at a source line. */
function diagnostic(file: string, line: number, id: string, message: string): Diagnostic {
  return { id, severity: "error", message, pos: { file, line, column: 1, endLine: line, endColumn: 1 } };
}

/** The generated tables ignore surrounding blank lines and trailing spaces when compared with the page. */
function normalize(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

/** The findings for one page, positioned by line. */
function fileDiagnostics(root: string, file: string, text: string): Diagnostic[] {
  const rel = relative(root, file).split(sep).join("/");
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const { blocks, problems } = scan(lines);
  const out = problems.map((problem) => diagnostic(rel, problem.line, problem.id, problem.message));
  for (const block of blocks) {
    if (!isDocsTruthTableId(block.id)) {
      out.push(
        diagnostic(
          rel,
          block.start + 1,
          "docs-truth.unknown-table",
          `The marker names "${block.id}"; this version knows ${DOCS_TRUTH_TABLE_IDS.map((id) => `"${id}"`).join(" and ")}.`,
        ),
      );
      continue;
    }
    const table = lines.slice(block.start + 1, block.end).join("\n");
    const parsed = parseDocsTruthTable(block.id, table);
    if (parsed.problems.length > 0) {
      for (const problem of parsed.problems) {
        out.push(diagnostic(rel, block.start + 1 + problem.line, problem.id, problem.message));
      }
      continue;
    }
    if (normalize(table) !== normalize(renderDocsTruthTable(block.id))) {
      out.push(
        diagnostic(
          rel,
          block.start + 2,
          "docs-truth.stale-table",
          `The ${block.id} table is not what this build generates; run \`node scripts/docs-truth.ts --write\` and commit the result.`,
        ),
      );
    }
  }
  return out;
}

/** The generated-table diagnostics of the site at `root`, sorted by file, line, and id. */
export async function docsTruthDiagnostics(root: string): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [];
  for (const file of await markdownFiles(root)) {
    out.push(...fileDiagnostics(root, file, await readFile(file, "utf8")));
  }
  return sortDiagnostics(out);
}

/** What one synchronization rewrote and what it could not. */
export interface SyncResult {
  readonly files: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
}

/** The page with every known marker block replaced with the generated table. */
function rewrite(text: string, file: string): { readonly text: string; readonly changed: boolean; readonly diagnostics: readonly Diagnostic[] } {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const { blocks, problems } = scan(lines);
  const diagnostics = problems.map((problem) => diagnostic(file, problem.line, problem.id, problem.message));
  const replacements: { readonly start: number; readonly end: number; readonly body: readonly string[] }[] = [];
  for (const block of blocks) {
    if (!isDocsTruthTableId(block.id)) {
      diagnostics.push(
        diagnostic(
          file,
          block.start + 1,
          "docs-truth.unknown-table",
          `The marker names "${block.id}"; this version knows ${DOCS_TRUTH_TABLE_IDS.map((id) => `"${id}"`).join(" and ")}.`,
        ),
      );
      continue;
    }
    replacements.push({ start: block.start, end: block.end, body: renderDocsTruthTable(block.id).split("\n") });
  }
  if (replacements.length === 0) return { text, changed: false, diagnostics };
  const out = [...lines];
  for (const replacement of [...replacements].sort((a, b) => b.start - a.start)) {
    out.splice(replacement.start + 1, replacement.end - replacement.start - 1, ...replacement.body);
  }
  const next = out.join("\n");
  return { text: next, changed: next !== normalized, diagnostics };
}

/** Rewrites every known marker block under `root` from code and reports what it could not read. */
export async function synchronizeDocsTruth(root: string): Promise<SyncResult> {
  const files: string[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const file of await markdownFiles(root)) {
    const rel = relative(root, file).split(sep).join("/");
    const result = rewrite(await readFile(file, "utf8"), rel);
    diagnostics.push(...result.diagnostics);
    if (result.changed) {
      await writeFile(file, result.text);
      files.push(rel);
    }
  }
  return { files, diagnostics: sortDiagnostics(diagnostics) };
}
