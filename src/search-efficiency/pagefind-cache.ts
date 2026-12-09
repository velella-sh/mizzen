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

/** True for a path a cache entry may hold: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
function isInside(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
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
    const files: OutputFile[] = [];
    for (const path of (await filesUnder(root)).sort(byCodePoint)) {
      if (!isInside(path)) return undefined;
      files.push({ path, contents: await readFile(join(root, path)) });
    }
    return files.length === 0 ? undefined : files;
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
  const parent = join(cacheDir, PAGEFIND_CACHE_DIR);
  const target = join(parent, digest);
  const staging = join(parent, `.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`);
  try {
    await mkdir(staging, { recursive: true });
    for (const file of files) {
      if (!isInside(file.path)) {
        await rm(staging, { recursive: true, force: true });
        return;
      }
      const abs = join(staging, file.path);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, file.contents);
    }
    await rename(staging, target);
  } catch {
    // Another build wrote the same entry, or the entry could not be written: the next build runs Pagefind instead.
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}
