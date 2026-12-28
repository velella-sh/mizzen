/**
 * Cache selection and size controls for `mizzen build` (#2687, #2699).
 *
 * A build cache is not one thing: the whole-build entry and artifact store, the per-page render cache, the page parse
 * cache, Pagefind's search cache, social-image cache, dependency slices, and example results all live under the same
 * `.mizzen/cache` folder. On an ephemeral CI runner the whole-build artifact store is usually thrown away, while render,
 * search, or social entries may still be worth restoring. These helpers resolve the explicit controls once at the CLI
 * edge and keep the default local behavior unchanged.
 */
import type { CacheKind as ContractCacheKind } from "../contracts/cache.ts";

/** Every cache kind a build can keep, in the order documentation lists them. */
export const CACHE_KINDS = ["build", "render", "pages", "search", "social", "deps", "examples"] as const;

/** One selectable cache kind. */
export type CacheKind = ContractCacheKind;

/** A parsed cache-kind list, or the reason the user's value is not one. */
export type ParsedCacheKinds = { readonly kinds: readonly CacheKind[]; readonly error?: undefined } | { readonly kinds?: undefined; readonly error: string };

/** Splits a comma-separated cache-kind list; `all` names every kind, and duplicates collapse in canonical order. */
export function parseCacheKinds(raw: string): ParsedCacheKinds {
  const parts = raw.split(",").map((part) => part.trim()).filter((part) => part !== "");
  if (parts.length === 0) return { error: "cache kinds must name at least one kind" };
  if (parts.includes("all")) {
    if (parts.length > 1) return { error: "cache kinds: use all alone or name individual kinds" };
    return { kinds: [...CACHE_KINDS] };
  }
  const unknown = parts.find((part) => !(CACHE_KINDS as readonly string[]).includes(part));
  if (unknown !== undefined) return { error: `unknown cache kind "${unknown}"; use one of ${CACHE_KINDS.join(", ")}, or all` };
  const chosen = new Set(parts);
  return { kinds: CACHE_KINDS.filter((kind) => chosen.has(kind)) };
}

/** The CLI flags that shape cache behavior before the environment and defaults are applied. */
export interface CacheFlags {
  readonly noCache?: boolean;
  readonly kinds?: readonly CacheKind[];
  readonly maxBytes?: number;
}

/** The effective cache settings after flag, environment, and default precedence. */
export interface CacheControls {
  readonly cache: boolean;
  readonly cacheKinds: readonly CacheKind[];
  readonly cacheMaxBytes?: number;
}

/** Reads a non-negative byte count from an environment variable. */
function parseMaxBytes(raw: string): number | string {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return `cache max bytes must be a whole number of at least 0, not ${raw}`;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return `cache max bytes is too large: ${raw}`;
  return value;
}

/** Reads a boolean environment value; empty means unset. */
function parseCacheEnv(raw: string): boolean | string | undefined {
  const value = raw.trim().toLowerCase();
  if (value === "") return undefined;
  if (value === "0" || value === "false" || value === "off" || value === "no") return false;
  if (value === "1" || value === "true" || value === "on" || value === "yes") return true;
  return `MIZZEN_CACHE must be 0 or 1 (or false/true), not ${raw}`;
}

/**
 * Resolves the cache controls: a flag wins over its environment variable, which wins over the default. The default is
 * cache on with every kind, matching local `mizzen build`; `--no-cache` and `MIZZEN_CACHE=0` turn the whole cache off.
 */
export function resolveCacheControls(flags: CacheFlags = {}, env: NodeJS.ProcessEnv = process.env): CacheControls | string {
  let enabled = true;
  if (flags.noCache !== true) {
    const raw = env["MIZZEN_CACHE"];
    if (raw !== undefined) {
      const read = parseCacheEnv(raw);
      if (typeof read === "string") return read;
      if (read !== undefined) enabled = read;
    }
  } else {
    enabled = false;
  }

  let cacheKinds: readonly CacheKind[] = [...CACHE_KINDS];
  if (flags.kinds !== undefined) {
    cacheKinds = [...new Set(flags.kinds)];
  } else {
    const raw = env["MIZZEN_CACHE_KINDS"];
    if (raw !== undefined && raw.trim() !== "") {
      const parsed = parseCacheKinds(raw);
      if (parsed.kinds === undefined) return `MIZZEN_CACHE_KINDS: ${parsed.error}`;
      cacheKinds = parsed.kinds;
    }
  }

  let cacheMaxBytes: number | undefined = flags.maxBytes;
  if (cacheMaxBytes === undefined) {
    const raw = env["MIZZEN_CACHE_MAX_BYTES"];
    if (raw !== undefined && raw.trim() !== "") {
      const read = parseMaxBytes(raw);
      if (typeof read === "string") return `MIZZEN_CACHE_MAX_BYTES: ${read}`;
      cacheMaxBytes = read;
    }
  }
  return {
    cache: enabled,
    cacheKinds,
    ...(cacheMaxBytes === undefined ? {} : { cacheMaxBytes }),
  };
}
