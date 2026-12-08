/**
 * The Content-Addressed Artifact Storage contract: the content manifest one build produces, returned as
 * `BuildResult.contents` and written to `.mizzen/contents.json` by `mizzen build --diagnose`.
 *
 * A build writes files, and the engine keeps their bytes in a content-addressed store under `.mizzen/cache/artifacts/`
 * keyed by SHA-256, so an unchanged file is stored once and reused by every later build that writes the same bytes. The
 * content manifest is the public record of that: for every file the build wrote it names the path, the SHA-256 of its
 * bytes, and its size, and it names the store facts of the run that produced it. `files` is content only, so two builds
 * of the same input serialize the same `files`; `store` counts what one run did, so a cold and a warm build of the same
 * input agree on `files` and differ on `store`.
 *
 * The runtime lives in `../pipeline/contents.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `CONTENT_MANIFEST_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** One file the build wrote, as the content-addressed store names it. */
export interface ContentManifestFile {
  /** Path relative to the output folder, `/`-separated, with no `.` or `..` segment. */
  readonly path: string;
  /** SHA-256 of the file's bytes, 64 lowercase hex characters: the store's key for this content. */
  readonly sha256: string;
  /** The file's size in bytes. */
  readonly bytes: number;
}

/** What one run did with the content-addressed store, so reuse across builds is observable. */
export interface ContentManifestStore {
  /** Distinct blobs the manifest's files need: the store space this build occupies once, however many builds wrote it. */
  readonly blobs: number;
  /** Blobs this run wrote because the store did not hold them yet. */
  readonly stored: number;
  /** Blobs this run found already in the store, so their bytes were not written again. */
  readonly reused: number;
  /** Files this run restored by linking a stored blob, so their bytes were not copied. */
  readonly linked: number;
  /** Files this run restored by copying a stored blob, because the filesystem refused a link across devices. */
  readonly copied: number;
}

/** The content manifest: every file a build wrote, by content, and what the run did with the store. */
export interface ContentManifest {
  /** The manifest format. Only 1 exists; a reader refuses any other. */
  readonly version: 1;
  /** Every file the build wrote, sorted by path comparing code points; deterministic for an input. */
  readonly files: readonly ContentManifestFile[];
  /** The store facts of the run that produced this build. */
  readonly store: ContentManifestStore;
}

/** One reason a serialized content manifest is not the shape this version reads, positioned by JSON Pointer. */
export interface ContentManifestProblem {
  /** JSON Pointer to the offending value, such as `/files/2/sha256`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `content.unknown-key`. */
  readonly code: ContentManifestDiagnosticCode;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
  /** Where in the document the offending value is, when the reader has a line and a column for it. */
  readonly pos?: SourcePos;
}

/** The stable diagnostic ids reading a content manifest may report. A code names one meaning and is never reused. */
export const CONTENT_MANIFEST_DIAGNOSTIC_CODES = [
  "content.bytes",
  "content.duplicate-path",
  "content.hash",
  "content.invalid",
  "content.path",
  "content.store",
  "content.type",
  "content.unknown-key",
  "content.version",
] as const;

/** One stable content manifest diagnostic id. */
export type ContentManifestDiagnosticCode = (typeof CONTENT_MANIFEST_DIAGNOSTIC_CODES)[number];

/** The result of reading a serialized content manifest: the manifest only when every value passed. */
export interface ContentManifestParseResult {
  readonly manifest?: ContentManifest;
  readonly problems: readonly ContentManifestProblem[];
}
