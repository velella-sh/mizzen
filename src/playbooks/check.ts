/**
 * Checks a set of maintenance playbook pages: the versioned front matter, the page shape, and every command a reader
 * would copy.
 *
 * One page per scope lives in the playbooks folder. Each body starts with one H1 equal to the title, followed once by
 * `When to use`, `Steps`, `Diagnostics`, and `Recovery`, in that order. Every line of an `sh` or `bash` fence must be a
 * command this repository has, so a recipe cannot rot into a command nobody can run. Every problem names the page,
 * line, and column, and the problems are sorted, so two runs of the same pages print the same bytes.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { PlaybookProblem, PlaybookScope } from "../contracts/index.ts";
import { PLAYBOOK_SCOPES, parsePlaybookFrontMatter } from "./frontmatter.ts";

/** Everything one check reads: the playbooks folder, the commands and scripts it may name, and the repository root. */
export interface PlaybookCheckInput {
  readonly root: string;
  /** The top-level CLI commands, from `cliCommandNames()`. */
  readonly commands: readonly string[];
  /** The package's script names, from `package.json`. */
  readonly scripts: readonly string[];
  /** The repository root, so a `node scripts/<file>` line resolves to a real file. */
  readonly repoRoot: string;
}

/** One checked page. */
export interface PlaybookPage {
  readonly path: string;
  readonly scope: PlaybookScope;
  readonly title: string;
}

/** What a check found: every page it read and every problem, sorted. */
export interface PlaybookCheckResult {
  readonly pages: readonly PlaybookPage[];
  readonly problems: readonly PlaybookProblem[];
}

/** The sections a playbook body carries, once each and in this order. */
const SECTIONS = ["When to use", "Steps", "Diagnostics", "Recovery"] as const;

/** The npm subcommands a playbook may name without a script. */
const NPM = ["audit", "ci", "install", "pack", "test"] as const;

/** One positioned problem. */
function problem(path: string, code: string, message: string, line: number, column: number): PlaybookProblem {
  return { path, code, message, line, column };
}

/** Sorts problems by path, line, column, then code. */
function ordered(problems: readonly PlaybookProblem[]): PlaybookProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.line - b.line || a.column - b.column || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}

/** One heading outside a fence. */
interface Heading {
  readonly level: number;
  readonly text: string;
  readonly line: number;
}

/** One fenced block: its info string, the line it opens on, and its content lines. */
interface Fence {
  readonly info: string;
  readonly line: number;
  readonly lines: { readonly text: string; readonly line: number }[];
}

