/**
 * Read TypeScript and JavaScript source well enough to classify its imports and measure its shape, without a parser.
 *
 * The repository runs TypeScript through Node's type stripping and ships no JavaScript compiler API, so the gates cannot
 * build an AST. They need three facts and nothing more: which module specifiers a file names, whether a statement is
 * `import type` or `export type`, and on which line each statement sits. A small scanner that first blanks comments and
 * template-literal bodies gives those facts exactly, and measures a file's non-blank lines and its deepest brace nesting on
 * the same text, so a limit is a number a reader can check rather than a parser's opinion.
 *
 * The scanner is deliberately conservative: text it cannot classify is read as code, never skipped, so a gate can only
 * report too much, never too little.
 */

/** One import, export-from, or dynamic import a file names. */
export interface ImportEdge {
  /** The specifier exactly as written, such as `./contract.ts` or `node:fs`. */
  readonly specifier: string;
  /** The 1-based line the statement starts on. */
  readonly line: number;
  /** Whether the statement is `import type` or `export type`, so it carries no runtime dependency. */
  readonly typeOnly: boolean;
}

/** What the scanner measures about one source text. */
export interface SourceShape {
  /** Every import edge, in source order. */
  readonly imports: readonly ImportEdge[];
  /** Non-blank lines that hold code, not only a comment. */
  readonly lines: number;
  /** The deepest nesting of `{`, measured after comments and every literal body are blanked. */
  readonly depth: number;
}

/** A specifier as written: after `from`, after `import` in a dynamic import, or in a side-effect import. */
const SPECIFIER = /\bfrom\s*["']([^"'\n]+)["']|\bimport\s*\(\s*["']([^"'\n]+)["']|\bimport\s+["']([^"'\n]+)["']/g;

/** A statement begins with `import` or `export`; a bare `import(` is an expression, not a statement. */
const STATEMENT = /^\s*(?:import|export)\b/;

/**
 * Reads one file. `text` is its bytes as a string. The result names every import, its line, and whether it is type-only,
 * plus the file's non-blank line count and its deepest brace nesting.
 */
export function shapeOf(text: string): SourceShape {
  return { imports: importsOf(text), lines: codeLines(text), depth: braceDepth(blankAll(text)) };
}

/** Blanks comments, and the body of a template literal while keeping its `${...}` code; leaves quoted strings in place. */
function blankComments(text: string): string {
  return blank(text, "comments");
}

/** Blanks comments and every literal body, including quoted strings, so no brace inside one is counted. */
function blankAll(text: string): string {
  return blank(text, "all");
}

/**
 * A same-length copy of `text` where every character outside a comment is a space, keeping newlines, so a gate can
 * read comments without being fooled by code, quoted strings, or template-literal bodies.
 */
export function commentMask(text: string): string {
  return blank(text, "mask");
}

/** The number of lines that hold code: a line with only a comment or whitespace does not count. */
function codeLines(text: string): number {
  return blankComments(text)
    .split("\n")
    .filter((line) => line.trim() !== "").length;
}

/** The deepest nesting of `{`; no literal can inflate it because `text` is already blanked. */
function braceDepth(blanked: string): number {
  let depth = 0;
  let max = 0;
  for (const ch of blanked) {
    if (ch === "{") {
      depth++;
      if (depth > max) max = depth;
    } else if (ch === "}") {
      depth = Math.max(0, depth - 1);
    }
  }
  return max;
}

/** The shared scanner: `mode` decides whether quoted strings are blanked as well as comments and template bodies. */
function blank(text: string, mode: "comments" | "all" | "mask"): string {
  const out: string[] = [];
  const keepComments = mode === "mask";
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (ch === "/" && next === "/") {
      if (keepComments && isJsxTextSlash(text, i)) {
        out.push("  ");
        i += 2;
        continue;
      }
      while (i < text.length && text[i] !== "\n") {
        out.push(keepComments ? text[i]! : " ");
        i++;
      }
    } else if (ch === "/" && next === "*") {
      if (keepComments && isJsxTextSlash(text, i)) {
        out.push("  ");
        i += 2;
        continue;
      }
      out.push(keepComments ? text.slice(i, i + 2) : "  ");
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out.push(keepComments ? text[i]! : text[i] === "\n" ? "\n" : " ");
        i++;
      }
      if (i < text.length) {
        out.push(keepComments ? text.slice(i, i + 2) : "  ");
        i += 2;
      }
    } else if (mode === "mask" && ch === "/" && isRegexStart(text, i)) {
      const end = endOfRegex(text, i);
      if (end !== undefined) {
        for (let at = i; at < end; at++) out.push(text[at] === "\n" ? "\n" : " ");
        i = end;
        continue;
      }
      out.push(" ");
      i++;
    } else if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      let closed = false;
      i++;
      while (i < text.length) {
        const c = text[i]!;
        if (c === "\\") {
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        if (c === "\n" || c === "\r") break;
        i++;
      }
      if (!closed) {
        // An unclosed quote is not a string, such as an apostrophe in JSX text: read it as code.
        out.push(mode === "mask" ? " " : ch);
        i = start + 1;
        continue;
      }
      // A quoted string is where a specifier lives, so comment mode keeps it; every other mode blanks it.
      out.push(mode === "comments" ? text.slice(start, i) : " ".repeat(i - start));
    } else if (ch === "`") {
      out.push(" ");
      i++;
      let substitution = 0;
      while (i < text.length) {
        const c = text[i]!;
        if (c === "\\") {
          out.push("  ");
          i += 2;
          continue;
        }
        if (substitution === 0 && c === "`") {
          out.push(" ");
          i++;
          break;
        }
        if (c === "$" && text[i + 1] === "{") {
          substitution++;
          out.push("  ");
          i += 2;
          continue;
        }
        if (substitution > 0 && c === "}") {
          substitution--;
          out.push(mode === "mask" ? " " : "}");
          i++;
          continue;
        }
        out.push(substitution > 0 ? (mode === "mask" ? (c === "\n" ? "\n" : " ") : c) : c === "\n" ? "\n" : " ");
        i++;
      }
    } else {
      out.push(mode === "mask" ? (ch === "\n" ? "\n" : " ") : ch);
      i++;
    }
  }
  return out.join("");
}

