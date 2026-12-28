/**
 * The Pagefind index cache: the files a Pagefind run wrote for one exact set of records, stored under the build's
 * cache folder by a digest of those records. A later build whose records hash the same returns those files instead of
 * running Pagefind again. The cache is best effort: an unreadable or partial entry is a miss and never a failure.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { OutputFile } from "../contracts/output.ts";

/** The folder under the build cache that holds Pagefind entries. */
export const PAGEFIND_CACHE_DIR = "search";

/** A digest names one entry and has 64 lower-case hexadecimal characters. */
const KEY = /^[0-9a-f]{64}$/;

/** The largest number of cache files read or written at once. */
const IO_CONCURRENCY = 16;

/** True for a path a cache entry may hold: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
function isInside(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** Runs `run` over `items` with at most `limit` calls in flight, keeping the result order. */
async function concurrent<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Every regular file under `dir`, as `/`-separated paths relative to it, in code-point order. */
async function filesUnder(dir: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await filesUnder(dir, relative)));
    else if (entry.isFile()) found.push(relative);
  }
  return found;
}

/** The cached Pagefind files for `digest`, or `undefined` when the entry is absent or unreadable. */
export async function readPagefindCache(
  cacheDir: string,
  digest: string,
): Promise<readonly OutputFile[] | undefined> {
  if (!KEY.test(digest)) return undefined;
  const root = join(cacheDir, PAGEFIND_CACHE_DIR, digest);
  try {
    const paths = (await filesUnder(root)).sort(byCodePoint);
    for (const path of paths) if (!isInside(path)) return undefined;
    if (paths.length === 0) return undefined;
    const files = await concurrent(paths, IO_CONCURRENCY, async (path): Promise<OutputFile> => ({
      path,
      contents: await readFile(join(root, path)),
    }));
    return files;
  } catch {
    return undefined;
  }
}

/** Stores `files` as the Pagefind entry for `digest`; an existing entry is reused and a failed write is a miss. */
export async function writePagefindCache(
  cacheDir: string,
  digest: string,
  files: readonly OutputFile[],
): Promise<void> {
  if (!KEY.test(digest) || files.length === 0) return;
  for (const file of files) if (!isInside(file.path)) return;
  const parent = join(cacheDir, PAGEFIND_CACHE_DIR);
  const target = join(parent, digest);
  const staging = join(parent, `.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`);
  try {
    await mkdir(staging, { recursive: true });
    const directories = new Set<string>();
    for (const file of files) {
      const directory = dirname(file.path);
      if (directory !== ".") directories.add(directory);
    }
    await Promise.all([...directories].map((directory) => mkdir(join(staging, directory), { recursive: true })));
    await concurrent(files, IO_CONCURRENCY, (file) => writeFile(join(staging, file.path), file.contents));
    await rename(staging, target);
  } catch {
    // Another build wrote the same entry, or the entry could not be written: the next build runs Pagefind instead.
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}
