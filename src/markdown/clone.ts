/** Deep-clones plain trees such as mdast nodes, faster than structuredClone for many small nodes. */
export function cloneTree<T>(value: T): T {
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let index = 0; index < value.length; index++) out[index] = cloneTree(value[index]);
    return out as T;
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      const copied = cloneTree(source[key]);
      if (key === "__proto__") {
        Object.defineProperty(out, key, { value: copied, writable: true, enumerable: true, configurable: true });
      } else {
        out[key] = copied;
      }
    }
    return out as T;
  }
  return value;
}
