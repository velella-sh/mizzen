import { unified } from "unified";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import type { Page } from "../../contracts/index.ts";
import { hasTableDelimiter } from "../../markdown/tables.ts";
import type { Fact } from "../facts.ts";

/** The reading rate used when a caller does not choose one: 200 words per minute. */
export const DEFAULT_WORDS_PER_MINUTE = 200;

/** Options of the reading-time helpers. */
export interface ReadingTimeOptions {
  /** Words read per minute. A missing, non-finite, or non-positive value falls back to {@link DEFAULT_WORDS_PER_MINUTE}. */
  readonly wordsPerMinute?: number;
}

/** One doc page's reading time, as `Site.data["reading-time"]` and `reading-time.json` carry it. */
export interface ReadingTimePage {
  /** Output URL, including `base`. */
  readonly url: string;
  /** Words in the page's prose, as {@link countWords} counts them. */
  readonly words: number;
  /** Reading time in whole minutes, the word count divided by the rate and rounded up. */
  readonly minutes: number;
  /** The source file, relative to the site root, with forward slashes. */
  readonly source: string;
}

/** A node of the Markdown tree; only the fields this unit reads are named. */
interface MarkdownNode {
  readonly type: string;
  readonly value?: string;
  readonly children?: readonly MarkdownNode[];
}

/** Nodes whose text is not prose: code, images, link definitions, and rules. */
const NOT_PROSE = new Set(["code", "inlineCode", "image", "imageReference", "definition", "thematicBreak", "yaml", "toml"]);

/** One CJK, Han, Kana, or Hangul code point; each counts as one word. */
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** The same set, global, for taking CJK out of the text before word segmentation. */
const CJK_ALL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/**
 * Unicode word boundaries (UAX #29). The locale only fixes the segmentation data; the boundaries are script-aware,
 * so Latin, Cyrillic, Arabic, and Persian text segment the same way. An explicit locale keeps the result independent
 * of the machine's default locale.
 */
const WORDS = new Intl.Segmenter("en", { granularity: "word" });

/** Parses Markdown to the tree the counter walks, with the GFM and directive syntax a page may use. */
const PARSER = unified().use(remarkParse).use(remarkGfm).use(remarkDirective);

