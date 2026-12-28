/** Stable references for values JSON cannot serialize, so an output cache still distinguishes them. */
const REFERENCES = new WeakMap<object, number>();
const SYMBOLS = new Map<symbol, number>();
let nextReference = 1;
let nextSymbol = 1;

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

/** An identity number for a symbol; symbols cannot be WeakMap keys. */
function symbolId(value: symbol): number {
  let id = SYMBOLS.get(value);
  if (id === undefined) {
    id = nextSymbol;
    nextSymbol += 1;
    SYMBOLS.set(value, id);
  }
  return id;
}

/** Encodes a value self-delimitingly, keeping nested undefined, functions, and symbols distinct from omission. */
function encode(value: unknown, active: Set<object>): string {
  if (value === undefined) return "u";
  if (value === null) return "n";
  const kind = typeof value;
  if (kind === "string") return `s${JSON.stringify(value)}`;
  if (kind === "number") return `d${Object.is(value, -0) ? "-0" : String(value)}`;
  if (kind === "boolean") return value ? "b1" : "b0";
  if (kind === "bigint") return `i${String(value)}`;
  if (typeof value === "symbol") return `y${symbolId(value)}`;
  if (typeof value === "function") return `f${referenceOf(value)}`;

  const object = value as Record<string, unknown>;
  if (active.has(object)) throw new TypeError("cyclic data");
  const toJSON = (object as { readonly toJSON?: unknown }).toJSON;
  if (typeof toJSON === "function") return encode(toJSON.call(object), active);
  active.add(object);
  try {
    if (Array.isArray(object)) return `a[${object.map((item) => encode(item, active)).join(",")}]`;
    const keys = Object.keys(object);
    return `o{${keys.map((key) => `${JSON.stringify(key)}:${encode(object[key], active)}`).join(",")}}`;
  } finally {
    active.delete(object);
  }
}

/**
 * A cache key for one data input. Serialized content catches an override mutated in place between two calls on the
 * same site, including nested values JSON would drop; a value JSON cannot serialize falls back to its identity.
 */
export function dataKeyOf(value: unknown): string {
  try {
    return encode(value, new Set());
  } catch {
    return value !== null && (typeof value === "object" || typeof value === "function")
      ? `o:${referenceOf(value)}`
      : "u";
  }
}
