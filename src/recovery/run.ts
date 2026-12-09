/**
 * Runs one Recovery Without State Loss pass (#2242): it finds the state a dead process leaves behind — an abandoned
 * cache lock, a staging or backup folder, a corrupt cache entry, a half-finished build output, or an interrupted
 * migration journal — and moves it into `.mizzen/recovery/` instead of deleting it. Healthy state is never touched:
 * a lock whose owner is alive, a fresh staging folder, an output that exists, and a non-empty generated folder all stay.
 *
 * The pass writes `.mizzen/recovery.json` always and `.mizzen/recovery-receipt.json` when it moved anything. Every
 * action names a stable code and a site-relative path, and the report is sorted and time-free, so two equivalent runs
 * write the same bytes. `mizzen reproduce` runs this before it preflights a report, and `mizzen reproduce --rollback`
 * reads the receipt.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { RecoveryAction, RecoveryHazard, RecoveryMove, RecoveryReceipt, RecoveryReport } from "../contracts/recovery.ts";
import type { SourcePos } from "../contracts/source.ts";
import { IMPORT_JOURNAL_PATH } from "../import/generate.ts";
import { CACHE_DIR, cacheEntryState, cacheLockInternals } from "../pipeline/cache.ts";
import { isRecoveryPath, orderRecoveryActions, outcomeOf, recoveryReceiptId, recoveryReceiptText, recoveryReportText } from "./report.ts";

/** Where recovery keeps the bytes it moved, relative to the site root. */
export const RECOVERY_DIR = ".mizzen/recovery";

/** The report `mizzen reproduce` writes after every pass. */
export const RECOVERY_REPORT_PATH = ".mizzen/recovery.json";

/** The rollback receipt a pass writes when it moved something. */
export const RECOVERY_RECEIPT_PATH = ".mizzen/recovery-receipt.json";

/** A staging, backup, or temporary folder this old belongs to a process that died; a younger one may be live. */
const LEFTOVER_MS = 120_000;

/** A cache key, and so the name of an entry folder. */
const CACHE_KEY = /^[0-9a-f]{64}$/;

/** How a cache operation names the folders it stages and swaps through. */
const CACHE_TEMP = /^\.(?:tmp|old)-/;

/** What a pass needs. */
export interface RecoveryOptions {
  /** Absolute site root. */
  readonly root: string;
  /** Absolute output folder the reproduction will use. */
  readonly out: string;
  /** Absolute cache folder. Default: `<root>/.mizzen/cache`. */
  readonly cacheDir?: string;
  /** Age at which a staging or temporary folder is abandoned. Default: two minutes. */
  readonly staleMs?: number;
}

/** What a pass found and where its report and receipt went. */
export interface RecoveryRun {
  readonly report: RecoveryReport;
  readonly receipt?: RecoveryReceipt;
}

/** SHA-256 of the bytes, as 64 lowercase hexadecimal characters. */
function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** A path relative to `root` with `/` separators, or `undefined` when it leaves the root. */
function sitePath(root: string, path: string): string | undefined {
  const rel = relative(root, path).split(sep).join("/");
  return rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? undefined : rel;
}

/** A 1-based position at the start of a site-relative path. */
function posOf(path: string): SourcePos {
  return { file: path, line: 1, column: 1, endLine: 1, endColumn: 1 };
}

/** The quarantine folder for one hazard and path; its name is a stable digest, so a report copies no absolute path. */
export function quarantinePath(hazard: RecoveryHazard, path: string): string {
  return `${RECOVERY_DIR}/${hashOf(`${hazard}\0${path}`).slice(0, 16)}/${path}`;
}

/** True when `path` exists. */
async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined;
}

/** A target inside the quarantine that is not occupied, so a second pass never overwrites the first one's bytes. */
async function freeTarget(root: string, base: string): Promise<string> {
  if (!(await exists(join(root, base)))) return base;
  for (let index = 1; ; index++) {
    const candidate = `${base}.${index}`;
    if (!(await exists(join(root, candidate)))) return candidate;
  }
}

/** One move, recorded so the receipt can put the bytes back. A move that cannot happen is `false`, never an exception. */
async function moveTo(
  root: string,
  from: string,
  toBase: string,
  kind: RecoveryMove["kind"],
  moves: RecoveryMove[],
): Promise<string | undefined> {
  if (!isRecoveryPath(from) || !isRecoveryPath(toBase)) return undefined;
  const source = join(root, from);
  if (!(await exists(source))) return undefined;
  const to = await freeTarget(root, toBase);
  try {
    await mkdir(dirname(join(root, to)), { recursive: true });
    await rename(source, join(root, to));
  } catch {
    return undefined;
  }
  moves.push({ from, to, kind });
  return to;
}

/** Adds one action; the id is the hazard and path, so an equivalent run names it the same. */
function action(
  actions: RecoveryAction[],
  hazard: RecoveryHazard,
  path: string,
  status: RecoveryAction["status"],
  code: string,
  quarantine?: string,
): void {
  actions.push({
    id: `${hazard}:${path}`,
    hazard,
    status,
    path,
    ...(quarantine === undefined ? {} : { quarantine }),
    code,
    ...(status === "recovered" ? {} : { pos: posOf(path) }),
  });
}