/** True when a comment opener follows a JSX tag or text closer rather than TypeScript code. */
function isJsxTextSlash(text: string, index: number): boolean {
  let previous = index - 1;
  while (previous >= 0 && /\s/u.test(text[previous]!)) previous -= 1;
  return previous >= 0 && text[previous] === ">" && text[previous - 1] !== "=";
}

/** True when the `/` at `index` starts a regular expression rather than a division. */
function isRegexStart(text: string, index: number): boolean {
  let previous = index - 1;
  while (previous >= 0 && /\s/u.test(text[previous]!)) previous -= 1;
  if (previous < 0) return true;
  const ch = text[previous]!;
  if (ch === "<" && /^<\/[A-Za-z0-9._:-]*\s*>/u.test(text.slice(previous))) return false;
  if ((ch === "+" || ch === "-") && text[previous - 1] === ch) return false;
  if ("=(:,[!&|?{};+-*%<>~^".includes(ch)) return true;
  if (!/[A-Za-z0-9_$]/u.test(ch)) return false;
  let start = previous + 1;
  while (start > 0 && /[A-Za-z0-9_$]/u.test(text[start - 1]!)) start -= 1;
  return ["return", "typeof", "case", "delete", "void", "throw", "new", "in", "of", "yield", "await"].includes(text.slice(start, previous + 1));
}

/** The index just after a regular expression literal, or `undefined` when no closing `/` sits on the line. */
function endOfRegex(text: string, index: number): number | undefined {
  let current = index + 1;
  let inClass = false;
  while (current < text.length) {
    const ch = text[current]!;
    if (ch === "\\") {
      current += 2;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (ch === "/" && !inClass) {
      current += 1;
      while (current < text.length && /[A-Za-z0-9_$]/u.test(text[current]!)) current += 1;
      return current;
    } else if (ch === "\n" || ch === "\r") return undefined;
    current += 1;
  }
  return undefined;
}

/**
 * Finds every specifier and the line its statement starts on. A statement that wraps over several lines is read whole, so a
 * `from "x"` under a wrapped clause is attributed to the `import` or `export` line and inherits the statement's `type`.
 */
function importsOf(text: string): ImportEdge[] {
  const lines = blankComments(text).split("\n");
  const edges: ImportEdge[] = [];
  let index = 0;
  while (index < lines.length) {
    if (!STATEMENT.test(lines[index]!)) {
      index++;
      continue;
    }
    const start = index;
    const statement: string[] = [];
    while (index < lines.length) {
      const line = lines[index]!;
      statement.push(line);
      const closed = /\bfrom\s*["']/.test(line) || /\bimport\s*\(/.test(line) || /^\s*import\s*["']/.test(line) || /;\s*$/.test(line);
      index++;
      if (closed) break;
    }
    const joined = statement.join("\n");
    const typeOnly = /^\s*(?:import|export)\s+type\b/.test(joined);
    for (const match of joined.matchAll(SPECIFIER)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier !== undefined) edges.push({ specifier, line: start + 1, typeOnly });
    }
  }
  return edges;
}

/** The bare package a specifier names: `yaml`, `@scope/name`, or `node:fs`. */
export function packageOf(specifier: string): string {
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  if (specifier.startsWith("node:")) return specifier;
  return specifier.split("/")[0] ?? specifier;
}