/** Constructs the fast prose scanner cannot prove identical to the parser: it leaves them to {@link proseOf}. */
const FAST_FALLBACK = /[\\<]|!\[|&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#[xX][0-9a-fA-F]+);/u;

/** A text directive's name, matching the parser's rule that punctuation and whitespace cannot start or end it. */
const DIRECTIVE_NAME = /^:(?![\s\p{P}\p{S}])(?:[^\s\p{P}\p{S}]|[-_])+/u;

/** The offset just past a balanced attribute block starting at `at`, or `-1` when it does not close. */
function skipBraces(text: string, at: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (; at < text.length; at += 1) {
    const char = text[at]!;
    if (quote !== undefined) {
      if (char === "\\") at += 1;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return -1;
}

/** True when a line is one leaf directive with no label and nothing after it, so it contributes no prose. */
function leafDirectiveLine(line: string): boolean {
  const name = /^::[a-zA-Z][a-zA-Z0-9_-]*/.exec(line);
  if (name === null) return false;
  let at = name[0].length;
  while (at < line.length && (line[at] === " " || line[at] === "\t")) at += 1;
  if (line[at] === "[") return false;
  if (line[at] === "{") {
    at = skipBraces(line, at);
    if (at === -1) return false;
  }
  return line.slice(at).trim() === "";
}

/** A container directive opening or closing line, when the line is one; the label is its prose, if any. */
function containerDirectiveLine(line: string): { readonly kind: "open" | "close"; readonly label?: string } | undefined {
  if (/^:{3,}[ \t]*$/.test(line)) return { kind: "close" };
  const open = /^(:{3,})([a-zA-Z][a-zA-Z0-9_-]*)/.exec(line);
  if (open === null) return undefined;
  let at = open[0].length;
  let label: string | undefined;
  if (line[at] === "[") {
    const close = line.indexOf("]", at + 1);
    if (close === -1) return undefined;
    label = line.slice(at + 1, close);
    if (/[\[\]\n]/.test(label)) return undefined;
    at = close + 1;
  }
  if (line[at] === "{") {
    at = skipBraces(line, at);
    if (at === -1) return undefined;
  }
  if (line.slice(at).trim() !== "") return undefined;
  return { kind: "open", ...(label === undefined ? {} : { label }) };
}

/**
 * The prose of the common Markdown a page usually writes (headings, lists, tables, links, directives, inline code,
 * and code fences), or `undefined` when the page uses a construct whose prose the full parser must decide. Keeping the
 * fast path to the subset it can match exactly saves parsing every page twice without changing a word count.
 */
function fastProse(markdown: string): string | undefined {
  // CRLF bodies keep their `\r`; let the parser normalize them instead of guessing fence line endings.
  if (markdown.includes("\r")) return undefined;
  // GFM autolink literals, tables, and blockquotes need the parser's block and inline rules.
  if (/:\/\/|www\.|@/i.test(markdown)) return undefined;
  if (markdown.includes("|") && hasTableDelimiter(markdown)) return undefined;
  if (/(?:^|\n)[ \t]*(?:>[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]+>)/.test(markdown)) return undefined;
  const parts: string[] = [];
  let pending = "";
  const flush = (): void => {
    if (pending !== "") {
      parts.push(pending);
      pending = "";
    }
  };
  const add = (text: string): boolean => {
    if (text === "") return true;
    if (FAST_FALLBACK.test(text)) return false;
    pending += text;
    return true;
  };
  const addInline = (text: string, allowLinks: boolean): boolean => {
    let cursor = 0;
    while (cursor < text.length) {
      const tick = text.indexOf("`", cursor);
      const colon = text.indexOf(":", cursor);
      const open = allowLinks ? text.indexOf("[", cursor) : -1;
      let next = -1;
      let kind: "tick" | "colon" | "link" | "" = "";
      for (const [index, candidate] of [[tick, "tick"], [colon, "colon"], [open, "link"]] as const) {
        if (index === -1) continue;
        if (next === -1 || index < next) {
          next = index;
          kind = candidate;
        }
      }
      if (next === -1) return add(text.slice(cursor));
      if (kind === "link") {
        const image = next > cursor && text[next - 1] === "!";
        if (!add(text.slice(cursor, image ? next - 1 : next))) return false;
      } else if (!add(text.slice(cursor, next))) return false;
      if (kind === "tick") {
        let size = 0;
        while (text[next + size] === "`") size += 1;
        let search = next + size;
        let close = -1;
        while (search < text.length) {
          const at = text.indexOf("`", search);
          if (at === -1) break;
          let run = 0;
          while (text[at + run] === "`") run += 1;
          if (run === size) {
            close = at + run;
            break;
          }
          search = at + run;
        }
        if (close === -1) return false;
        flush();
        cursor = close;
        continue;
      }
      if (kind === "colon") {
        const run = /^:+/.exec(text.slice(next))![0]!;
        if (run.length > 1) {
          if (!add(run)) return false;
          cursor = next + run.length;
          continue;
        }
        const name = DIRECTIVE_NAME.exec(text.slice(next));
        if (name === null || text[next + name[0].length] === ":") {
          if (!add(":")) return false;
          cursor = next + 1;
          continue;
        }
        flush();
        let at = next + name[0].length;
        let label: string | undefined;
        if (text[at] === "[") {
          const close = text.indexOf("]", at + 1);
          if (close === -1) return false;
          label = text.slice(at + 1, close);
          if (/[\[\]\n]/.test(label)) return false;
          at = close + 1;
        }
        if (text[at] === "{") return false;
        if (label !== undefined && label !== "") {
          if (!addInline(label, false)) return false;
          flush();
        }
        cursor = at;
        continue;
      }
      const image = next > cursor && text[next - 1] === "!";
      let close = -1;
      let bracketDepth = 0;
      for (let at = next; at < text.length; at += 1) {
        const char = text[at]!;
        if (char === "\\" || char === "\n") return false;
        if (char === "[") bracketDepth += 1;
        else if (char === "]") {
          bracketDepth -= 1;
          if (bracketDepth === 0) {
            close = at;
            break;
          }
        }
      }
      if (close === -1) return false;
      const label = text.slice(next + 1, close);
      if (/[\[\]\n]/.test(label)) return false;
      if (text[close + 1] !== "(") {
        if (!add("[")) return false;
        cursor = next + 1;
        continue;
      }
      let at = close + 2;
      let depth = 0;
      let end = -1;
      while (at < text.length) {
        const char = text[at]!;
        if (char === "(") depth += 1;
        else if (char === ")") {
          if (depth === 0) {
            end = at;
            break;
          }
          depth -= 1;
        } else if (char === " " || char === "\t" || char === "\\" || char === '"' || char === "'" || char === "<" || char === ">" || char === "[" || char === "]") {
          return false;
        }
        at += 1;
      }
      if (end === -1) return false;
      flush();
      if (!image && label !== "") {
        if (!addInline(label, false)) return false;
        flush();
      }
      cursor = end + 1;
    }
    return true;
  };
  let blockStart = true;
  let inList = false;
  let containers = 0;
  let fence: { readonly char: string; readonly length: number } | undefined;
  for (const rawLine of markdown.split("\n")) {
    if (fence !== undefined) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rawLine);
      if (close !== null && close[1]![0] === fence.char && close[1]!.length >= fence.length) {
        fence = undefined;
        blockStart = true;
      }
      continue;
    }
    if (rawLine.includes("\t")) return undefined;
    let prefixEnd = 0;
    let quoted = false;
    for (;;) {
      let spaces = 0;
      while (prefixEnd < rawLine.length && rawLine[prefixEnd] === " " && spaces < 4) {
        spaces += 1;
        prefixEnd += 1;
      }
      if (spaces >= 4 || rawLine[prefixEnd] === "\t") return undefined;
      if (rawLine[prefixEnd] === ">") {
        prefixEnd += 1;
        if (rawLine[prefixEnd] === " ") prefixEnd += 1;
        blockStart = true;
        quoted = true;
        continue;
      }
      break;
    }
    let content = rawLine.slice(prefixEnd);
    // Thematic breaks count no prose; let the parser decide every spaced variant.
    if (/^(?:\*(?:[ \t]*\*){2,}|-(?:[ \t]*-){2,}|_(?:[ \t]*_){2,})[ \t]*$/.test(content)) return undefined;
    const openFence = /^(`{3,}|~{3,})/.exec(content);
    if (openFence !== null) {
      // A blockquote fence can end at lazy blockquote boundaries the line scan does not model.
      if (quoted) return undefined;
      const marker = openFence[1]!;
      if (marker[0] === "`" && content.slice(marker.length).includes("`")) return undefined;
      fence = { char: marker[0]!, length: marker.length };
      flush();
      blockStart = true;
      if (prefixEnd === 0) inList = false;
      continue;
    }
    if (content.startsWith(":::")) {
      const directive = containerDirectiveLine(content);
      if (directive === undefined) return undefined;
      flush();
      if (directive.kind === "close") {
        if (containers === 0) return undefined;
        containers -= 1;
      } else {
        containers += 1;
        if (directive.label !== undefined && directive.label !== "") {
          if (!addInline(directive.label, false)) return undefined;
          flush();
        }
      }
      blockStart = true;
      continue;
    }
    if (content.startsWith("::") && content.length > 2 && /[a-zA-Z]/.test(content[2]!)) {
      if (!leafDirectiveLine(content)) return undefined;
      flush();
      blockStart = true;
      continue;
    }
    if (content.trim() === "") {
      flush();
      blockStart = true;
      continue;
    }
    if (/^\s*\[[^\]]+\]:/.test(content) || content.includes("[^") || content.includes("][")) return undefined;
    const heading = /^#{1,6}(?:[ \t]+|$)/.exec(content);
    let listItem = false;
    if (heading !== null) {
      content = content.slice(heading[0].length);
      inList = false;
    } else {
      const ordered = /^(\d{1,9})([.)])([ \t]+|$)/.exec(content);
      if (ordered !== null && ordered[3]!.length >= 5) return undefined;
      const orderedRest = ordered === null ? "" : content.slice(ordered[0].length);
      if (ordered !== null && (blockStart || inList || (ordered[1] === "1" && orderedRest.trim() !== ""))) {
        content = orderedRest;
        inList = true;
        listItem = true;
      } else {
        const bullet = /^[-+*]([ \t]+|$)/.exec(content);
        if (bullet !== null) {
          if ((bullet[1]?.length ?? 0) >= 5) return undefined;
          content = content.slice(bullet[0].length);
          inList = true;
          listItem = true;
        } else if (prefixEnd === 0 && blockStart) {
          inList = false;
        }
      }
    }
    if (listItem) {
      const task = /^\[[ xX]\](?:[ \t]+|$)/.exec(content);
      if (task !== null) content = content.slice(task[0].length);
      if (content.startsWith(":::") || /^::[a-zA-Z]/.test(content)) return undefined;
      if (/^(?:[-+*]|\d{1,9}[.)])[ \t]+/.test(content)) return undefined;
      if (/^(`{3,}|~{3,})/.test(content) || /^\s*\[[^\]]+\]:/.test(content)) return undefined;
    }
    if (!addInline(content, true)) return undefined;
    pending += " ";
    flush();
    blockStart = heading !== null || quoted;
  }
  flush();
  return fence === undefined && containers === 0 ? parts.join(" ") : undefined;
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The text of a raw HTML fragment with its tags, comments, and embedded code removed; the prose between tags stays. */
function htmlText(value: string): string {
  return value
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ");
}