/** Every abandoned cache lock, guard, staging folder, and corrupt entry, moved aside or preserved. */
async function cacheHazards(
  root: string,
  cacheRoot: string,
  staleMs: number,
  actions: RecoveryAction[],
  moves: RecoveryMove[],
): Promise<void> {
  const cacheRel = sitePath(root, cacheRoot);
  if (cacheRel === undefined || !(await exists(cacheRoot))) return;
  const lock = join(cacheRoot, ".lock");
  const lockRel = `${cacheRel}/.lock`;
  const movedLock = await cacheLockInternals.quarantineAbandonedLock(lock, join(root, quarantinePath("cache-lock", lockRel)));
  if (movedLock) {
    action(actions, "cache-lock", lockRel, "recovered", "recovery.cache-lock-abandoned", quarantinePath("cache-lock", lockRel));
    moves.push({ from: lockRel, to: quarantinePath("cache-lock", lockRel), kind: "quarantine" });
  } else if (await exists(lock)) {
    action(actions, "cache-lock", lockRel, "preserved", "recovery.cache-lock-live");
  }

  const guardRel = `${lockRel}.recover`;
  if (await cacheLockInternals.quarantineAbandonedGuard(lock, join(root, quarantinePath("cache-lock", guardRel)))) {
    action(actions, "cache-lock", guardRel, "recovered", "recovery.cache-lock-guard-abandoned", quarantinePath("cache-lock", guardRel));
    moves.push({ from: guardRel, to: quarantinePath("cache-lock", guardRel), kind: "quarantine" });
  }

  for (const entry of await readdir(cacheRoot, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    if (CACHE_TEMP.test(entry.name)) {
      const path = `${cacheRel}/${entry.name}`;
      const info = await stat(join(cacheRoot, entry.name)).catch(() => undefined);
      if (info === undefined || Date.now() - info.mtimeMs < staleMs) continue;
      const to = await moveTo(root, path, quarantinePath("cache-staging", path), "quarantine", moves);
      if (to !== undefined) action(actions, "cache-staging", path, "recovered", "recovery.cache-staging-abandoned", to);
      continue;
    }
    if (!CACHE_KEY.test(entry.name)) continue;
    const state = await cacheEntryState(cacheRoot, entry.name);
    if (state !== "corrupt" && state !== "incompatible") continue;
    const path = `${cacheRel}/${entry.name}`;
    const to = await moveTo(root, path, quarantinePath("cache-entry", path), "quarantine", moves);
    if (to === undefined) {
      action(actions, "cache-entry", path, "failed", "recovery.cache-entry-unmovable");
      continue;
    }
    action(
      actions,
      "cache-entry",
      path,
      "recovered",
      state === "corrupt" ? "recovery.cache-entry-corrupt" : "recovery.cache-entry-incompatible",
      to,
    );
  }

  const artifacts = join(cacheRoot, "artifacts");
  for (const entry of await readdir(artifacts, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !CACHE_TEMP.test(entry.name)) continue;
    const info = await stat(join(artifacts, entry.name)).catch(() => undefined);
    if (info === undefined || Date.now() - info.mtimeMs < staleMs) continue;
    const path = `${cacheRel}/artifacts/${entry.name}`;
    const to = await moveTo(root, path, quarantinePath("cache-staging", path), "quarantine", moves);
    if (to !== undefined) action(actions, "cache-staging", path, "recovered", "recovery.cache-staging-abandoned", to);
  }
}

/** A build staging folder left beside the output, and a replaced output when the swap died between its two renames. */
async function buildHazards(
  root: string,
  out: string,
  staleMs: number,
  actions: RecoveryAction[],
  moves: RecoveryMove[],
): Promise<void> {
  const parent = dirname(out);
  const prefix = `.${basename(out)}-build-`;
  const names = (await readdir(parent).catch(() => [])).filter((name) => name.startsWith(prefix)).sort();
  if (names.length === 0) return;
  const replaced = names.filter((name) => name.endsWith("-replaced"));
  const outExists = await exists(out);
  const shownOut = sitePath(root, out);
  let restored: string | undefined;

  if (!outExists && replaced.length === 1) {
    const path = sitePath(root, join(parent, replaced[0]!));
    if (path !== undefined && shownOut !== undefined) {
      const to = await moveTo(root, path, shownOut, "restore", moves);
      if (to !== undefined) {
        restored = replaced[0];
        action(actions, "build-replaced", path, "recovered", "recovery.build-restored", to);
      }
    }
  }
  if (!outExists && replaced.length > 1) {
    const path = sitePath(root, join(parent, replaced[0]!));
    if (path !== undefined) action(actions, "build-replaced", path, "failed", "recovery.build-ambiguous");
    return;
  }

  for (const name of names) {
    if (name === restored) continue;
    const absolute = join(parent, name);
    const path = sitePath(root, absolute);
    if (path === undefined) continue;
    const info = await stat(absolute).catch(() => undefined);
    if (info === undefined || Date.now() - info.mtimeMs < staleMs) {
      action(actions, name.endsWith("-replaced") ? "build-replaced" : "build-staging", path, "preserved", "recovery.build-in-progress");
      continue;
    }
    const hazard: RecoveryHazard = name.endsWith("-replaced") ? "build-replaced" : "build-staging";
    const code = hazard === "build-replaced" ? "recovery.build-leftover" : "recovery.build-interrupted";
    const to = await moveTo(root, path, quarantinePath(hazard, path), "quarantine", moves);
    if (to === undefined) action(actions, hazard, path, "failed", "recovery.build-unmovable");
    else action(actions, hazard, path, "recovered", code, to);
  }
}

/** True when a recorded migration owner is still running; an unknown owner is treated as gone. */
function ownerAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code !== "ESRCH";
  }
}

