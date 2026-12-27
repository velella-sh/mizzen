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
 * A same-length copy of `text` where every character outside a real comment is a space, keeping newlines, so a gate can
 * read comments without being fooled by code, strings, template bodies, regex literals, or JSX text in `.tsx` files.
 */
export function commentMask(text: string, path = ""): string {
  const out: string[] = [];
  const context = contextOf(text);
  maskCode(text, 0, text.length, path.endsWith(".tsx"), out, false, context);
  return out.join("");
}

/**
 * A same-length copy of `text` with comments, strings, template literals, and regex literals blanked and code kept, so
 * backward token checks see only real code characters. Forward state tracks the previous token for regex detection.
 */
function contextOf(text: string): string {
  const out: string[] = [];
  let i = 0;
  let last = "";
  let prev = "";
  let word = "";
  const controlStack: boolean[] = [];
  let lastParenControl = false;
  const pushBlank = (from: number, to: number): void => {
    for (let at = from; at < to; at++) out.push(text[at] === "\n" ? "\n" : " ");
  };
  const markValue = (): void => {
    prev = last;
    last = "x";
    word = "";
    lastParenControl = false;
  };
  const emitCode = (ch: string): void => {
    out.push(ch);
    if (/\s/u.test(ch)) return;
    if (ch === "(") {
      controlStack.push(["if", "while", "for", "with"].includes(word));
      lastParenControl = false;
    } else if (ch === ")") {
      lastParenControl = controlStack.pop() ?? false;
    } else {
      lastParenControl = false;
    }
    if (/[A-Za-z0-9_$]/u.test(ch)) {
      word = last !== "" && /[A-Za-z0-9_$]/u.test(last) ? word + ch : ch;
    } else {
      word = "";
    }
    prev = last;
    last = ch;
  };
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const start = i;
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      if (i < text.length) i += 2;
      pushBlank(start, i);
      continue;
    }
    if (ch === "/" && regexStartsFromState(last, prev, word, lastParenControl)) {
      const end = endOfRegex(text, i);
      if (end !== undefined) {
        pushBlank(i, end);
        i = end;
        markValue();
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < text.length) {
        const c = text[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === ch) {
          closed = true;
          j++;
          break;
        }
        if (c === "\n" || c === "\r") break;
        j++;
      }
      if (closed) {
        pushBlank(i, j);
        i = j;
        markValue();
        continue;
      }
      emitCode(ch);
      i++;
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      let closed = false;
      while (j < text.length) {
        const c = text[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "`") {
          closed = true;
          j++;
          break;
        }
        j++;
      }
      if (closed) {
        pushBlank(i, j);
        i = j;
        markValue();
        continue;
      }
      emitCode(ch);
      i++;
      continue;
    }
    emitCode(ch);
    i++;
  }
  return out.join("");
}

/** True when `/` can start a regex literal after the previous code token state. */
function regexStartsFromState(last: string, prev: string, word: string, lastParenControl: boolean): boolean {
  if (last === "") return true;
  if (last === ")") return lastParenControl;
  if ((last === "+" || last === "-") && prev === last) return false;
  if (last === "!" && prev !== "" && /[A-Za-z0-9_$)\]}'"\x60]/u.test(prev)) return false;
  if ("=(:,[!&|?{};+-*%<>~^".includes(last)) return true;
  if (/[A-Za-z0-9_$]/u.test(last)) {
    return ["return", "typeof", "case", "delete", "void", "throw", "new", "in", "of", "yield", "await", "else", "do"].includes(word);
  }
  return false;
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
function blank(text: string, mode: "comments" | "all"): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out.push(" ");
        i++;
      }
    } else if (ch === "/" && next === "*") {
      out.push("  ");
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out.push(text[i] === "\n" ? "\n" : " ");
        i++;
      }
      if (i < text.length) {
        out.push("  ");
        i += 2;
      }
    } else if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      while (i < text.length) {
        const c = text[i]!;
        if (c === "\\") {
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        if (c === "\n" || c === "\r") break;
        i++;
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
          out.push("}");
          i++;
          continue;
        }
        out.push(substitution > 0 ? c : c === "\n" ? "\n" : " ");
        i++;
      }
    } else {
      out.push(ch);
      i++;
    }
  }
  return out.join("");
}

/** Write spaces for one span, keeping newlines so every position stays aligned with the source. */
function blankSpan(text: string, from: number, to: number, out: string[]): void {
  for (let at = from; at < to; at++) out.push(text[at] === "\n" ? "\n" : " ");
}