/** Collects the prose of one node. Each text run is its own part, so adjacent blocks never merge into one word. */
function collect(node: MarkdownNode, parts: string[]): void {
  if (NOT_PROSE.has(node.type)) return;
  if (node.type === "text") {
    if (node.value !== undefined) parts.push(node.value);
    return;
  }
  if (node.type === "html") {
    if (node.value !== undefined) parts.push(htmlText(node.value));
    return;
  }
  for (const child of node.children ?? []) collect(child, parts);
}

/**
 * The prose of a Markdown body, with fenced and inline code, images, link definitions, and HTML tags removed.
 * Front matter is already absent from `Page.markdown`. Text between HTML tags is kept, as a browser renders it.
 */
function proseOf(markdown: string): string {
  const tree = PARSER.parse(markdown) as unknown as MarkdownNode;
  const parts: string[] = [];
  collect(tree, parts);
  return parts.join(" ");
}

/**
 * Counts the words in a Markdown body.
 *
 * Fenced code, indented code, inline code, images, and HTML markup are not prose. A Latin or Cyrillic word follows
 * Unicode word boundaries, so `don't` is one word and `state-of-the-art` is four. A Persian or Arabic word is a run
 * of Arabic-script letters, including the zero-width non-joiner (U+200C), so `می‌شود` and `کتاب‌ها` are one word
 * each. Han, Hiragana, Katakana, and Hangul have no spaces between words, so each code point counts as one word.
 */
