/**
 * The Content-Addressed Artifact Storage runtime (#2139, #2140): it turns the files one build wrote into the versioned
 * `ContentManifest` that `BuildResult.contents` returns and `mizzen build --diagnose` writes to `.mizzen/contents.json`,
 * and it reads a serialized manifest back.
 *
 * A build's files are content: two files with the same bytes are one blob in the store, and a file whose bytes did not
 * change is stored once however many builds wrote it. The manifest is the public record of that. Its `files` list names,
 * for every file the build wrote, the path, the SHA-256 of its bytes, and its size, sorted by path, so two builds of the
 * same input produce the same `files`. Its `store` counts what one run did with the store — how many distinct blobs it
 * needs, wrote, reused, linked, and copied — so a cold and a warm build of the same input agree on `files` and differ on
 * `store`. Every path is relative, the manifest never reads the clock, and the serialized bytes end in one LF, so the
 * same input gives byte-identical output.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ContentManifest,
  ContentManifestFile,
  ContentManifestParseResult,
  ContentManifestProblem,
  ContentManifestStore,
} from "../contracts/content-manifest.ts";
import type { SourcePos } from "../contracts/source.ts";
import { CONTENT_MANIFEST_VERSION } from "../contracts/version.ts";

/** Where `mizzen build --diagnose` writes the manifest, relative to the site root. */
export const CONTENT_MANIFEST_PATH = ".mizzen/contents.json";

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True for a path the manifest may name: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
export function isContentPath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** SHA-256 of the bytes, as 64 lowercase hex characters. */
export function sha256Of(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** How many files {@link contentManifestOf} reads and hashes at once. */
const HASH_CONCURRENCY = 16;

/** Runs `run` over `items`, at most `limit` at a time, so hashing many files stays inside the file-descriptor limit. */
async function inBatches<T>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      await run(items[index]!, index);
    }
  });
  await Promise.all(workers);
}

/** What {@link contentManifestOf} needs: the files a build wrote, where they are, and what the store did. */
export interface ContentManifestInput {
  /** Absolute folder the paths are relative to: the finished build's staging folder. */
  readonly root: string;
  /** Every file the build wrote, relative to `root`. */
  readonly files: readonly string[];
  /** What the write to the store did, from {@link writeCache}; absent when the cache is off. */
  readonly store?: ContentManifestStore | undefined;
}

/**
 * The content manifest of a finished build: each file's bytes hashed once, sorted by path, with the store facts of the
 * run. A path outside the output folder is not content and is left out; a file that cannot be read is left out too,
 * because a manifest names only bytes that are actually there. The store counts are the caller's, or zeros when the
 * cache is off and no blob was stored or reused.
 */
export async function contentManifestOf(input: ContentManifestInput): Promise<ContentManifest> {
  const paths = [...new Set(input.files)].filter(isContentPath).sort(byCodePoint);
  const found: (ContentManifestFile | undefined)[] = new Array(paths.length);
  await inBatches(paths, HASH_CONCURRENCY, async (path, index) => {
    let bytes: Uint8Array;
    try {
      bytes = await readFile(join(input.root, path));
    } catch {
      return;
    }
    found[index] = { path, sha256: sha256Of(bytes), bytes: bytes.length };
  });
  const files = found.filter((file): file is ContentManifestFile => file !== undefined);
  const blobs = new Set(files.map((file) => file.sha256)).size;
  const store = input.store ?? { blobs, stored: 0, reused: 0, linked: 0, copied: 0 };
  return { version: CONTENT_MANIFEST_VERSION, files, store: { ...store, blobs } };
}

/** One file as JSON, its fields in a fixed order so the serialized bytes are stable. */
function fileJson(file: ContentManifestFile): Record<string, unknown> {
  return { path: file.path, sha256: file.sha256, bytes: file.bytes };
}

/** The store counts as JSON, in a fixed order. */
function storeJson(store: ContentManifestStore): Record<string, unknown> {
  return { blobs: store.blobs, stored: store.stored, reused: store.reused, linked: store.linked, copied: store.copied };
}

/**
 * The manifest as JSON with a trailing newline. Files are sorted by path here as well, so two manifests built from the
 * same files serialize the same bytes whatever order the caller named them in.
 */