/**
 * Masks one code range: comments are copied, every other character becomes a space, and newlines stay in place. A
 * template substitution recurses with `stopAtBrace` so comments inside `${...}` stay visible while strings and template
 * bodies stay blanked.
 */
function maskCode(text: string, start: number, end: number, tsx: boolean, out: string[], stopAtBrace: boolean, context: string): number {
  let i = start;
  let braceDepth = 0;
  let jsxDepth = 0;
  let jsxText = false;
  while (i < end) {
    const ch = text[i]!;
    if (tsx && jsxText) {
      if (ch === "{") {
        out.push(" ");
        i++;
        i = maskCode(text, i, end, tsx, out, true, context);
        jsxText = jsxDepth > 0;
        continue;
      }
      if (ch !== "<") {
        out.push(ch === "\n" ? "\n" : " ");
        i++;
        continue;
      }
      jsxText = false;
    }
    if (tsx && ch === "<" && (jsxDepth > 0 || looksLikeJsxStart(context, i) || text[i + 1] === "/")) {
      const tag = jsxTagAt(text, i, end, context);
      const genericArrow =
        tag !== undefined &&
        !tag.closing &&
        !tag.selfClosing &&
        isGenericArrowAfter(text, tag, end, context) &&
        (isExtendsTag(text, i, tag.end) || !hasClosingTagAfter(context, tag, end));
      if (tag !== undefined && !genericArrow) {
        maskJsxTag(text, i, tag.end, tsx, out, context);
        i = tag.end;
        if (tag.closing) {
          jsxDepth = Math.max(0, jsxDepth - 1);
          jsxText = jsxDepth > 0;
        } else if (tag.selfClosing) {
          jsxText = jsxDepth > 0;
        } else {
          jsxDepth++;
          jsxText = true;
        }
        continue;
      }
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < end && text[i] !== "\n") {
        out.push(text[i]!);
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      out.push(text[i]!, text[i + 1]!);
      i += 2;
      while (i < end && !(text[i] === "*" && text[i + 1] === "/")) {
        out.push(text[i]!);
        i++;
      }
      if (i < end) {
        out.push(text[i]!, text[i + 1]!);
        i += 2;
      }
      continue;
    }
    if (ch === "/" && isRegexStart(context, i)) {
      const regexEnd = endOfRegex(text, i);
      if (regexEnd !== undefined && regexEnd <= end) {
        blankSpan(text, i, regexEnd, out);
        i = regexEnd;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < end) {
        const c = text[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === ch) {
          closed = true;
          j++;
          break;
        }
        if (c === "\n" || c === "\r") break;
        j++;
      }
      if (closed) {
        blankSpan(text, i, j, out);
        i = j;
      } else {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (ch === "`") {
      out.push(" ");
      i++;
      while (i < end) {
        const c = text[i]!;
        if (c === "\\") {
          out.push(" ");
          i++;
          if (i < end) {
            out.push(text[i] === "\n" ? "\n" : " ");
            i++;
          }
          continue;
        }
        if (c === "`") {
          out.push(" ");
          i++;
          break;
        }
        if (c === "$" && text[i + 1] === "{") {
          out.push("  ");
          i += 2;
          i = maskCode(text, i, end, tsx, out, true, context);
          continue;
        }
        out.push(c === "\n" ? "\n" : " ");
        i++;
      }
      continue;
    }
    if (stopAtBrace) {
      if (ch === "{") {
        braceDepth++;
        out.push(" ");
        i++;
        continue;
      }
      if (ch === "}") {
        if (braceDepth === 0) {
          out.push(" ");
          i++;
          return i;
        }
        braceDepth--;
        out.push(" ");
        i++;
        continue;
      }
    }
    out.push(ch === "\n" ? "\n" : " ");
    i++;
  }
  return i;
}

/** True when the `<` at `index` may open a JSX tag in code rather than compare or name a type parameter. */
function looksLikeJsxStart(text: string, index: number): boolean {
  let previous = index - 1;
  while (previous >= 0 && /\s/u.test(text[previous]!)) previous -= 1;
  if (previous < 0) return true;
  const ch = text[previous]!;
  if (ch === ">") return text[previous - 1] === "=";
  if ("=(:,[!&|?{};+-*%<>~^".includes(ch)) return true;
  if (!/[A-Za-z0-9_$]/u.test(ch)) return false;
  let start = previous + 1;
  while (start > 0 && /[A-Za-z0-9_$]/u.test(text[start - 1]!)) start -= 1;
  return ["return", "case", "yield", "await", "default", "else"].includes(text.slice(start, previous + 1));
}

/** Mask a JSX tag, recursing into attribute `{...}` expressions so comments inside them stay visible. */
function maskJsxTag(text: string, from: number, to: number, tsx: boolean, out: string[], context: string): void {
  let i = from;
  while (i < to) {
    const ch = text[i]!;
    if (ch === "/" && text[i + 1] === "/") {
      while (i < to && text[i] !== "\n") {
        out.push(text[i]!);
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      out.push(text[i]!, text[i + 1]!);
      i += 2;
      while (i < to && !(text[i] === "*" && text[i + 1] === "/")) {
        out.push(text[i]!);
        i++;
      }
      if (i < to) {
        out.push(text[i]!, text[i + 1]!);
        i += 2;
      }
      continue;
    }
    if (ch === "{") {
      out.push(" ");
      i++;
      i = maskCode(text, i, to, tsx, out, true, context);
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < to) {
        const c = text[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === ch) {
          j++;
          break;
        }
        j++;
      }
      blankSpan(text, i, j, out);
      i = j;
      continue;
    }
    out.push(ch === "\n" ? "\n" : " ");
    i++;
  }
}

/** True when the opening tag spell is `<T extends ...>`, which can only be a TypeScript generic arrow. */
function isExtendsTag(text: string, start: number, end: number): boolean {
  return /^<[A-Za-z_$][A-Za-z0-9_$]*\s+extends\b/u.test(text.slice(start, end));
}

/** True when a closing tag for this JSX tag's name follows in the same statement. */
function hasClosingTagAfter(code: string, tag: { readonly name: string; readonly end: number }, end: number): boolean {
  if (tag.name === "") return false;
  let stop = tag.end;
  while (stop < end && code[stop] !== "\n" && code[stop] !== ";") stop++;
  const needle = `</${tag.name}`;
  let at = tag.end;
  while (at < stop) {
    const found = code.indexOf(needle, at);
    if (found === -1 || found >= stop) return false;
    const next = code[found + needle.length] ?? "";
    if (next === ">" || /\s/u.test(next)) return true;
    at = found + needle.length;
  }
  return false;
}

/** True when the token after a candidate opening tag is a generic arrow parameter list, so it is not JSX. */
function isGenericArrowAfter(text: string, tag: { readonly end: number }, end: number, context: string): boolean {
  let j = tag.end;
  while (j < end && /\s/u.test(text[j]!)) j += 1;
  if (text[j] !== "(") return false;
  let depth = 0;
  while (j < end) {
    const c = text[j]!;
    if (c === "/" && text[j + 1] === "/") {
      while (j < end && text[j] !== "\n") j++;
      continue;
    }
    if (c === "/" && text[j + 1] === "*") {
      j += 2;
      while (j < end && !(text[j] === "*" && text[j + 1] === "/")) j++;
      if (j < end) j += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      j++;
      while (j < end) {
        const q = text[j]!;
        if (q === "\\") {
          j += 2;
          continue;
        }
        if (q === quote) {
          j++;
          break;
        }
        j++;
      }
      continue;
    }
    if (c === "/" && isRegexStart(context, j)) {
      const regexEnd = endOfRegex(text, j);
      if (regexEnd !== undefined) {
        j = regexEnd;
        continue;
      }
    }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) {
        j++;
        break;
      }
    }
    j++;
  }
  if (depth !== 0) return false;
  while (j < end && /\s/u.test(text[j]!)) j += 1;
  if (text[j] === ":") {
    j++;
    let bracket = 0;
    while (j < end) {
      const c = text[j]!;
      if (c === "/" && text[j + 1] === "/") {
        while (j < end && text[j] !== "\n") j++;
        continue;
      }
      if (c === "/" && text[j + 1] === "*") {
        j += 2;
        while (j < end && !(text[j] === "*" && text[j + 1] === "/")) j++;
        if (j < end) j += 2;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        const quote = c;
        j++;
        while (j < end) {
          const q = text[j]!;
          if (q === "\\") {
            j += 2;
            continue;
          }
          if (q === quote) {
            j++;
            break;
          }
          j++;
        }
        continue;
      }
      if (bracket === 0 && c === ";") return false;
      if (bracket === 0 && c === "=" && text[j + 1] === ">") return true;
      if (c === "(" || c === "{" || c === "[" || c === "<") bracket++;
      else if (c === ")" || c === "}" || c === "]" || c === ">") bracket = Math.max(0, bracket - 1);
      j++;
    }
    return false;
  }
  return text[j] === "=" && text[j + 1] === ">";
}

