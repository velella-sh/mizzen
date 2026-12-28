import type { DataRecord, Diagnostic, RecordPos } from "../contracts/index.ts";
import type { JsonFieldSpan, JsonRootSpans } from "./json-spans.ts";
import { lineIndex, sourcePosOf, spanOf } from "./positions.ts";

/** A plain own-key copy of a parsed mapping, so a key such as `__proto__` is a field and not the prototype. */
export function plainOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    Object.defineProperty(copy, key, {
      value: (value as Record<string, unknown>)[key],
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return copy;
}

/** The scalar id of a record, as the config names it or as `id`; `undefined` when it is missing or not a scalar. */
export function idOf(fields: Readonly<Record<string, unknown>>, idField: string): string | undefined {
  const value = fields[idField];
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
}

/**
 * Builds records from an already-validated JSON document using its own source spans instead of a YAML AST. The ranges
 * match the ones the YAML parser gives JSON: a scalar or string covers its source token and an object or array covers
 * its braces or brackets. A nested `records` path still goes through the YAML parser, since it walks the document tree.
 */
export function recordsOfJson(
  collection: string,
  file: string,
  text: string,
  value: unknown,
  idField: string,
  diagnostics: Diagnostic[],
  spans: JsonRootSpans,
): DataRecord[] | undefined {
  const index = lineIndex(text);
  const posOf = (start: number, end: number) => spanOf(index, file, start, end);
  if (spans.kind === "scalar") {
    diagnostics.push({
      id: "data.collection-shape",
      severity: "error",
      message: `Collection "${collection}" must be a list of records or a mapping of id to record.`,
      pos: sourcePosOf(posOf(spans.start, spans.end)),
      help: "Start the file with `- id: …` for a list, or `id:` followed by fields for a mapping.",
    });
    return undefined;
  }
  const fieldMaps = (fields: readonly JsonFieldSpan[]): { readonly fieldPositions: Record<string, RecordPos>; readonly keyPositions: Record<string, RecordPos> } => {
    const fieldPositions: Record<string, RecordPos> = {};
    const keyPositions: Record<string, RecordPos> = {};
    for (const field of fields) {
      fieldPositions[field.name] = posOf(field.valueStart, field.valueEnd);
      keyPositions[field.name] = posOf(field.keyStart, field.keyEnd);
    }
    return { fieldPositions, keyPositions };
  };
  const records: DataRecord[] = [];
  if (spans.kind === "array") {
    const list = Array.isArray(value) ? value : [];
    for (let position = 0; position < spans.items.length; position++) {
      const item = spans.items[position]!;
      const fields = plainOf(list[position]);
      const itemPos = posOf(item.start, item.end);
      if (fields === undefined) {
        diagnostics.push({
          id: "data.record-not-mapping",
          severity: "error",
          message: `Record ${position + 1} of "${collection}" is not a mapping of fields.`,
          pos: sourcePosOf(itemPos),
          help: "Write each record as `field: value` pairs.",
        });
        continue;
      }
      const id = idOf(fields, idField);
      if (id === undefined) {
        diagnostics.push({
          id: "data.record-missing-id",
          severity: "error",
          message: `A record of "${collection}" has no "${idField}" field to use as its id.`,
          pos: sourcePosOf(itemPos),
          help: `Add a scalar \`${idField}\` field, or set \`collections.${collection}.id\` to another field.`,
        });
        continue;
      }
      records.push({ id, fields, position: itemPos, ...fieldMaps(item.fields ?? []) });
    }
    return records;
  }
  const map = plainOf(value) ?? {};
  for (const entry of spans.entries) {
    const fields = plainOf(map[entry.name]);
    if (fields === undefined) {
      diagnostics.push({
        id: "data.record-not-mapping",
        severity: "error",
        message: `An entry of "${collection}" is not a mapping of fields keyed by its id.`,
        pos: sourcePosOf(posOf(entry.valueStart, entry.valueEnd)),
        help: "Write each entry as `id:` followed by its fields.",
      });
      continue;
    }
    records.push({
      id: entry.name,
      fields,
      position: posOf(entry.valueStart, entry.valueEnd),
      ...fieldMaps(entry.fields ?? []),
    });
  }
  return records;
}