/** Splits a page into headings and fences, ignoring everything inside a fence. */
function scan(lines: readonly string[]): { headings: Heading[]; fences: Fence[] } {
  const headings: Heading[] = [];
  const fences: Fence[] = [];
  let open: { char: string; length: number; info: string; line: number; lines: { text: string; line: number }[] } | undefined;
  lines.forEach((text, index) => {
    const line = index + 1;
    const fence = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/.exec(text);
    if (open === undefined) {
      if (fence !== null) open = { char: fence[1]![0]!, length: fence[1]!.length, info: fence[2]!.trim(), line, lines: [] };
      else {
        const heading = /^(#{1,6})\s+(.*?)\s*$/.exec(text);
        if (heading !== null) headings.push({ level: heading[1]!.length, text: heading[2]!, line });
      }
      return;
    }
    if (fence !== null && fence[1]![0] === open.char && fence[1]!.length >= open.length && fence[2]!.trim() === "") {
      fences.push({ info: open.info, line: open.line, lines: open.lines });
      open = undefined;
      return;
    }
    open.lines.push({ text, line });
  });
  if (open !== undefined) fences.push({ info: open.info, line: open.line, lines: open.lines });
  return { headings, fences };
}

/** Checks one segment of a shell line against what the repository can run. */
function segmentProblems(
  segment: string,
  line: string,
  lineNumber: number,
  input: PlaybookCheckInput,
): PlaybookProblem[] {
  const text = segment.trim().replace(/^\(+/, "").replace(/\)+$/, "").trim();
  if (text === "") return [];
  const tokens = text.split(/\s+/);
  const head = tokens[0]!;
  const column = Math.max(1, line.indexOf(segment.trim()) + 1);
  const fail = (message: string): PlaybookProblem[] => [problem("", "playbook.command", message, lineNumber, column)];
  const mizzen = (name: string | undefined): PlaybookProblem[] =>
    name !== undefined && input.commands.includes(name)
      ? []
      : fail(`Run a command \`mizzen\` has: ${input.commands.join(", ")}.`);
  switch (head) {
    case "cd":
    case "git":
    case "gh":
      return [];
    case "mizzen":
      return mizzen(tokens[1]);
    case "npx":
      return tokens[1] === "mizzen" ? mizzen(tokens[2]) : fail("Run `npx mizzen <command>`, or a command this repository has.");
    case "npm": {
      const sub = tokens[1];
      if (sub === "run") {
        const script = tokens[2];
        return script !== undefined && input.scripts.includes(script)
          ? []
          : fail(`Run an npm script this package has: ${input.scripts.map((name) => `npm run ${name}`).join(", ")}.`);
      }
      return sub !== undefined && (NPM as readonly string[]).includes(sub) ? [] : fail(`Run ${NPM.map((name) => `npm ${name}`).join(", ")}, or \`npm run <script>\`.`);
    }
    case "node": {
      const target = tokens[1];
      const known = target === "bin/mizzen.ts" || target === "bin/mizzen.js" || (target?.startsWith("scripts/") === true && existsSync(join(input.repoRoot, target)));
      return known ? [] : fail("Run `node bin/mizzen.ts`, or a `node scripts/<file>` this repository has.");
    }
    default:
      return fail(`Replace \`${head}\` with a command this repository has: mizzen, npm, node scripts, git, gh, or cd.`);
  }
}

/** Checks every command line of one `sh` or `bash` fence. */
function fenceProblems(fence: Fence, path: string, input: PlaybookCheckInput): PlaybookProblem[] {
  if (!["sh", "bash"].includes(fence.info.split(/\s+/)[0] ?? "")) return [];
  const problems: PlaybookProblem[] = [];
  const lines: { text: string; line: number }[] = [];
  for (const entry of fence.lines) {
    const previous = lines[lines.length - 1];
    if (previous !== undefined && previous.text.trimEnd().endsWith("\\")) {
      lines[lines.length - 1] = { text: `${previous.text.trimEnd().slice(0, -1)} ${entry.text.trim()}`, line: previous.line };
    } else {
      lines.push(entry);
    }
  }
  for (const entry of lines) {
    const text = entry.text.trim();
    if (text === "" || text.startsWith("#")) continue;
    for (const segment of text.replace(/^[$]\s+/, "").split(/&&|\|\||;/)) {
      for (const found of segmentProblems(segment, entry.text, entry.line, input)) {
        problems.push({ ...found, path });
      }
    }
  }
  return problems;
}

/** Checks one page's front matter, heading, sections, and commands. */
export function checkPlaybook(path: string, text: string, input: PlaybookCheckInput): PlaybookProblem[] {
  const parsed = parsePlaybookFrontMatter(text, path);
  if (parsed.frontMatter === undefined) return [...parsed.problems];
  const frontMatter = parsed.frontMatter;
  const lines = text.split("\n");
  const { headings, fences } = scan(lines.slice(parsed.bodyLine - 1));
  // scan counted from the body, so every recorded line is shifted back to the page.
  const shift = (line: number): number => line + parsed.bodyLine - 1;
  const problems: PlaybookProblem[] = [...parsed.problems];
  const h1 = headings.filter((heading) => heading.level === 1);
  if (h1.length === 0) {
    problems.push(problem(path, "playbook.heading", `Start the body with \`# ${frontMatter.title}\`.`, parsed.bodyLine, 1));
  } else {
    if (h1[0]!.text !== frontMatter.title) {
      problems.push(problem(path, "playbook.heading", `Write the H1 as \`# ${frontMatter.title}\`, the front matter title.`, shift(h1[0]!.line), 1));
    }
    if (h1.length > 1) problems.push(problem(path, "playbook.heading", "Keep one H1; the page title is declared once.", shift(h1[1]!.line), 1));
  }
  const h2 = headings.filter((heading) => heading.level === 2);
  let cursor = -1;
  for (const name of SECTIONS) {
    const found = h2.flatMap((heading, index) => (heading.text === name ? [index] : []));
    if (found.length === 0) {
      problems.push(problem(path, "playbook.section", `Add the \`## ${name}\` section.`, parsed.bodyLine, 1));
      continue;
    }
    if (found.length > 1) {
      problems.push(problem(path, "playbook.section", `Keep one \`## ${name}\` section; found ${found.length}.`, shift(h2[found[1]!]!.line), 1));
    }
    if (found[0]! < cursor) {
      problems.push(problem(path, "playbook.section", `Move \`## ${name}\` before the section above it.`, shift(h2[found[0]!]!.line), 1));
    }
    cursor = found[0]!;
  }
  for (const fence of fences) {
    for (const found of fenceProblems({ ...fence, line: shift(fence.line), lines: fence.lines.map((entry) => ({ ...entry, line: shift(entry.line) })) }, path, input)) {
      problems.push(found);
    }
  }
  return ordered(problems);
}

/** Checks every Markdown page in a playbooks folder and that each scope has exactly one page. */
export function checkPlaybooks(input: PlaybookCheckInput): PlaybookCheckResult {
  const names = readdirSync(input.root)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const pages: PlaybookPage[] = [];
  const problems: PlaybookProblem[] = [];
  for (const name of names) {
    const text = readFileSync(join(input.root, name), "utf8");
    problems.push(...checkPlaybook(name, text, input));
    const frontMatter = parsePlaybookFrontMatter(text, name).frontMatter;
    if (frontMatter !== undefined) pages.push({ path: name, scope: frontMatter.scope, title: frontMatter.title });
  }
  const seen = new Map<PlaybookScope, string>();
  for (const page of pages) {
    const first = seen.get(page.scope);
    if (first === undefined) seen.set(page.scope, page.path);
    else problems.push(problem(page.path, "playbook.duplicate-scope", `Scope ${page.scope} is already ${first}; keep one page per scope.`, 1, 1));
  }
  for (const scope of PLAYBOOK_SCOPES) {
    if (!seen.has(scope)) problems.push(problem(".", "playbook.missing-scope", `Add the ${scope} playbook: one page whose scope is ${scope}.`, 1, 1));
  }
  return { pages, problems: ordered(problems) };
}
