/**
 * The Cache Correctness runtime: it takes one reference output, records it through the same `writeCache` a build uses,
 * and restores it through the same `restoreCache`, under every hazard a real cache meets. It writes the versioned
 * `CacheProofReport` that `mizzen reproduce --cache-proof` records to `.mizzen/cache-proof.json`.
 *
 * The promise a whole-build cache makes is narrow and absolute: it may cost a build its speed, never its bytes. So every
 * attempt here either restores the reference bytes exactly or refuses the entry as a miss; an attempt that publishes
 * anything else is `failed`, and a report holding a `failed` scenario is a cache that would have handed a build wrong
 * output. The hazards are an absent entry, a corrupt manifest, a corrupt file, a foreign format, a symbolic link, an
 * operation that died mid-write, concurrent readers, and fuzzed bytes. Nothing here reads a clock, a network, or an
 * unordered map, so two runs over the same reference output serialize byte-identical reports.
 */
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
  CacheProofParseResult,
  CacheProofProblem,
  CacheProofReport,
  CacheProofScenario,
  CacheProofScenarioId,
  Diagnostic,
  SourcePos,
} from "../contracts/index.ts";
import { ARTIFACTS_DIR, CACHE_FORMAT, restoreCache, writeCache, type CacheMissReason } from "./cache.ts";

/** Where `mizzen reproduce --cache-proof` writes the report, relative to the site root. */
export const CACHE_PROOF_PATH = ".mizzen/cache-proof.json";

/** Every hazard, in the order a report lists it. */
export const CACHE_PROOF_ORDER: readonly CacheProofScenarioId[] = [
  "clean-hit",
  "missing-entry",
  "corrupt-manifest",
  "corrupt-file",
  "incompatible-format",
  "symlink-entry",
  "interrupted-write",
  "concurrent-readers",
  "fuzz-tamper",
];

/** A key shaped like a real build's key: the primitives read no other kind. */
const PROOF_KEY = "0".repeat(64);

/** One reference file identity: its path and the SHA-256 of its bytes. */
export interface CacheProofFile {
  readonly path: string;
  readonly sha256: string;
}

/** What {@link runCacheProof} takes: the reference bytes, and how many attempts each hazard may make. */
export interface CacheProofOptions {
  /** Absolute folder holding the reference output; the proof never writes it. */
  readonly source: string;
  /** The reference files, relative to `source`, with their digests. */
  readonly files: readonly CacheProofFile[];
  /** The diagnostics the reference build reported, recorded and restored with the entry. */
  readonly diagnostics?: readonly Diagnostic[];
  /** How many mutations the fuzz hazard may try. Default 32. */
  readonly fuzzAttempts?: number;
  /** How many concurrent readers the concurrency hazard starts. Default 3. */
  readonly readers?: number;
}

/** SHA-256 of a value's bytes. */
function hashOf(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The digest of a whole output: `path\0sha256` per file, sorted by path, hashed once more. */
export function outputDigest(files: readonly CacheProofFile[]): string {
  const lines = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((file) => `${file.path}\0${file.sha256}`);
  return hashOf(lines.join("\n"));
}

/** Every file under `source` as a relative path and digest, sorted by path. Reads them in batches, so a large site
 *  stays inside the file descriptor limit. */
export async function referenceFiles(source: string, files: readonly string[]): Promise<CacheProofFile[]> {
  const sorted = [...files].sort();
  const found: CacheProofFile[] = new Array(sorted.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(32, sorted.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= sorted.length) return;
      const path = sorted[index]!;
      found[index] = { path: path.split("\\").join("/"), sha256: hashOf(await readFile(join(source, path))) };
    }
  });
  await Promise.all(workers);
  return found;
}

/** Where a failure points: one cache file, relative to the cache root and never absolute. */
function cachePos(file: string): SourcePos {
  return { file: file.split("\\").join("/"), line: 1, column: 1, endLine: 1, endColumn: 1 };
}

/** The digest of a restore's staged output, computed the same way as the reference. */
async function stagingDigest(staging: string, files: readonly string[]): Promise<string> {
  return outputDigest(await referenceFiles(staging, files));
}

