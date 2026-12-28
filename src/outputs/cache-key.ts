/** Stable references for values JSON cannot serialize, so an output cache still distinguishes them. */
const REFERENCES = new WeakMap<object, number>();
let nextReference = 1;

/** A weak identity number for an object or function, stable for the life of the process. */
function referenceOf(value: object): number {
  let id = REFERENCES.get(value);
  if (id === undefined) {
    id = nextReference;
    nextReference += 1;
    REFERENCES.set(value, id);
  }
  return id;
}

/**
 * A cache key for one data input. Serialized content catches an override mutated in place between two calls on the
 * same site; a value JSON cannot serialize falls back to its identity rather than colliding with another value.
 */
export function dataKeyOf(value: unknown): string {
  if (value === undefined) return "u";
  if (value === null) return "n";
  const kind = typeof value;
  if (kind === "string") return `s:${value}`;
  if (kind === "number" || kind === "boolean" || kind === "bigint" || kind === "symbol") {
    return `${kind}:${String(value)}`;
  }
  try {
    const text = JSON.stringify(value);
    if (text !== undefined) return `j:${text}`;
  } catch {
    // A cyclic or otherwise unserializable value is keyed by identity below.
  }
  return `o:${referenceOf(value)}`;
}
