/**
 * Source offset spans for a valid JSON document, without building a YAML AST for it. The offsets are the ranges the
 * YAML parser reports for JSON: a string, number, or literal covers its source token, and an object or array covers its
 * braces or brackets. Only the root and one record level are kept, since records only need their own span and their
 * top-level fields' spans.
 */

/** One top-level field of a JSON object: its key, value, and for an object value its own fields. */
export interface JsonFieldSpan {
  readonly name: string;
  readonly keyStart: number;
  readonly keyEnd: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly fields?: readonly JsonFieldSpan[];
}

/** One element of a JSON array, with its own fields when the element is an object. */
export interface JsonItemSpan {
  readonly start: number;
  readonly end: number;
  readonly fields?: readonly JsonFieldSpan[];
}

/** The root shape a JSON document has, with the spans records and fields need. */
export interface JsonRootSpans {
  readonly kind: "array" | "object" | "scalar";
  readonly start: number;
  readonly end: number;
  /** Array elements, empty for an object or scalar root. */
  readonly items: readonly JsonItemSpan[];
  /** Object entries, empty for an array or scalar root. */
  readonly entries: readonly JsonFieldSpan[];
  /** True when any object in the document repeats a key. */
  readonly hasDuplicateKeys: boolean;
}

/** True for the four characters JSON allows as insignificant whitespace. */
function isWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

/** Decodes a JSON string token including its quotes; the fast path avoids JSON.parse for keys without escapes. */
function decodeString(raw: string): string {
  return raw.includes("\\") ? (JSON.parse(raw) as string) : raw.slice(1, -1);
}

/** Scans a valid JSON document into the offset spans its records and fields need. */
export function scanJsonSpans(text: string): JsonRootSpans {
  let at = 0;
  const length = text.length;
  let duplicateKeys = false;

  const skipWhitespace = (): void => {
    while (at < length && isWhitespace(text.charCodeAt(at))) at += 1;
  };

  /** Consumes a string token starting at its opening quote and returns its decoded value. */
  const scanString = (): string => {
    const start = at;
    at += 1;
    while (at < length) {
      const code = text.charCodeAt(at);
      if (code === 0x22) {
        at += 1;
        break;
      }
      if (code === 0x5c) at += 2;
      else at += 1;
    }
    return decodeString(text.slice(start, at));
  };

  /** Consumes one JSON value and returns its exclusive end offset. */
  const skipValue = (): number => {
    skipWhitespace();
    const code = text.charCodeAt(at);
    if (code === 0x22) {
      scanString();
      return at;
    }
    if (code === 0x7b || code === 0x5b) {
      const close = code === 0x7b ? 0x7d : 0x5d;
      const seen = new Set<string>();
      at += 1;
      skipWhitespace();
      if (text.charCodeAt(at) === close) {
        at += 1;
        return at;
      }
      for (;;) {
        skipWhitespace();
        if (code === 0x7b) {
          const name = scanString();
          if (seen.has(name)) duplicateKeys = true;
          seen.add(name);
          skipWhitespace();
          at += 1; // colon
        }
        skipValue();
        skipWhitespace();
        const separator = text.charCodeAt(at);
        if (separator === 0x2c) {
          at += 1;
          continue;
        }
        at += 1; // closing brace or bracket
        return at;
      }
    }
    const start = at;
    while (at < length) {
      const current = text.charCodeAt(at);
      if (isWhitespace(current) || current === 0x2c || current === 0x5d || current === 0x7d) break;
      at += 1;
    }
    return at === start ? at + 1 : at;
  };

  /** Consumes an object value, recording its top-level fields and each field's source span. */
  const scanRecord = (): { readonly end: number; readonly fields: readonly JsonFieldSpan[] } => {
    at += 1; // opening brace
    const fields: JsonFieldSpan[] = [];
    const seen = new Set<string>();
    skipWhitespace();
    if (text.charCodeAt(at) === 0x7d) {
      at += 1;
      return { end: at, fields };
    }
    for (;;) {
      skipWhitespace();
      const keyStart = at;
      const name = scanString();
      if (seen.has(name)) duplicateKeys = true;
      seen.add(name);
      const keyEnd = at;
      skipWhitespace();
      at += 1; // colon
      skipWhitespace();
      const valueStart = at;
      const valueEnd = skipValue();
      fields.push({ name, keyStart, keyEnd, valueStart, valueEnd });
      skipWhitespace();
      const separator = text.charCodeAt(at);
      if (separator === 0x2c) {
        at += 1;
        continue;
      }
      at += 1; // closing brace
      return { end: at, fields };
    }
  };

  skipWhitespace();
  const start = at;
  const first = text.charCodeAt(at);
  if (first === 0x5b) {
    at += 1;
    const items: JsonItemSpan[] = [];
    skipWhitespace();
    if (text.charCodeAt(at) === 0x5d) {
      at += 1;
      return { kind: "array", start, end: at, items, entries: [], hasDuplicateKeys: duplicateKeys };
    }
    for (;;) {
      skipWhitespace();
      const itemStart = at;
      if (text.charCodeAt(at) === 0x7b) {
        const record = scanRecord();
        items.push({ start: itemStart, end: record.end, fields: record.fields });
      } else {
        const itemEnd = skipValue();
        items.push({ start: itemStart, end: itemEnd });
      }
      skipWhitespace();
      if (text.charCodeAt(at) === 0x2c) {
        at += 1;
        continue;
      }
      at += 1; // closing bracket
      return { kind: "array", start, end: at, items, entries: [], hasDuplicateKeys: duplicateKeys };
    }
  }
  if (first === 0x7b) {
    at += 1;
    const entries: JsonFieldSpan[] = [];
    const seen = new Set<string>();
    skipWhitespace();
    if (text.charCodeAt(at) === 0x7d) {
      at += 1;
      return { kind: "object", start, end: at, items: [], entries, hasDuplicateKeys: duplicateKeys };
    }
    for (;;) {
      skipWhitespace();
      const keyStart = at;
      const name = scanString();
      if (seen.has(name)) duplicateKeys = true;
      seen.add(name);
      const keyEnd = at;
      skipWhitespace();
      at += 1; // colon
      skipWhitespace();
      const valueStart = at;
      if (text.charCodeAt(at) === 0x7b) {
        const record = scanRecord();
        entries.push({ name, keyStart, keyEnd, valueStart, valueEnd: record.end, fields: record.fields });
      } else {
        const valueEnd = skipValue();
        entries.push({ name, keyStart, keyEnd, valueStart, valueEnd });
      }
      skipWhitespace();
      if (text.charCodeAt(at) === 0x2c) {
        at += 1;
        continue;
      }
      at += 1; // closing brace
      return { kind: "object", start, end: at, items: [], entries, hasDuplicateKeys: duplicateKeys };
    }
  }
  const end = skipValue();
  return { kind: "scalar", start, end, items: [], entries: [], hasDuplicateKeys: duplicateKeys };
}
