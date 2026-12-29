/**
 * Selective writes for a warm build (`0213-large-site-incremental`, #2220): a file whose bytes the previous output already
 * holds is hard-linked into the new output instead of being written again, so a one-record edit at a large site writes one
 * page and links the rest. The result is byte for byte what a cold build writes, and the linked file keeps its inode, so a
 * reader that was serving it is never interrupted by the swap.
 *
 * The previous output names each file's SHA-256 in `.mizzen/manifest.json`, so a comparison reads the manifest once and
 * hashes only the bytes this build already has in memory: nothing under the old output is read again. A file the previous
 * build did not record, a file that is missing from the old output, or a link the filesystem refuses (a different device)
 * is written normally, so the optimization can only cost a link attempt, never correctness. A file under `.mizzen/` is
 * always written: the manifest and a preview's reports describe the build and are replaced in place after the write.
 */
import { createHash } from "node:crypto";
import { link, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ContentManifestFile } from "../contracts/content-manifest.ts";
import type { InvalidationPlan } from "../contracts/invalidation.ts";

/** The manifest a build writes, relative to the output folder; its `build.files` names each file's SHA-256. */
const MANIFEST = ".mizzen/manifest.json";

/** True for a path a build may place: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
export function isOutputPath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** SHA-256 of the bytes, as 64 lowercase hex characters: the form the manifest records. */
export function sha256Of(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The previous output a build may reuse files from: its folder and each file's recorded SHA-256. */
export interface PreviousOutput {
  /** Absolute path of the previous build's output folder. */
  readonly root: string;
  /** Each recorded file's SHA-256, keyed by its path relative to the folder. */
  readonly hashes: ReadonlyMap<string, string>;
}

/**
 * The previous output at `out`, or `undefined` when there is none or it has no readable manifest. A manifest from an
 * older build format that does not carry `build.files` has no hashes to reuse, which is a cold write, never a wrong one.
 */
export async function previousOutput(out: string): Promise<PreviousOutput | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(join(out, MANIFEST), "utf8"));
  } catch {
    return undefined;
  }
  const build = (parsed as { build?: { files?: unknown } }).build;
  const files = build?.files;
  if (typeof files !== "object" || files === null || Array.isArray(files)) return undefined;
  const hashes = new Map<string, string>();
  for (const [path, hash] of Object.entries(files as Record<string, unknown>)) {
    if (typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) && isOutputPath(path)) hashes.set(path, hash);
  }
  return { root: out, hashes };
}

/** What placing every file did: how many were written, linked from the previous output, and dropped from it. */
export interface WriteCounts {
  readonly written: number;
  readonly reused: number;
  readonly deleted: number;
}

/** Places a list of output files through the writer, at most 16 writes at a time. */
export async function placeFiles(
  writer: SelectiveWriter,
  files: readonly { readonly path: string; readonly contents: string | Uint8Array }[],
): Promise<void> {
  await runLimited(files, 16, async (file) => {
    await writer.put(file.path, file.contents);
  });
}

/** Places one file in the staging folder, linking it from the previous output when its bytes are already there. */
export interface SelectiveWriter {
  /** Places `contents` at `path`; a file the previous output holds with the same bytes is linked through it. */
  put(path: string, contents: string | Uint8Array): Promise<void>;
  /** The counts so far, with `deleted` the recorded files this build did not place. */
  counts(): WriteCounts;
  /** Every placed file's path, SHA-256, and byte size, sorted by path, hashed while its bytes were in memory. */
  entries(): readonly ContentManifestFile[];
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Runs `run` for every item, at most `limit` at a time, so large staging writes stay inside the file-descriptor limit. */
export async function runLimited<T>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  let failure: unknown;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      if (failed) return;
      const index = next++;
      if (index >= items.length) return;
      try {
        await run(items[index]!, index);
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
        return;
      }
    }
  });
  await Promise.all(workers);
  if (failed) throw failure;
}

/**
 * A writer over one staging folder. Given the previous output, it hard-links a file whose bytes are unchanged and writes
 * the rest; without one, every file is written, which is what a cold build does. Links are only ever taken from
 * `.mizzen/`-free paths, and a link that fails is followed by a write, so a filesystem that refuses links writes the file
 * rather than losing it. Each file's hash and size are recorded while its bytes are in memory, so later manifest and
 * cache work never has to reread the staging folder.
 */
export function selectiveWriter(staging: string, previous: PreviousOutput | undefined): SelectiveWriter {
  const statuses = new Map<string, "written" | "reused">();
  const records = new Map<string, ContentManifestFile>();

  return {
    async put(path, contents) {
      if (!isOutputPath(path)) throw new TypeError(`writes: "${path}" is not a path inside the output folder.`);
      const abs = join(staging, path);
      await mkdir(dirname(abs), { recursive: true });
      const sha256 = sha256Of(contents);
      const bytes = typeof contents === "string" ? Buffer.byteLength(contents) : contents.byteLength;
      records.set(path, { path, sha256, bytes });
      const previousHash = path.startsWith(".mizzen/") ? undefined : previous?.hashes.get(path);
      if (previous !== undefined && previousHash !== undefined && previousHash === sha256) {
        const source = join(previous.root, path);
        // A regular file only: a symbolic link left in the previous output is never followed or hard-linked.
        const info = await lstat(source).catch(() => undefined);
        if (info !== undefined && info.isFile()) {
          await unlink(abs).catch(() => undefined);
          if (await link(source, abs).then(() => true, () => false)) {
            statuses.set(path, "reused");
            return;
          }
        }
      }
      await writeFile(abs, contents);
      statuses.set(path, "written");
    },
    counts() {
      let written = 0;
      let reused = 0;
      for (const state of statuses.values()) {
        if (state === "written") written += 1;
        else reused += 1;
      }
      let deleted = 0;
      for (const path of previous?.hashes.keys() ?? []) if (!statuses.has(path)) deleted += 1;
      return { written, reused, deleted };
    },
    entries() {
      return [...records.values()].sort((a, b) => byCodePoint(a.path, b.path));
    },
  };
}

/**
 * The plan with the write counts a caller reads (#2220). Selective writes are additive to the version-1 plan: the counts
 * say what the build wrote, linked from the previous output, and dropped, so a large site's selective writes are
 * observable through `.mizzen/invalidation-plan.json` and `mizzen build --report`.
 */
export function withWriteCounts(plan: InvalidationPlan, counts: WriteCounts): InvalidationPlan {
  return { ...plan, writes: counts };
}

/**
 * The plan with the dependency-resolution counts a caller reads (#2220): pages replayed from a persisted slice, pages
 * analyzed live, and the resolved graph's edge count. Additive to the version-1 plan, and only present when the graph ran
 * with slices, so a cold build's plan is unchanged.
 */
export function withDependencyCounts(
  plan: InvalidationPlan,
  slices: { readonly parsed: number; readonly persisted: number },
  edges: number,
): InvalidationPlan {
  return { ...plan, dependencies: { parsed: slices.parsed, persisted: slices.persisted, edges } };
}
