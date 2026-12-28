/**
 * Fits a text into a slot: wraps it to the slot's width, shrinks it within the slot's range, and ends it with an
 * ellipsis when it still does not fit. Widths come from a measuring function the caller gives, never from the system,
 * so the same text and the same fonts always give the same lines.
 */

/** Measures `text` at font size `size`, in the units of the slot's width. */
export type Measure = (text: string, size: number) => number;

/** What to fit and where. */
export interface FitInput {
  /** The text to place; any run of white space is one space. */
  readonly text: string;
  /** Width of the slot's box. */
  readonly width: number;
  /** The largest font size, tried first. */
  readonly maxSize: number;
  /** The smallest font size. */
  readonly minSize: number;
  /** The most lines. */
  readonly maxLines: number;
  /** Measures a string at a size. */
  readonly measure: Measure;
}

/** The lines to draw. */
export interface FitResult {
  /** The lines, in reading order. */
  readonly lines: readonly string[];
  /** The font size they fit at. */
  readonly size: number;
  /** True when the text did not fit even at the smallest size and was cut with an ellipsis. */
  readonly truncated: boolean;
  /** True when the text reads right to left. */
  readonly rtl: boolean;
}

const ELLIPSIS = "…";
const JOINING = /^[\p{M}‌‍]$/u;
const STRONG_RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/u;
const STRONG_LTR = /[A-Za-zÀ-ʸͰ-֏ऀ-῿Ⰰ-﬜]/u;

/** True when the first strongly directional character of `text` is right to left, as the Unicode bidi rule decides. */
export function isRtl(text: string): boolean {
  for (const char of text) {
    if (STRONG_RTL.test(char)) return true;
    if (STRONG_LTR.test(char)) return false;
  }
  return false;
}

/** Splits `word` into the groups a line may not break inside: a base character with the marks and joiners after it. */
function clusters(word: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (const char of word) {
    if (current !== "" && !JOINING.test(char)) {
      parts.push(current);
      current = char;
    } else current += char;
  }
  if (current !== "") parts.push(current);
  return parts;
}

/** The first code point of a cluster; clusters after the first always start on a base character. */
function baseOf(cluster: string): string {
  return String.fromCodePoint(cluster.codePointAt(0)!);
}

/** Breaks `word` into pieces that each fit `width`, never between a character and the marks that follow it. */
function breakWord(word: string, width: number, size: number, measure: Measure): string[] {
  const parts = clusters(word);
  const pieces: string[] = [];
  let start = 0;
  while (start < parts.length) {
    let end = start + 1;
    // A join mark is appended without a width check, so a piece grows by a cluster when the line plus the next base
    // character still fits; the binary search checks that same condition.
    const maxExtra = parts.length - start - 1;
    if (maxExtra > 0) {
      let low = 1;
      let high = maxExtra;
      let extra = 0;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (measure(parts.slice(start, start + mid).join("") + baseOf(parts[start + mid]!), size) <= width) {
          extra = mid;
          low = mid + 1;
        } else high = mid - 1;
      }
      end = start + 1 + extra;
    }
    pieces.push(parts.slice(start, end).join(""));
    start = end;
  }
  return pieces;
}

/** Greedy wrap of `words` at `size`; `fits` is false when a single word is wider than the box. */
function wrap(words: readonly string[], width: number, size: number, measure: Measure): { lines: string[]; fits: boolean } {
  const lines: string[] = [];
  let fits = true;
  let start = 0;
  while (start < words.length) {
    const rest = words.slice(start);
    const whole = rest.join(" ");
    if (measure(whole, size) <= width) {
      lines.push(whole);
      break;
    }
    // Appending a word only widens a line, so binary search the last word that fits in this one.
    let low = 1;
    let high = rest.length - 1;
    let best = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (measure(rest.slice(0, mid).join(" "), size) <= width) {
        best = mid;
        low = mid + 1;
      } else high = mid - 1;
    }
    if (best === 0) {
      fits = false;
      best = 1;
    }
    lines.push(rest.slice(0, best).join(" "));
    start += best;
  }
  return { lines, fits };
}

