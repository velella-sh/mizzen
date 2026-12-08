/**
 * The public Cache Correctness contract (#2122, #2142, #2143, #2144): what one cache-proof run found, as a versioned
 * `CacheProofReport` that `mizzen reproduce --cache-proof` writes to `.mizzen/cache-proof.json`.
 *
 * A whole-build cache is worth having only if it can never change the bytes a build writes. This report is the public
 * record of that promise: it restores one finished output through the same `restoreCache` a build uses, under the
 * hazards a real cache meets — an absent entry, a corrupt manifest, a corrupt file, a foreign format, a symbolic link,
 * an operation that died mid-write, concurrent readers, and fuzzed bytes — and names what each attempt produced. Every
 * attempt either restores exactly the reference bytes or is a clean miss; a report whose scenarios include `failed` is
 * a cache that would have handed a build wrong output, never a slower one.
 *
 * The runtime lives in `../pipeline/cache-proof.ts`; these are the frozen types a consumer reads. A change to a field
 * here is a contract change and bumps `CACHE_PROOF_VERSION` in `version.ts`.
 */
import type { SourcePos } from "./source.ts";

/** The nine hazards a cache proof exercises, in the order a report lists them. */
export type CacheProofScenarioId =
  | "clean-hit"
  | "missing-entry"
  | "corrupt-manifest"
  | "corrupt-file"
  | "incompatible-format"
  | "symlink-entry"
  | "interrupted-write"
  | "concurrent-readers"
  | "fuzz-tamper";

/** What one hazard produced: the reference bytes, a clean miss, output that must never have been published, or a hazard the platform cannot exercise. */
export type CacheProofStatus = "restored" | "missed" | "skipped" | "failed";

/** Why a hazard produced no usable entry, by the same three reasons `restoreCache` reports. */
export type CacheProofReason = "missing" | "corrupt" | "incompatible";

/** One hazard and its outcome: a stable id, what happened, and the facts a reader checks it with. */
export interface CacheProofScenario {
  /** The hazard this scenario exercised. */
  readonly id: CacheProofScenarioId;
  /** `restored` when the reference bytes came back, `missed` when the entry was refused, `skipped` when the platform cannot exercise it, `failed` otherwise. */
  readonly status: CacheProofStatus;
  /** Why the entry was refused; present only when `status` is `missed`. */
  readonly reason?: CacheProofReason;
  /** Why the hazard could not be exercised; present only when `status` is `skipped`. */
  readonly note?: string;
  /** SHA-256 of the bytes this scenario restored; present only when `status` is `restored`. */
  readonly digest?: string;
  /** How many files this scenario restored; present only when `status` is `restored`. */
  readonly files?: number;
  /** Where the cache file that produced a `failed` outcome sits, so a failure points at the entry it names. */
  readonly pos?: SourcePos;
}

/** The report: the reference output's digest and one entry per hazard, in canonical order. */
export interface CacheProofReport {
  /** SHA-256 of the reference output: `path\0sha256` of every file, sorted by path, hashed once more. */
  readonly digest: string;
  /** Every hazard, one per {@link CacheProofScenarioId}, in canonical order. */
  readonly scenarios: readonly CacheProofScenario[];
}

/** One reason a serialized report is not the shape this version reads, positioned by JSON Pointer to the offending value. */
export interface CacheProofProblem {
  /** JSON Pointer to the offending value, such as `/scenarios/2/status`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `cache-proof.unknown-key`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading a serialized report: the report only when every value passed. */
export interface CacheProofParseResult {
  readonly report?: CacheProofReport;
  readonly problems: readonly CacheProofProblem[];
}
