/**
 * Retention pruning for whole-build cache entries (#2140): removes entries beyond the newest retention window and
 * then every stored blob no retained entry names. The caller holds the cache lock, so reading entries here never races
 * another write or prune.
 */
import { readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const KEY = /^[0-9a-f]{64}$/;
const ARTIFACTS_DIR = "artifacts";

function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The blobs one entry's manifest names; an unreadable entry names none, so a prune collects its bytes. */
async function entryBlobs(dir: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as { files?: { sha256?: unknown }[] };
    return Array.isArray(parsed.files) ? parsed.files.map((file) => String(file?.sha256)) : [];
  } catch {
    return [];
  }
}

/** Removes every stored blob no retained entry names, plus any staged blob an interrupted write left behind. */
async function pruneBlobs(cacheRoot: string, live: ReadonlySet<string>): Promise<void> {
  let names: string[];
  try {
    names = await readdir(join(cacheRoot, ARTIFACTS_DIR));
  } catch {
    return;
  }
  for (const name of names) {
    if (live.has(name)) continue;
    await rm(join(cacheRoot, ARTIFACTS_DIR, name), { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Removes entries beyond the newest `retention`, keeping `keep`, then removes every blob no retained entry names. A
 * failure never throws: a cache that cannot be pruned is still correct, it only costs disk.
 */
export async function pruneCacheRetention(cacheRoot: string, keep: string, retention: number): Promise<void> {
  try {
    const entries: { name: string; path: string; mtime: number }[] = [];
    for (const entry of await readdir(cacheRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !KEY.test(entry.name)) continue;
      const path = join(cacheRoot, entry.name);
      const info = await stat(path).catch(() => undefined);
      entries.push({ name: entry.name, path, mtime: info?.mtimeMs ?? 0 });
    }
    entries.sort((a, b) => b.mtime - a.mtime || byCodePoint(b.name, a.name));

    const newest = entries.slice(0, retention);
    const retained = new Set(newest.map((entry) => entry.name));
    retained.add(keep);
    if (retained.size > retention) {
      const oldest = newest.at(-1);
      if (oldest !== undefined) retained.delete(oldest.name);
    }

    const live = new Set<string>();
    for (const entry of entries) {
      if (retained.has(entry.name)) {
        for (const blob of await entryBlobs(entry.path)) live.add(blob);
      } else {
        await rm(entry.path, { recursive: true, force: true }).catch(() => undefined);
      }
    }
    await pruneBlobs(cacheRoot, live);
  } catch {
    // A cache that cannot be pruned is still correct; it costs only disk.
  }
}