export function serializeContentManifest(manifest: ContentManifest): string {
  const files = [...manifest.files].sort((a, b) => byCodePoint(a.path, b.path));
  return `${JSON.stringify({ version: CONTENT_MANIFEST_VERSION, files: files.map(fileJson), store: storeJson(manifest.store) }, null, 2)}\n`;
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const MANIFEST_KEYS = ["version", "files", "store"] as const;
const FILE_KEYS = ["path", "sha256", "bytes"] as const;
const STORE_KEYS = ["blobs", "stored", "reused", "linked", "copied"] as const;
const SHA256 = /^[0-9a-f]{64}$/;

/** The line and column of every JSON Pointer in a JSON document, so a finding points at its own value. */
export interface ContentPositions {
  /** The position of a value at a JSON Pointer, or `undefined` when the document has no node there. */
  positionOf(pointer: string): SourcePos | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: ContentManifestProblem["code"], message: string, pos?: SourcePos): ContentManifestProblem {
  return { path, code, message, ...(pos === undefined ? {} : { pos }) };
}

/** True for a whole number of at least 0. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Every problem a file entry at `/files/<i>` raises. */
function fileProblems(value: unknown, path: string, positions: ContentPositions | undefined): ContentManifestProblem[] {
  const at = (pointer: string): SourcePos | undefined => positions?.positionOf(pointer);
  if (!isRecord(value)) {
    return [problem(path, "content.type", "Write every file as { path, sha256, bytes }.", at(path))];
  }
  const problems: ContentManifestProblem[] = [];
  if (Object.keys(value).some((key) => !(FILE_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "content.unknown-key", "A file names only path, sha256, and bytes.", at(path)));
  }
  if (typeof value["path"] !== "string" || !isContentPath(value["path"])) {
    problems.push(
      problem(
        `${path}/path`,
        "content.path",
        "Write path relative to the output folder, with forward slashes and no `.` or `..` segment.",
        at(`${path}/path`),
      ),
    );
  }
  if (typeof value["sha256"] !== "string" || !SHA256.test(value["sha256"])) {
    problems.push(problem(`${path}/sha256`, "content.hash", "Write sha256 as 64 lowercase hex characters.", at(`${path}/sha256`)));
  }
  if (!isCount(value["bytes"])) {
    problems.push(problem(`${path}/bytes`, "content.bytes", "Write bytes as a whole number of at least 0.", at(`${path}/bytes`)));
  }
  return problems;
}

/** Every problem a store block raises. */
function storeProblems(value: unknown, path: string, positions: ContentPositions | undefined): ContentManifestProblem[] {
  const at = (pointer: string): SourcePos | undefined => positions?.positionOf(pointer);
  if (!isRecord(value)) {
    return [problem(path, "content.store", "Write store as { blobs, stored, reused, linked, copied }.", at(path))];
  }
  const problems: ContentManifestProblem[] = [];
  if (Object.keys(value).some((key) => !(STORE_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "content.store", "A store names only blobs, stored, reused, linked, and copied.", at(path)));
  }
  for (const key of STORE_KEYS) {
    if (!isCount(value[key])) {
      problems.push(problem(`${path}/${key}`, "content.store", `Write ${key} as a whole number of at least 0.`, at(`${path}/${key}`)));
    }
  }
  return problems;
}

/** Every problem, in path then code then message order, so a reversed document gives the same list. */
function orderedProblems(problems: readonly ContentManifestProblem[]): ContentManifestProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/**
 * Reads a serialized manifest and rejects anything this version does not name: a wrong version, an unknown top-level,
 * file, or store key, a wrong JSON type, a path that is not relative, a hash that is not a SHA-256, a byte count or a
 * store count that is not a whole number of at least 0, and a path that appears twice. Every problem is reported before
 * deciding, and a shape problem stops the manifest, because a manifest over a guessed shape is not the one a consumer
 * reads. `positions` is optional: when the caller parsed the document with its own line counter, each finding points at
 * its own value; without it, the reader still reports the JSON Pointer.
 */
export function parseContentManifest(
  value: unknown,
  positions?: ContentPositions,
): ContentManifestParseResult {
  const at = (pointer: string): SourcePos | undefined => positions?.positionOf(pointer);
  if (!isRecord(value)) return { problems: [problem("", "content.type", "Supply the manifest as a JSON object.", at(""))] };

  const problems: ContentManifestProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(MANIFEST_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "content.unknown-key", `Remove /${key}; version 1 does not name that field.`, at(`/${key}`)));
    }
  }
  if (value["version"] !== CONTENT_MANIFEST_VERSION) {
    problems.push(
      problem(
        "/version",
        "content.version",
        `Set version to ${CONTENT_MANIFEST_VERSION}; this release reads no other version.`,
        at("/version"),
      ),
    );
  }

  const files = value["files"];
  if (!Array.isArray(files)) {
    problems.push(problem("/files", "content.type", "Write files as a list.", at("/files")));
  } else {
    files.forEach((file, index) => problems.push(...fileProblems(file, `/files/${index}`, positions)));
    if (problems.length === 0) {
      const paths = files.map((file) => (file as ContentManifestFile).path);
      if (new Set(paths).size !== paths.length) {
        problems.push(problem("/files", "content.duplicate-path", "Name every file once; a path appears twice.", at("/files")));
      }
    }
  }

  problems.push(...storeProblems(value["store"], "/store", positions));

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { manifest: value as unknown as ContentManifest, problems: [] };
}
