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
import type { InvalidationPlan } from "../contracts/invalidation.ts";

/** The manifest a build writes, relative to the output folder; its `build.files` names each file's SHA-256. */
const MANIFEST = ".mizzen/manifest.json";

/** True for a path a build may place: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
function isInside(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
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
    if (typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) && isInside(path)) hashes.set(path, hash);
  }
  return { root: out, hashes };
}

/** What placing every file did: how many were written, linked from the previous output, and dropped from it. */
export interface WriteCounts {
  readonly written: number;
  readonly reused: number;
  readonly deleted: number;
}

/** Places one file in the staging folder, linking it from the previous output when its bytes are already there. */
export interface SelectiveWriter {
  /** Places `contents` at `path`; a file the previous output holds with the same bytes is linked through it. */
  put(path: string, contents: string | Uint8Array): Promise<void>;
  /** The counts so far, with `deleted` the recorded files this build did not place. */
  counts(): WriteCounts;
}

/**
 * A writer over one staging folder. Given the previous output, it hard-links a file whose bytes are unchanged and writes
 * the rest; without one, every file is written, which is what a cold build does. Links are only ever taken from
 * `.mizzen/`-free paths, and a link that fails is followed by a write, so a filesystem that refuses links writes the file
 * rather than losing it.
 */
export function selectiveWriter(staging: string, previous: PreviousOutput | undefined): SelectiveWriter {
  let written = 0;
  let reused = 0;
  const placed = new Set<string>();

  return {
    async put(path, contents) {
      if (!isInside(path)) throw new TypeError(`writes: "${path}" is not a path inside the output folder.`);
      const abs = join(staging, path);
      await mkdir(dirname(abs), { recursive: true });
      placed.add(path);
      const previousHash = path.startsWith(".mizzen/") ? undefined : previous?.hashes.get(path);
      if (previous !== undefined && previousHash !== undefined && previousHash === sha256Of(contents)) {
        const source = join(previous.root, path);
        // A regular file only: a symbolic link left in the previous output is never followed or hard-linked.
        const info = await lstat(source).catch(() => undefined);
        if (info !== undefined && info.isFile()) {
          await unlink(abs).catch(() => undefined);
          if (await link(source, abs).then(() => true, () => false)) {
            reused += 1;
            return;
          }
        }
      }
      await writeFile(abs, contents);
      written += 1;
    },
    counts() {
      let deleted = 0;
      for (const path of previous?.hashes.keys() ?? []) if (!placed.has(path)) deleted += 1;
      return { written, reused, deleted };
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