/** One JSX tag at `index`: where it ends, its name, and whether it opens, closes, or closes itself. */
function jsxTagAt(text: string, index: number, end: number, context: string): { end: number; name: string; closing: boolean; selfClosing: boolean } | undefined {
  let j = index + 1;
  if (j >= end) return undefined;
  const closing = text[j] === "/";
  if (closing) j++;
  if (text[j] === ">") return { end: j + 1, name: "", closing, selfClosing: false };
  if (!/[A-Za-z_$]/u.test(text[j] ?? "")) return undefined;
  const nameStart = j;
  while (j < end && /[A-Za-z0-9._:-]/u.test(text[j]!)) j++;
  const name = text.slice(nameStart, j);
  if (!closing && text[j] === ",") return undefined;
  if (closing) {
    while (j < end && /\s/u.test(text[j]!)) j++;
    return text[j] === ">" ? { end: j + 1, name, closing: true, selfClosing: false } : undefined;
  }
  let brace = 0;
  let angle = 0;
  let quote: string | undefined;
  for (; j < end; j++) {
    const c = text[j]!;
    if (quote !== undefined) {
      if (c === "\\") {
        j++;
        continue;
      }
      if (c === quote) quote = undefined;
      continue;
    }
    if (c === "/" && text[j + 1] === "/") {
      while (j < end && text[j] !== "\n") j++;
      j--;
      continue;
    }
    if (c === "/" && text[j + 1] === "*") {
      j += 2;
      while (j < end && !(text[j] === "*" && text[j + 1] === "/")) j++;
      if (j < end) j += 2;
      j--;
      continue;
    }
    if (c === "/" && brace > 0 && isRegexStart(context, j)) {
      const regexEnd = endOfRegex(text, j);
      if (regexEnd !== undefined && regexEnd <= end) {
        j = regexEnd - 1;
        continue;
      }
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "{") {
      brace++;
      continue;
    }
    if (c === "}") {
      if (brace > 0) brace--;
      continue;
    }
    if (brace === 0 && c === "<") {
      angle++;
      continue;
    }
    if (brace === 0 && c === ">" && text[j - 1] === "=") continue;
    if (brace === 0 && c === ">" && angle > 0) {
      angle--;
      continue;
    }
    if (brace === 0 && angle === 0 && c === ">") {
      let k = j - 1;
      while (k > index && /\s/u.test(text[k]!)) k -= 1;
      return { end: j + 1, name, closing: false, selfClosing: text[k] === "/" };
    }
  }
  return undefined;
}

