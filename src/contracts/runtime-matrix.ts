/**
 * The Node and OS Compatibility contract: what one run of `mizzen verify <dir> --runtime <file>` observed about a built
 * folder, as a versioned `RuntimeMatrix` that two runtimes or operating systems can compare.
 *
 * A build is only reproducible if the same input gives the same bytes everywhere it runs, yet a checkout, a filesystem,
 * and a runtime each spell a path their own way: macOS may hand back a decomposed Unicode name where Linux keeps the
 * composed one, and a long path may be refused on one system and written on another. The matrix records exactly what
 * this run saw — the whole-build hash and every written file's path, its length in code points, and the normalization
 * form the filesystem returned — so a difference between Node 24 and Node 26, or between Linux, macOS, and Windows,
 * names the file that differs instead of failing somewhere downstream.
 *
 * The runtime the run happened on is recorded, but {@link runtimeMatrixDifference} deliberately ignores it: two runs
 * are equal when their *evidence* is equal, whatever machine produced it.
 *
 * The reader lives in `../cli/runtime-matrix.ts`; these are the frozen types a consumer reads. A change to a field here
 * is a contract change and bumps `RUNTIME_MATRIX_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The operating system a run happened on, as Node names it; anything not in this set is `unknown`. */
export type RuntimeMatrixPlatform = "linux" | "darwin" | "win32" | "unknown";

/** The normalization form a filesystem returned for a path: composed, or a form that changed under NFC. */
export type RuntimeMatrixNormalization = "nfc" | "changed";

/** Where one run happened: the runtime and the machine, which two equal runs may differ in. */
export interface RuntimeMatrixRuntime {
  /** The running Node version, such as `24.22.3`, as `process.versions.node` reports it. */
  readonly node: string;
  /** The operating system, one of {@link RuntimeMatrixPlatform}; a platform outside the set is `unknown`. */
  readonly platform: RuntimeMatrixPlatform;
  /** The machine architecture, such as `arm64` or `x64`, as `process.arch` reports it. */
  readonly arch: string;
}

/** One written file as this run saw it. */
export interface RuntimeMatrixPath {
  /** The file's path relative to the output folder, using `/`, in Unicode NFC; never absolute. */
  readonly path: string;
  /** The number of Unicode code points in `path`, so a long path is a recorded fact instead of a hidden failure. */
  readonly length: number;
  /** `nfc` when the filesystem returned `path` already in NFC, `changed` when NFC had to rewrite it. */
  readonly normalization: RuntimeMatrixNormalization;
}

/** What one run of `mizzen verify --runtime` observed about a built folder. */
export interface RuntimeMatrix {
  /** The whole-build hash the folder hashes to, the same value `mizzen verify` checks. */
  readonly build: string;
  /** Every written file, sorted by path, so two runs over equal output serialize the same bytes. */
  readonly paths: readonly RuntimeMatrixPath[];
  /** The runtime and machine the run happened on. Two equal runs may differ here; it is not evidence. */
  readonly runtime: RuntimeMatrixRuntime;
}

/** One reason a serialized matrix is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface RuntimeMatrixProblem {
  /** JSON Pointer to the offending value, such as `/paths/2/length`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `runtime-matrix.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized matrix: the matrix only when every value passed. */
export interface RuntimeMatrixParseResult {
  readonly matrix?: RuntimeMatrix;
  readonly problems: readonly RuntimeMatrixProblem[];
}

/** One difference between two matrices' evidence, at the file or value it concerns. */
export interface RuntimeMatrixDifference {
  /** The relative path the difference concerns, or `""` for a difference in the whole-build hash. */
  readonly path: string;
  /** Stable identifier, such as `runtime-matrix.build` or `runtime-matrix.path`. */
  readonly code: string;
  /** What the baseline recorded and what this run recorded, in one sentence. */
  readonly message: string;
  /** Where in the built folder the difference is, when it names one file. */
  readonly pos?: SourcePos;
}
