/**
 * Size-capped pruning for the whole build cache folder (#2699).
 *
 * The cap is enforced in logical units, never by deleting a file from the middle of an entry: whole-build entries are
 * removed with their manifests and any blob no remaining entry still names, render and search settings folders are
 * removed as folders, social PNG/JSON pairs leave together, and the other per-page caches lose complete files. The entry
 * and active render folder the current build just used can be named as live and are never removed, so pruning can never
 * corrupt the build that asked for it.
 */
import { readdir, readFile, rm, rmdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ARTIFACTS_DIR, cacheLockInternals } from "./cache.ts";

/** A key has 64 lowercase hexadecimal characters, and so does an entry folder. */
const KEY = /^[0-9a-f]{64}$/;

interface FoundFile {
  readonly abs: string;
  readonly rel: string;
  readonly bytes: number;
  readonly mtime: number;
}

interface Unit {
  readonly id: string;
  readonly paths: string[];
  readonly bytes: number;
  readonly mtime: number;
  readonly protected: boolean;
  readonly entryKey?: string;
  readonly removeDir?: string;
}

/** What a size prune should never remove: the current whole-build entry and relative cache paths that are live. */
export interface CachePruneOptions {
  readonly keepKey?: string;
  readonly keepPaths?: readonly string[];
}

/** Every regular file under `root`, skipping the lock folder and following no directory entries outside it. */
async function filesUnder(root: string): Promise<FoundFile[]> {
  const found: FoundFile[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (prefix === "" && entry.name === ".lock") continue;
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(abs, rel);
      } else if (entry.isFile()) {
        const info = await stat(abs).catch(() => undefined);
        if (info !== undefined && info.isFile()) found.push({ abs, rel, bytes: info.size, mtime: info.mtimeMs });
      }
    }
  }
  await walk(root, "");
  return found;
}

/** A relative path with `/` separators and no leading `./`. */
function normalized(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
}

/** Reads an entry manifest's blob names, or an empty list when the manifest cannot be trusted. */
async function manifestBlobs(dir: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as { files?: unknown };
    if (!Array.isArray(parsed.files)) return [];
    return parsed.files
      .map((file) => (typeof file === "object" && file !== null ? (file as { sha256?: unknown }).sha256 : undefined))
      .filter((blob): blob is string => typeof blob === "string" && KEY.test(blob));
  } catch {
    return [];
  }
}

/**
 * Removes the oldest cache units until the folder is at most `maxBytes`, never touching `keepKey`, `keepPaths`, or a
 * blob a protected/retained whole-build entry still names. Returns the remaining byte count; a cap smaller than the
 * live set leaves the live bytes in place instead of corrupting them.
 */
export async function pruneCacheToBytes(cacheRoot: string, maxBytes: number, options: CachePruneOptions = {}): Promise<number> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return 0;
  const held = await cacheLockInternals.lockCache(cacheRoot);
  if (typeof held === "string") return 0;
  try {
    const files = await filesUnder(cacheRoot);
    const entryDirs: string[] = [];
    try {
      for (const entry of await readdir(cacheRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && KEY.test(entry.name)) entryDirs.push(entry.name);
      }
    } catch {
      // The cache root disappeared between locking and listing; there is nothing to prune.
    }
    const entryBlobs = new Map<string, Set<string>>();
    const blobRefs = new Map<string, Set<string>>();
    for (const key of entryDirs) {
      const blobs = new Set(await manifestBlobs(join(cacheRoot, key)));
      entryBlobs.set(key, blobs);
      for (const blob of blobs) {
        const refs = blobRefs.get(blob) ?? new Set<string>();
        refs.add(key);
        blobRefs.set(blob, refs);
      }
    }

    const keepKey = options.keepKey;
    const keepPaths = (options.keepPaths ?? []).map(normalized);
    const isProtectedPath = (id: string): boolean => keepPaths.some((path) => id === path || id.startsWith(`${path}/`));
    const units = new Map<string, { id: string; paths: string[]; bytes: number; mtime: number; protected: boolean; entryKey?: string; removeDir?: string }>();
    const blobSizes = new Map<string, { abs: string; bytes: number }>();
    let total = 0;

    const unitOf = (
      id: string,
      file: FoundFile,
      protectedPath: boolean,
      extra: { entryKey?: string; removeDir?: string } = {},
    ): void => {
      const existing = units.get(id);
      if (existing === undefined) {
        units.set(id, {
          id,
          paths: [file.abs],
          bytes: file.bytes,
          mtime: file.mtime,
          protected: protectedPath || extra.entryKey === keepKey,
          ...(extra.entryKey === undefined ? {} : { entryKey: extra.entryKey }),
          ...(extra.removeDir === undefined ? {} : { removeDir: extra.removeDir }),
        });
        return;
      }
      existing.paths.push(file.abs);
      existing.bytes += file.bytes;
      existing.mtime = Math.max(existing.mtime, file.mtime);
    };

    for (const file of files) {
      const parts = file.rel.split("/");
      const top = parts[0]!;
      if (top === ARTIFACTS_DIR) {
        const name = parts.slice(1).join("/");
        const refs = blobRefs.get(name);
        if (!name.includes("/") && refs !== undefined && refs.size > 0) {
          blobSizes.set(name, { abs: file.abs, bytes: file.bytes });
          total += file.bytes;
        } else {
          await rm(file.abs, { force: true }).catch(() => undefined);
        }
        continue;
      }
      total += file.bytes;
      if (KEY.test(top)) {
        unitOf(top, file, false, { entryKey: top, removeDir: join(cacheRoot, top) });
        continue;
      }
      if ((top === "render" || top === "search") && parts.length >= 3 && !parts[1]!.startsWith(".")) {
        const id = `${top}/${parts[1]!}`;
        unitOf(id, file, isProtectedPath(id), { removeDir: join(cacheRoot, top, parts[1]!) });
        continue;
      }
      if (top === "social-images" && parts.length >= 3) {
        const base = parts[2]!.replace(/\.(?:png|json)$/, "");
        const id = `social-images/${parts[1]!}/${base}`;
        unitOf(id, file, false);
        continue;
      }
      const id = `file:${file.rel}`;
      unitOf(id, file, isProtectedPath(file.rel));
    }

    const ordered = [...units.values()].sort((a, b) => a.mtime - b.mtime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const unit of ordered) {
      if (total <= maxBytes) break;
      if (unit.protected) continue;
      if (unit.entryKey !== undefined) {
        await rm(join(cacheRoot, unit.entryKey), { recursive: true, force: true }).catch(() => undefined);
        total -= unit.bytes;
        for (const blob of entryBlobs.get(unit.entryKey) ?? []) {
          const refs = blobRefs.get(blob);
          if (refs === undefined) continue;
          refs.delete(unit.entryKey);
          if (refs.size > 0) continue;
          const info = blobSizes.get(blob);
          if (info === undefined) continue;
          await rm(info.abs, { force: true }).catch(() => undefined);
          total -= info.bytes;
          blobSizes.delete(blob);
        }
        continue;
      }
      if (unit.removeDir !== undefined) {
        await rm(unit.removeDir, { recursive: true, force: true }).catch(() => undefined);
      } else {
        for (const path of unit.paths) await rm(path, { force: true }).catch(() => undefined);
        const parent = unit.paths[0] === undefined ? undefined : dirname(unit.paths[0]);
        if (parent !== undefined && parent !== cacheRoot) await rmdir(parent).catch(() => undefined);
      }
      total -= unit.bytes;
    }
    return Math.max(0, total);
  } finally {
    await cacheLockInternals.unlockCache(cacheRoot, held.token);
  }
}