/** What one restore produced, folded into the scenario the report carries. */
async function outcomeOf(
  id: CacheProofScenarioId,
  run: () => Promise<{ readonly staging: string; readonly files: readonly string[] } | undefined>,
  reference: string,
  onMiss: { reason?: CacheMissReason },
): Promise<CacheProofScenario> {
  // A build absorbs a restore that threw with `.catch(() => undefined)`, so a throw is a clean miss here too: a cache
  // that cannot be read may cost the build its speed, never its bytes. A throw names no reason, so it defaults to
  // `corrupt`: an entry the reader could not finish checking is unusable bytes, not a missing one.
  let hit: { readonly staging: string; readonly files: readonly string[] } | undefined;
  try {
    hit = await run();
  } catch {
    hit = undefined;
    onMiss.reason ??= "corrupt";
  }
  if (hit === undefined) {
    return {
      id,
      status: "missed",
      ...(onMiss.reason === undefined ? {} : { reason: onMiss.reason }),
    };
  }
  try {
    const digest = await stagingDigest(hit.staging, hit.files);
    if (digest !== reference) {
      return { id, status: "failed", pos: cachePos("out") };
    }
    return { id, status: "restored", digest, files: hit.files.length };
  } finally {
    await rm(hit.staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * A private copy of the reference output. `writeCache` may hard-link an entry to its source, so a hazard that tampers
 * with an entry file would also change the caller's bytes; every scenario seeds from its own copy instead.
 */
async function privateSource(parent: string, options: CacheProofOptions): Promise<string> {
  const source = join(parent, `reference-${randomUUID().slice(0, 8)}`);
  for (const file of options.files) {
    const path = join(source, file.path);
    await mkdir(dirname(path), { recursive: true });
    await copyFile(join(options.source, file.path), path);
  }
  return source;
}

/** A content-addressed entry seeded in its own cache root: the entry's manifest and one blob path per file. */
interface Seeded {
  readonly cacheRoot: string;
  /** The entry's `manifest.json`; the entry folder holds nothing else. */
  readonly manifest: string;
  /** The store's blob holding each file's bytes, keyed by the file's relative path. */
  readonly blobs: Map<string, string>;
}

/** A fresh cache root, and the reference written into it, for one hazard. Never shares a file with the caller. */
async function seededEntry(parent: string, options: CacheProofOptions): Promise<Seeded> {
  const source = await privateSource(parent, options);
  const cacheRoot = join(parent, `cache-${randomUUID().slice(0, 8)}`);
  const files = options.files.map((file) => file.path);
  const write = await writeCache(cacheRoot, PROOF_KEY, source, files, [...(options.diagnostics ?? [])]);
  const blobs = new Map<string, string>();
  for (const entry of write?.contents ?? []) blobs.set(entry.path, join(cacheRoot, ARTIFACTS_DIR, entry.sha256));
  return { cacheRoot, manifest: join(cacheRoot, PROOF_KEY, "manifest.json"), blobs };
}

/**
 * The report for one reference output. Every hazard runs against its own cache root, so no scenario can mask another,
 * and each is seeded from a private copy of the reference output, so a tampered entry never changes the caller's bytes.
 */
export async function runCacheProof(options: CacheProofOptions): Promise<CacheProofReport> {
  const reference = outputDigest(options.files);
  const files = options.files.map((file) => file.path).sort();
  const fuzzAttempts = options.fuzzAttempts ?? 32;
  const readers = options.readers ?? 3;
  const parent = await mkdtemp(join(tmpdir(), "mizzen-cache-proof-"));
  const scratch = (name: string): string => join(parent, name);
  try {
    const scenarios: CacheProofScenario[] = [];

    // 1. clean-hit: the entry a build just wrote restores to exactly the reference bytes.
    {
      const { cacheRoot } = await seededEntry(parent, options);
      const miss: { reason?: CacheMissReason } = {};
      scenarios.push(
        await outcomeOf(
          "clean-hit",
          () => restoreCache(cacheRoot, PROOF_KEY, scratch("out-clean"), { onMiss: (reason) => (miss.reason = reason) }),
          reference,
          miss,
        ),
      );
    }

    // 2. missing-entry: a cache with no entry is a miss, never an empty restore.
    {
      const miss: { reason?: CacheMissReason } = {};
      scenarios.push(
        await outcomeOf(
          "missing-entry",
          () => restoreCache(scratch("cache-absent"), PROOF_KEY, scratch("out-absent"), { onMiss: (reason) => (miss.reason = reason) }),
          reference,
          miss,
        ),
      );
    }

    // 3. corrupt-manifest: a manifest that is not JSON is a miss, never diagnostics read from junk.
    {
      const { cacheRoot, manifest } = await seededEntry(parent, options);
      await writeFile(manifest, "{ this is not json\n");
      const miss: { reason?: CacheMissReason } = {};
      scenarios.push(
        await outcomeOf(
          "corrupt-manifest",
          () => restoreCache(cacheRoot, PROOF_KEY, scratch("out-manifest"), { onMiss: (reason) => (miss.reason = reason) }),
          reference,
          miss,
        ),
      );
    }

    // 4. corrupt-file: one tampered blob refuses the whole entry, never restores a blend. The store is content-addressed,
    //    so the tampered bytes are a blob under `artifacts/`, not a file inside the entry.
    {
      const first = files[0];
      if (first !== undefined) {
        const { cacheRoot, blobs } = await seededEntry(parent, options);
        const victim = blobs.get(first);
        if (victim !== undefined) await writeFile(victim, `${await readFile(victim, "utf8")}tampered\n`);
        const miss: { reason?: CacheMissReason } = {};
        scenarios.push(
          await outcomeOf(
            "corrupt-file",
            () => restoreCache(cacheRoot, PROOF_KEY, scratch("out-file"), { onMiss: (reason) => (miss.reason = reason) }),
            reference,
            miss,
          ),
        );
      }
    }

    // 5. incompatible-format: an entry an older or newer engine wrote is refused, not guessed at.
    {
      const { cacheRoot, manifest } = await seededEntry(parent, options);
      const parsed = JSON.parse(await readFile(manifest, "utf8")) as Record<string, unknown>;
      await writeFile(manifest, `${JSON.stringify({ ...parsed, version: CACHE_FORMAT + 1 }, null, 2)}\n`);
      const miss: { reason?: CacheMissReason } = {};
      scenarios.push(
        await outcomeOf(
          "incompatible-format",
          () => restoreCache(cacheRoot, PROOF_KEY, scratch("out-format"), { onMiss: (reason) => (miss.reason = reason) }),
          reference,
          miss,
        ),
      );
    }

    // 6. symlink-entry: a link to the reference blob is read and hashed, so it restores the bytes exactly; a link to
    //    other bytes is corruption. Both must hold, so a link can never alias an unrelated blob into a hit. A platform
    //    that refuses to create a link (a Windows host without the privilege) skips the hazard and says so.
    {
      const first = files[0];
      const seeded = first === undefined ? undefined : await seededEntry(parent, options);
      const victim = first === undefined ? undefined : seeded!.blobs.get(first);
      if (seeded !== undefined && victim !== undefined) {
        const referenceCopy = join(parent, "reference-bytes");
        await writeFile(referenceCopy, await readFile(victim));
        await rm(victim);
        let linkedOk = true;
        try {
          await symlink(referenceCopy, victim);
        } catch {
          linkedOk = false;
        }
        if (!linkedOk) {
          scenarios.push({ id: "symlink-entry", status: "skipped", note: "this platform refuses to create a symbolic link" });
        } else {
          const hitMiss: { reason?: CacheMissReason } = {};
          const honest = await outcomeOf(
            "symlink-entry",
            () => restoreCache(seeded.cacheRoot, PROOF_KEY, scratch("out-symlink"), { onMiss: (reason) => (hitMiss.reason = reason) }),
            reference,
            hitMiss,
          );
          if (honest.status !== "restored") {
            scenarios.push(honest);
          } else {
            // The same blob link now points at other bytes: the entry must be refused, not restored.
            const tampered = join(parent, "tampered-bytes");
            await writeFile(tampered, "different bytes\n");
            await rm(victim);
            await symlink(tampered, victim);
            const miss: { reason?: CacheMissReason } = {};
            const refused = await outcomeOf(
              "symlink-entry",
              () => restoreCache(seeded.cacheRoot, PROOF_KEY, scratch("out-symlink-bad"), { onMiss: (reason) => (miss.reason = reason) }),
              reference,
              miss,
            );
            // The scenario passes when the good link restored and the bad link missed; anything else is a failure.
            scenarios.push(refused.status === "missed" ? honest : { id: "symlink-entry", status: "failed", pos: cachePos("out") });
          }
        }
      }
    }

    // 7. interrupted-write: staging and backup folders, and a lock whose owner died, are recovered from, so the good
    //    entry still restores rather than waiting out the lock.
    {
      const { cacheRoot } = await seededEntry(parent, options);
      await mkdir(join(cacheRoot, ".tmp-dead"), { recursive: true });
      await mkdir(join(cacheRoot, ".old-dead"), { recursive: true });
      const corpse = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
      const deadPid = corpse.pid;
      if (deadPid !== undefined) {
        await new Promise<void>((done) => corpse.once("close", () => done()));
        const lock = join(cacheRoot, ".lock");
        await mkdir(lock, { recursive: true });
        await writeFile(join(lock, "owner"), `${deadPid}\nabandoned\n`);
      }
      const miss: { reason?: CacheMissReason } = {};
      scenarios.push(
        await outcomeOf(
          "interrupted-write",
          () => restoreCache(cacheRoot, PROOF_KEY, scratch("out-interrupted"), { onMiss: (reason) => (miss.reason = reason) }),
          reference,
          miss,
        ),
      );
    }

    // 8. concurrent-readers: while one writer replaces the entry, every reader sees one whole entry or a miss, never a
    //    blend of two.
    {
      const { cacheRoot } = await seededEntry(parent, options);
      let writing = true;
      const readings: CacheProofScenario[] = [];
      const reader = async (): Promise<void> => {
        while (writing) {
          const miss: { reason?: CacheMissReason } = {};
          readings.push(
            await outcomeOf(
              "concurrent-readers",
              () => restoreCache(cacheRoot, PROOF_KEY, scratch(`out-reader-${randomUUID().slice(0, 6)}`), { onMiss: (reason) => (miss.reason = reason) }),
              reference,
              miss,
            ),
          );
        }
      };
      const running = Array.from({ length: readers }, () => reader());
      // A fixed number of replacements that overlap the readers; the readers run until the last write finishes, so at
      // least one read is observed. A report of zero reads would prove nothing and is refused as a failure.
      for (let round = 0; round < 6; round++) {
        await writeCache(cacheRoot, PROOF_KEY, await privateSource(parent, options), files, [...(options.diagnostics ?? [])]);
      }
      writing = false;
      await Promise.all(running);
      const failed = readings.find((reading) => reading.status === "failed");
      if (failed !== undefined) scenarios.push(failed);
      else if (readings.length === 0) scenarios.push({ id: "concurrent-readers", status: "failed", pos: cachePos("out") });
      else scenarios.push({ id: "concurrent-readers", status: "restored", digest: reference, files: files.length });
    }

    // 9. fuzz-tamper: every byte mutated anywhere in the entry is a miss; none is ever wrong output.
    scenarios.push(await fuzzScenario(parent, options, reference, fuzzAttempts));

    return { digest: reference, scenarios: ordered(scenarios) };
  } finally {
    await rm(parent, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** A deterministic generator: the same seed mutates the same byte on every machine, so the report is reproducible. */
function seeds(count: number): number[] {
  let state = 0x2545f491;
  const found: number[] = [];
  for (let index = 0; index < count; index++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    found.push(Math.abs(state) % 2 ** 31);
  }
  return found;
}

/**
 * One mutated entry: a byte flipped in the manifest or in one stored blob. Every mutation must be refused as a miss —
 * a tampered entry is never wrong output — and at least one must actually be refused, so the scenario proves tampering
 * was detected instead of passing vacuously. The entry is restored to its original bytes afterwards.
 */
async function fuzzScenario(
  parent: string,
  options: CacheProofOptions,
  reference: string,
  attempts: number,
): Promise<CacheProofScenario> {
  const files = options.files.map((file) => file.path).sort();
  const seeded = await seededEntry(parent, options);
  const targets = [seeded.manifest, ...seeded.blobs.values()];
  const original = new Map<string, Buffer>();
  for (const target of targets) original.set(target, await readFile(target));

  let refused = 0;
  let failure: CacheProofScenario | undefined;
  for (const [index, seed] of seeds(attempts).entries()) {
    for (const [target, bytes] of original) await writeFile(target, bytes);
    const target = targets[seed % targets.length]!;
    const bytes = Buffer.from(original.get(target)!);
    const offset = seed % Math.max(1, bytes.length);
    // Flip a byte's high nibble, which always changes it: a mutation is never a no-op.
    if (bytes.length > 0) bytes[offset] = (bytes[offset]! ^ 0x10) & 0xff;
    await writeFile(target, bytes);

    const miss: { reason?: CacheMissReason } = {};
    const outcome = await outcomeOf(
      "fuzz-tamper",
      () => restoreCache(seeded.cacheRoot, PROOF_KEY, join(parent, `out-fuzz-${index}`), { onMiss: (reason) => (miss.reason = reason) }),
      reference,
      miss,
    );
    await rm(join(parent, `out-fuzz-${index}`), { recursive: true, force: true }).catch(() => undefined);
    if (outcome.status === "failed") {
      failure = outcome;
      break;
    }
    if (outcome.status === "missed") refused += 1;
  }
  // Leave the entry exactly as it was written, so the loop's mutations never leak into a later scenario.
  for (const [target, bytes] of original) await writeFile(target, bytes);
  if (failure !== undefined) return failure;
  if (refused === 0) return { id: "fuzz-tamper", status: "failed", pos: cachePos("out") };
  return { id: "fuzz-tamper", status: "restored", digest: reference, files: files.length };
}

/** Every scenario, one per hazard, in canonical order. */
function ordered(scenarios: readonly CacheProofScenario[]): CacheProofScenario[] {
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]));
  return CACHE_PROOF_ORDER.map((id) => byId.get(id)).filter((scenario): scenario is CacheProofScenario => scenario !== undefined);
}

/** One scenario as JSON, optional fields left out so the serialized bytes are stable. */
function scenarioJson(scenario: CacheProofScenario): Record<string, unknown> {
  return {
    id: scenario.id,
    status: scenario.status,
    ...(scenario.reason === undefined ? {} : { reason: scenario.reason }),
    ...(scenario.note === undefined ? {} : { note: scenario.note }),
    ...(scenario.digest === undefined ? {} : { digest: scenario.digest }),
    ...(scenario.files === undefined ? {} : { files: scenario.files }),
    ...(scenario.pos === undefined
      ? {}
      : { pos: { file: scenario.pos.file, line: scenario.pos.line, column: scenario.pos.column, endLine: scenario.pos.endLine, endColumn: scenario.pos.endColumn } }),
  };
}

/**
 * The report as JSON with a trailing newline. Scenarios are written in canonical order, so two runs over equivalent
 * reference output are byte-identical whatever order the caller used.
 */
export function serializeCacheProofReport(report: CacheProofReport): string {
  const byId = new Map(report.scenarios.map((scenario) => [scenario.id, scenario]));
  const scenarios = CACHE_PROOF_ORDER.map((id) => byId.get(id)).filter((scenario): scenario is CacheProofScenario => scenario !== undefined);
  return `${JSON.stringify({ version: 1, digest: report.digest, scenarios: scenarios.map(scenarioJson) }, null, 2)}\n`;
}

/** The report as the text the CLI prints: the counts, then every scenario that did not restore. */
export function formatCacheProof(report: CacheProofReport): string {
  const counts = { restored: 0, missed: 0, skipped: 0, failed: 0 };
  for (const scenario of report.scenarios) counts[scenario.status] += 1;
  const lines = [
    `cache proof: ${report.scenarios.length} hazards, ${counts.restored} restored, ${counts.missed} missed, ${counts.skipped} skipped, ${counts.failed} failed`,
    `reference digest: ${report.digest}`,
  ];
  for (const scenario of report.scenarios.filter((candidate) => candidate.status !== "restored")) {
    const detail = scenario.reason ?? scenario.note;
    lines.push(`  ${scenario.status}: ${scenario.id}${detail === undefined ? "" : ` (${detail})`}`);
  }
  return `${lines.join("\n")}\n`;
}

/** True when every hazard either restored the reference bytes or was refused as a miss. */
export function cacheProofPasses(report: CacheProofReport): boolean {
  return report.scenarios.every((scenario) => scenario.status !== "failed");
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const REPORT_KEYS = ["version", "digest", "scenarios"] as const;
const SCENARIO_KEYS = ["id", "status", "reason", "note", "digest", "files", "pos"] as const;
const STATUSES: ReadonlySet<CacheProofScenario["status"]> = new Set(["restored", "missed", "skipped", "failed"]);
const REASONS: ReadonlySet<string> = new Set(["missing", "corrupt", "incompatible"]);
const HAZARDS: ReadonlySet<CacheProofScenarioId> = new Set(CACHE_PROOF_ORDER);
const SHA256 = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): CacheProofProblem {
  return { path, code, message };
}

/** True for a source position a scenario may carry: five fields, with the end not before the start. */
function isPos(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"] as const;
  if (Object.keys(value).some((key) => !(keys as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "") return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** Validates one scenario at `/scenarios/<i>`. */
function scenarioProblems(value: unknown, path: string): CacheProofProblem[] {
  if (!isRecord(value)) return [problem(path, "cache-proof.scenario", "Write every scenario as { id, status }, plus reason, note, digest, files, and pos when it has them.")];
  const problems: CacheProofProblem[] = [];
  if (Object.keys(value).some((key) => !(SCENARIO_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "cache-proof.scenario", "A scenario names only id, status, reason, note, digest, files, and pos."));
  }
  if (typeof value["id"] !== "string" || !HAZARDS.has(value["id"] as CacheProofScenarioId)) {
    problems.push(problem(`${path}/id`, "cache-proof.scenario", `Write id as one of ${CACHE_PROOF_ORDER.join(", ")}.`));
  }
  if (typeof value["status"] !== "string" || !STATUSES.has(value["status"] as CacheProofScenario["status"])) {
    problems.push(problem(`${path}/status`, "cache-proof.scenario", "Write status as restored, missed, skipped, or failed."));
  }
  if (value["note"] !== undefined && (typeof value["note"] !== "string" || value["note"] === "")) {
    problems.push(problem(`${path}/note`, "cache-proof.scenario", "Write note as a non-empty sentence, or leave it out."));
  }
  if (value["reason"] !== undefined && (typeof value["reason"] !== "string" || !REASONS.has(value["reason"]))) {
    problems.push(problem(`${path}/reason`, "cache-proof.scenario", "Write reason as missing, corrupt, or incompatible, or leave it out."));
  }
  if (value["digest"] !== undefined && (typeof value["digest"] !== "string" || !SHA256.test(value["digest"]))) {
    problems.push(problem(`${path}/digest`, "cache-proof.scenario", "Write digest as 64 lowercase hex characters, or leave it out."));
  }
  if (value["files"] !== undefined && (typeof value["files"] !== "number" || !Number.isInteger(value["files"]) || (value["files"] as number) < 0)) {
    problems.push(problem(`${path}/files`, "cache-proof.scenario", "Write files as a whole number of at least 0, or leave it out."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "cache-proof.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  // A restored scenario names the digest it restored; a missed one names why; a skipped one names why it could not run.
  if (value["status"] === "restored" && value["digest"] === undefined) {
    problems.push(problem(`${path}/digest`, "cache-proof.scenario", "A restored scenario names the digest it restored."));
  }
  if (value["status"] === "missed" && value["reason"] === undefined) {
    problems.push(problem(`${path}/reason`, "cache-proof.scenario", "A missed scenario names why the entry was refused."));
  }
  if (value["status"] === "skipped" && value["note"] === undefined) {
    problems.push(problem(`${path}/note`, "cache-proof.scenario", "A skipped scenario says why the platform cannot exercise the hazard."));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly CacheProofProblem[]): CacheProofProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level key, a wrong version,
 * a malformed digest, an unknown hazard, status, or reason, and a scenario that does not name what its status requires.
 */
export function parseCacheProofReport(value: unknown): CacheProofParseResult {
  if (!isRecord(value)) return { problems: [problem("", "cache-proof.type", "Supply the report as a JSON object.")] };

  const problems: CacheProofProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "cache-proof.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== 1) {
    problems.push(problem("/version", "cache-proof.version", "Set version to 1; this release reads no other version."));
  }
  if (typeof value["digest"] !== "string" || !SHA256.test(value["digest"])) {
    problems.push(problem("/digest", "cache-proof.digest", "Write digest as the 64 lowercase hex characters of the reference output."));
  }

  const scenarios = value["scenarios"];
  if (!Array.isArray(scenarios)) {
    problems.push(problem("/scenarios", "cache-proof.type", "Write scenarios as a list."));
  } else {
    scenarios.forEach((scenario, index) => problems.push(...scenarioProblems(scenario, `/scenarios/${index}`)));
    if (problems.length === 0) {
      const seen = new Set(scenarios.map((scenario) => (scenario as CacheProofScenario).id));
      if (seen.size !== scenarios.length) problems.push(problem("/scenarios", "cache-proof.duplicate-scenario", "Name each hazard once; an id appears twice."));
      for (const id of CACHE_PROOF_ORDER) {
        if (!seen.has(id)) problems.push(problem("/scenarios", "cache-proof.missing-scenario", `List the ${id} hazard; the report names every hazard.`));
      }
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { report: value as unknown as CacheProofReport, problems: [] };
}
