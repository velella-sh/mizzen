/**
 * Undoes one recovery pass from its rollback receipt (#2243). Every move is reversed only when the quarantine still
 * holds the bytes and the original path is free; a path a later build or edit made healthy is preserved, never
 * overwritten. This is the half of recovery that keeps "moved aside" from becoming "lost".
 */
import { mkdir, readFile, rename, rmdir, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { RecoveryMove, RecoveryReceipt, RecoveryRollbackResult } from "../contracts/recovery.ts";
import { parseRecoveryReceipt } from "./report.ts";

/** A receipt that cannot be read or is not the shape this version reads; the CLI reports it as a usage error. */
export class RecoveryReceiptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryReceiptError";
  }
}

/** True when `path` exists. */
async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined;
}

/** Removes empty folders from `dir` up to `stop`, never removing `stop` itself. */
async function pruneEmpty(stop: string, dir: string): Promise<void> {
  let current = dir;
  while (current !== stop && current.startsWith(`${stop}${sep}`)) {
    try {
      await rmdir(current);
    } catch {
      return;
    }
    current = dirname(current);
  }
}

/** Reads a receipt from disk, naming every problem it finds. */
export async function readRecoveryReceipt(file: string): Promise<RecoveryReceipt> {
  let text: string;
  try {
    text = await readFile(resolve(file), "utf8");
  } catch {
    throw new RecoveryReceiptError(`"${file}" cannot be read.`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RecoveryReceiptError(`"${file}" is not valid JSON.`);
  }
  const parsed = parseRecoveryReceipt(value);
  if (parsed.receipt === undefined) {
    throw new RecoveryReceiptError(`"${file}" is not a recovery receipt: ${parsed.problems.map((problem) => problem.message).join(" ")}`);
  }
  return parsed.receipt;
}

/** Puts every moved path back when the original is free, preserving anything that has since become healthy. */
export async function rollbackRecovery(options: {
  readonly root: string;
  readonly receipt: string | RecoveryReceipt;
}): Promise<RecoveryRollbackResult> {
  const root = resolve(options.root);
  const receipt = typeof options.receipt === "string" ? await readRecoveryReceipt(options.receipt) : options.receipt;
  const restored: string[] = [];
  const preserved: string[] = [];
  for (const move of [...receipt.moves].reverse() as RecoveryMove[]) {
    // A restore put a complete output back where a build had left none. Reversing it would remove healthy bytes, so it
    // stays: rollback returns the quarantined state, not the broken state recovery already repaired.
    if (move.kind === "restore") {
      preserved.push(move.from);
      continue;
    }
    const from = join(root, move.to);
    const to = join(root, move.from);
    if (!(await exists(from)) || (await exists(to))) {
      preserved.push(move.from);
      continue;
    }
    try {
      await mkdir(dirname(to), { recursive: true });
      await rename(from, to);
      await pruneEmpty(join(root, ".mizzen", "recovery"), dirname(from));
      restored.push(move.from);
    } catch {
      preserved.push(move.from);
    }
  }
  return { id: receipt.id, restored: restored.sort(), preserved: preserved.sort() };
}