export function countWords(markdown: string): number {
  const text = fastProse(markdown) ?? proseOf(markdown);
  let words = 0;
  for (const char of text) {
    if (CJK_CHAR.test(char)) words += 1;
  }
  // CJK is counted per code point above; the remaining scripts use the segmenter's word boundaries.
  for (const part of WORDS.segment(text.replace(CJK_ALL, " "))) {
    if (part.isWordLike) words += 1;
  }
  return words;
}

/** The rate to use, accepting only a finite positive number and falling back to the documented default. */
function rateOf(options?: ReadingTimeOptions): number {
  const rate = options?.wordsPerMinute;
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_WORDS_PER_MINUTE;
}

/** Reading time in whole minutes: `ceil(words / rate)`, so a page never rounds down to zero unless it has no words. */
export function minutesFor(words: number, options?: ReadingTimeOptions): number {
  return Math.ceil(words / rateOf(options));
}

/** One doc page's reading time, from its Markdown body. */
export function readingTimeOf(page: Page, options?: ReadingTimeOptions): ReadingTimePage {
  const words = countWords(page.markdown);
  return { url: page.url, words, minutes: minutesFor(words, options), source: page.source.file };
}

/**
 * Every doc page's reading time, sorted by URL. App and asset pages are skipped, since they are programs or files
 * rather than prose. The default rate is {@link DEFAULT_WORDS_PER_MINUTE}; a caller may override it through
 * {@link ReadingTimeOptions}.
 */
export function readingTimeForPages(pages: readonly Page[], options?: ReadingTimeOptions): readonly ReadingTimePage[] {
  return pages
    .filter((page) => page.kind === "doc")
    .map((page) => readingTimeOf(page, options))
    .sort((a, b) => byCodePoint(a.url, b.url));
}

/**
 * The `reading-time` fact: each doc page's word count and reading time, so a theme can read the same numbers during
 * render that the `reading-time` output writes. A site's `_data/reading-time.yml` wins over this value.
 */
export const readingTime: Fact = {
  name: "reading-time",
  compute({ pages }) {
    return readingTimeForPages(pages);
  },
};