/** Every directory from `dir` up to (but never including) `root`, removed only when empty. */
async function pruneEmpty(root: string, dir: string): Promise<void> {
  let current = dir;
  while (current !== root && current.startsWith(`${root}${sep}`)) {
    try {
      await rmdir(current);
    } catch {
      return;
    }
    current = dirname(current);
  }
}

/** An interrupted `mizzen import --out`: the journal names every target, so recovery moves exactly those aside. */
async function migrationHazards(
  root: string,
  actions: RecoveryAction[],
  moves: RecoveryMove[],
): Promise<void> {
  const journal = join(root, IMPORT_JOURNAL_PATH);
  const text = await readFile(journal, "utf8").catch(() => undefined);
  if (text === undefined) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    action(actions, "migration-journal", IMPORT_JOURNAL_PATH, "failed", "recovery.migration-invalid");
    return;
  }
  const value = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  const files = value?.["files"];
  if (value?.["version"] !== 1 || !Array.isArray(files) || !files.every((file) => typeof file === "string" && isRecoveryPath(file))) {
    action(actions, "migration-journal", IMPORT_JOURNAL_PATH, "failed", "recovery.migration-invalid");
    return;
  }
  if (ownerAlive(value?.["pid"])) {
    action(actions, "migration-journal", IMPORT_JOURNAL_PATH, "preserved", "recovery.migration-active");
    return;
  }

  const quarantine = quarantinePath("migration-journal", IMPORT_JOURNAL_PATH);
  let moved = 0;
  for (const file of files as string[]) {
    const to = await moveTo(root, file, `${quarantine}/${file}`, "quarantine", moves);
    if (to !== undefined) {
      moved += 1;
      await pruneEmpty(root, dirname(join(root, file)));
    }
  }
  const journalTo = await moveTo(root, IMPORT_JOURNAL_PATH, `${quarantine}/${IMPORT_JOURNAL_PATH}`, "quarantine", moves);
  if (journalTo === undefined) {
    action(actions, "migration-journal", IMPORT_JOURNAL_PATH, "failed", "recovery.migration-unmovable");
    return;
  }
  action(actions, "migration-journal", IMPORT_JOURNAL_PATH, "recovered", "recovery.migration-interrupted", quarantine);
  if (moved === 0) await pruneEmpty(root, join(root, ".mizzen"));
}

/** Writes the report and, when it moved something, the receipt. The report's `receipt` names the receipt's path. */
async function writeRecovery(root: string, report: RecoveryReport, receipt: RecoveryReceipt | undefined): Promise<void> {
  await mkdir(join(root, ".mizzen"), { recursive: true });
  if (receipt !== undefined) await writeFile(join(root, RECOVERY_RECEIPT_PATH), recoveryReceiptText(receipt));
  await writeFile(join(root, RECOVERY_REPORT_PATH), recoveryReportText(report));
}

/** Runs one pass over `options.root` against the output folder the reproduction will use. */
export async function runRecovery(options: RecoveryOptions): Promise<RecoveryRun> {
  const root = resolve(options.root);
  const out = resolve(options.out);
  const cacheRoot = resolve(options.cacheDir ?? join(root, CACHE_DIR));
  const staleMs = options.staleMs ?? LEFTOVER_MS;
  const actions: RecoveryAction[] = [];
  const moves: RecoveryMove[] = [];

  await cacheHazards(root, cacheRoot, staleMs, actions, moves);
  await buildHazards(root, out, staleMs, actions, moves);
  await migrationHazards(root, actions, moves);

  const ordered = orderRecoveryActions(actions);
  const receipt =
    moves.length === 0
      ? undefined
      : {
          version: 1 as const,
          id: recoveryReceiptId(ordered.map((entry) => entry.id), moves),
          actions: ordered.map((entry) => entry.id).sort(),
          moves,
        };
  const report: RecoveryReport = {
    version: 1,
    outcome: outcomeOf(ordered),
    actions: ordered,
    ...(receipt === undefined ? {} : { receipt: RECOVERY_RECEIPT_PATH }),
  };
  await writeRecovery(root, report, receipt);
  return { report, ...(receipt === undefined ? {} : { receipt }) };
}