/** True when the `)` at `closeIndex` closes an `if`, `while`, `for`, or `with` condition. */
function isControlConditionClose(text: string, closeIndex: number): boolean {
  let depth = 0;
  for (let k = closeIndex; k >= 0; k -= 1) {
    const c = text[k]!;
    if (c === ")") depth++;
    else if (c === "(") {
      depth--;
      if (depth === 0) {
        let end = k;
        while (end > 0 && /\s/u.test(text[end - 1]!)) end -= 1;
        let start = end;
        while (start > 0 && /[A-Za-z0-9_$]/u.test(text[start - 1]!)) start -= 1;
        return ["if", "while", "for", "with"].includes(text.slice(start, end));
      }
    }
  }
  return false;
}

/** True when the `/` at `index` starts a regular expression rather than a division. */
function isRegexStart(text: string, index: number): boolean {
  let previous = index - 1;
  while (previous >= 0 && /\s/u.test(text[previous]!)) previous -= 1;
  if (previous < 0) return true;
  const ch = text[previous]!;
  if ((ch === "+" || ch === "-") && text[previous - 1] === ch) return false;
  if (ch === "!" && previous > 0 && /[A-Za-z0-9_$)\]}'"\x60]/u.test(text[previous - 1]!)) return false;
  if (ch === ")") return isControlConditionClose(text, previous);
  if ("=(:,[!&|?{};+-*%<>~^".includes(ch)) return true;
  if (!/[A-Za-z0-9_$]/u.test(ch)) return false;
  let start = previous + 1;
  while (start > 0 && /[A-Za-z0-9_$]/u.test(text[start - 1]!)) start -= 1;
  return ["return", "typeof", "case", "delete", "void", "throw", "new", "in", "of", "yield", "await", "else", "do"].includes(text.slice(start, previous + 1));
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