/** `line` shortened, with an ellipsis, until it fits `width`. */
function ellipsize(line: string, width: number, size: number, measure: Measure): string {
  const chars = [...line.trimEnd()];
  let fit = chars.length;
  if (fit > 0 && measure(chars.join("") + ELLIPSIS, size) > width) {
    let low = 1;
    let high = fit - 1;
    fit = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (measure(chars.slice(0, mid).join("") + ELLIPSIS, size) <= width) {
        fit = mid;
        low = mid + 1;
      } else high = mid - 1;
    }
  }
  while (fit > 0 && JOINING.test(chars[fit - 1]!)) fit -= 1;
  return chars.slice(0, fit).join("").trimEnd() + ELLIPSIS;
}

/** Fits `input.text` into its slot. An empty text gives no lines. */
export function fitText(input: FitInput): FitResult {
  const text = input.text.replace(/\s+/g, " ").trim();
  const rtl = isRtl(text);
  if (text === "") return { lines: [], size: input.maxSize, truncated: false, rtl };
  const { width, measure, maxLines } = input;
  const words = text.split(" ");

  // The exact sizes the old one-step scan tried, including the same floating values for decimal sizes.
  const sizes: number[] = [];
  for (let size = input.maxSize; size >= input.minSize; size -= 1) sizes.push(size);

  const fits = (result: { lines: string[]; fits: boolean }): boolean => result.fits && result.lines.length <= maxLines;
  let minLines: string[] | undefined;

  if (sizes.length > 0) {
    const first = wrap(words, width, sizes[0]!, measure);
    if (fits(first)) return { lines: first.lines, size: sizes[0]!, truncated: false, rtl };
    if (sizes.length === 1) {
      if (sizes[0] === input.minSize && first.fits) minLines = first.lines;
    } else {
      const lastIndex = sizes.length - 1;
      const last = wrap(words, width, sizes[lastIndex]!, measure);
      if (fits(last)) {
        let low = 1;
        let high = lastIndex - 1;
        let bestLines = last.lines;
        let bestSize = sizes[lastIndex]!;
        while (low <= high) {
          const mid = (low + high) >> 1;
          const result = wrap(words, width, sizes[mid]!, measure);
          if (fits(result)) {
            bestLines = result.lines;
            bestSize = sizes[mid]!;
            high = mid - 1;
          } else low = mid + 1;
        }
        return { lines: bestLines, size: bestSize, truncated: false, rtl };
      }
      // The last tested size is the smallest one the step reached; only when it is exactly minSize do its wrapped
      // lines stand in for the fallback pass below.
      if (sizes[lastIndex] === input.minSize && last.fits) minLines = last.lines;
    }
  }

  // Nothing fits at any size: wrap at the smallest, cutting an over-wide word into pieces, and end with an ellipsis.
  const size = input.minSize;
  let lines: string[];
  if (minLines !== undefined) {
    lines = minLines;
  } else {
    lines = [];
    let line = "";
    for (const word of words) {
      if (measure(word, size) > width) {
        if (line !== "") lines.push(line);
        const pieces = breakWord(word, width, size, measure);
        line = pieces.pop() ?? "";
        lines.push(...pieces);
        continue;
      }
      const candidate = line === "" ? word : `${line} ${word}`;
      if (line === "" || measure(candidate, size) <= width) line = candidate;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line !== "") lines.push(line);
  }
  if (lines.length <= maxLines) return { lines, size, truncated: false, rtl };
  const kept = lines.slice(0, maxLines);
  const last = kept.length - 1;
  kept[last] = ellipsize(`${kept[last]!} ${lines.slice(maxLines).join(" ")}`, width, size, measure);
  return { lines: kept, size, truncated: true, rtl };
}
