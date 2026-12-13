/**
 * Persisted dependency slices for a warm build (`0213-large-site-incremental`, #2220): the dependency analysis of one
 * page, kept so the next build replays it instead of reading and parsing the page again.
 *
 * A slice is only a cache of *analysis*, never of the output: replaying one adds exactly the nodes and edges the live
 * parse would have added, so the resolved graph — and every plan built from it — is identical. A slice is keyed by the
 * page's own render-cache key, which the build already trusts: that key covers the config, navigation, data, theme,
 * outputs, every page's front matter, the page's whole model (its body included), the site base, the engine, and the
 * runtime. Two builds that share a render key therefore produce the same dependency analysis for that page. A page whose
 * key changed, or one with no key at all, is parsed live; nothing is guessed from a stale entry.
 *
 * Entries live under `<dir>/<sha256(path)>.json`, so a page path never names a file directly, and a missing, corrupt,
 * oversized, or foreign-format entry is a miss. Writes are atomic (a temp file renamed into place), so a reader never
 * sees half an entry. A cache that cannot be read or written only costs the next build a parse.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "../contracts/index.ts";
import type { DependencyEdge, DependencyNode } from "./dependency-graph.ts";

/** Bumped when the meaning or shape of a slice changes, so a slice written by an older engine is never trusted. */
export const DEPENDENCY_SLICE_FORMAT = 1;

/** The largest entry this module reads or writes, in bytes: a page's edges are far below this; a larger file is not ours. */
export const MAX_SLICE_BYTES = 4 * 1024 * 1024;

/** The dependency analysis of one file: what replaying it into a graph adds, in the order the live parse adds it. */
export interface DependencySlice {
  /** The render key the analysis is valid under; a slice whose key does not match is a miss. */
  readonly key: string;
  /** The page or snippet's path, recorded so an entry never replays under the wrong path. */
  readonly path: string;
  /** Nodes the analysis added; replaying them is idempotent, so a shared node is added once. */
  readonly nodes: readonly DependencyNode[];
  /** Edges the analysis added, replayed in order. */
  readonly edges: readonly DependencyEdge[];
  /** Snippet paths the page added to the include walk, so the snippet loop still reaches them. */
  readonly includePaths: readonly string[];
  /** Data-directive messages the analysis could not resolve, pushed to the graph's `incomplete` list. */
  readonly unresolved: readonly string[];
  /** The include diagnostics the analysis reported, replayed as findings. */
  readonly diagnostics: readonly Diagnostic[];
}

/** A store of dependency slices under one folder. Reads and writes never throw; a store that fails only costs a parse. */
export interface DependencySliceStore {
  /** The slice for `path`, or `undefined` when there is none, it cannot be trusted, or it is not valid under `key`. */
  get(path: string, key: string): Promise<DependencySlice | undefined>;
  /** Writes the slice atomically. A failed write is ignored: the next build analyzes the file again. */
  set(slice: DependencySlice): Promise<void>;
}

/** SHA-256 of the text or bytes, as 64 lowercase hex characters. */
export function sliceHash(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

/** The file name one path's slice is stored under: the SHA-256 of the path, so a path never names a file directly. */
function sliceFile(dir: string, path: string): string {
  return join(dir, `${sliceHash(path)}.json`);
}

/** True when `value` has the shape this version writes, for `path`. */
function isSlice(value: unknown, path: string): value is DependencySlice {
  if (typeof value !== "object" || value === null) return false;
  const slice = value as Partial<DependencySlice>;
  return (
    slice.path === path &&
    typeof slice.key === "string" &&
    /^[0-9a-f]{64}$/.test(slice.key) &&
    Array.isArray(slice.nodes) &&
    Array.isArray(slice.edges) &&
    Array.isArray(slice.includePaths) &&
    slice.includePaths.every((entry) => typeof entry === "string") &&
    Array.isArray(slice.unresolved) &&
    slice.unresolved.every((entry) => typeof entry === "string") &&
    Array.isArray(slice.diagnostics)
  );
}

/** A slice store that can also drop the slices of pages a build no longer has. */
export interface DependencySliceStoreWithPrune extends DependencySliceStore {
  /** Removes every entry whose page path is not in `keep`, so a deleted or renamed page's slice does not linger. */
  prune(keep: Iterable<string>): Promise<void>;
}

/** The store under `dir`. A `dir` that cannot be created makes every get a miss and every set a no-op. */
export function dependencySliceStore(dir: string): DependencySliceStoreWithPrune {
  return {
    async get(path, key) {
      let text: string;
      try {
        text = await readFile(sliceFile(dir, path), "utf8");
      } catch {
        return undefined;
      }
      if (Buffer.byteLength(text) > MAX_SLICE_BYTES) return undefined;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return undefined;
      }
      if (!isSlice(parsed, path) || parsed.key !== key) return undefined;
      return parsed;
    },
    async set(slice) {
      try {
        const text = JSON.stringify(slice);
        if (Buffer.byteLength(text) > MAX_SLICE_BYTES) return;
        await mkdir(dir, { recursive: true });
        const staging = join(dir, `.${sliceHash(slice.path)}-${process.pid}-${Math.random().toString(16).slice(2)}.tmp`);
        await writeFile(staging, text);
        await rename(staging, sliceFile(dir, slice.path));
      } catch {
        // The build already succeeded; a cache that cannot be written never changes that.
      }
    },
    async prune(keep) {
      const live = new Set([...keep].map((path) => `${sliceHash(path)}.json`));
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (!/^[0-9a-f]{64}\.json$/.test(name) || live.has(name)) continue;
        await rm(join(dir, name), { force: true }).catch(() => undefined);
      }
    },
  };
}
