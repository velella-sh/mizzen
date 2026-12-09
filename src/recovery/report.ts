/**
 * Reads, writes, and formats the Recovery Without State Loss report and rollback receipt (#2241).
 *
 * A reader never guesses: an unknown key, a bad version, a duplicate action, an unsafe path, or an outcome that does
 * not match its actions is a positioned `RecoveryProblem`, and a shape problem stops the document. The writer emits
 * two-space JSON with one trailing line feed, actions in canonical hazard order, so two equivalent runs write the same
 * bytes on every platform.
 */
import { createHash } from "node:crypto";
import type {
  RecoveryAction,
  RecoveryHazard,
  RecoveryMove,
  RecoveryOutcome,
  RecoveryProblem,
  RecoveryReceipt,
  RecoveryReceiptParseResult,
  RecoveryReport,
  RecoveryReportParseResult,
  RecoveryStatus,
} from "../contracts/recovery.ts";
import type { SourcePos } from "../contracts/source.ts";

/** Every hazard, in the order a report lists them. */
export const RECOVERY_HAZARDS: readonly RecoveryHazard[] = [
  "cache-lock",
  "cache-staging",
  "cache-entry",
  "build-staging",
  "build-replaced",
  "migration-journal",
];

/** Every status an action may carry. */
export const RECOVERY_STATUSES: readonly RecoveryStatus[] = ["recovered", "preserved", "failed"];

/** Every outcome a pass may carry. */
export const RECOVERY_OUTCOMES: readonly RecoveryOutcome[] = ["clean", "recovered", "failed"];

/** The report and receipt formats this release reads. */
const VERSION = 1;

/** A digest is 64 lowercase hexadecimal characters. */
const HASH = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A path a report may name: relative, `/`-separated, and with no empty, `.`, or `..` segment. */
export function isRecoveryPath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function problem(path: string, code: string, message: string): RecoveryProblem {
  return { path, code, message };
}

function validPos(value: unknown): value is SourcePos {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"];
  if (Object.keys(value).some((key) => !keys.includes(key))) return false;
  if (typeof value["file"] !== "string" || !isRecoveryPath(value["file"])) return false;
  for (const key of ["line", "column", "endLine", "endColumn"]) {
    const number = value[key];
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return false;
  }
  return (value["line"] as number) < (value["endLine"] as number) ||
    ((value["line"] as number) === (value["endLine"] as number) && (value["column"] as number) <= (value["endColumn"] as number));
}

/** The canonical order of actions: by hazard, then path. */
export function orderRecoveryActions(actions: readonly RecoveryAction[]): RecoveryAction[] {
  const rank = (hazard: RecoveryHazard): number => RECOVERY_HAZARDS.indexOf(hazard);
  return [...actions].sort((a, b) => rank(a.hazard) - rank(b.hazard) || byCodePoint(a.path, b.path) || byCodePoint(a.id, b.id));
}

/** The outcome a set of actions proves, so a report cannot call failed state clean. */
export function outcomeOf(actions: readonly RecoveryAction[]): RecoveryOutcome {
  if (actions.some((action) => action.status === "failed")) return "failed";
  if (actions.some((action) => action.status === "recovered")) return "recovered";
  return "clean";
}

/** Validates one action, appending every problem it finds. */
function actionProblems(value: unknown, index: number, seen: Set<string>): RecoveryProblem[] {
  const at = `/actions/${index}`;
  if (!isRecord(value)) return [problem(at, "recovery.action", "Write every action as an object with id, hazard, status, and path.")];
  const problems: RecoveryProblem[] = [];
  const keys = ["id", "hazard", "status", "path", "quarantine", "code", "pos"];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) problems.push(problem(`${at}/${key}`, "recovery.unknown-key", `Remove ${at}/${key}; version 1 does not name that field.`));
  }
  const id = value["id"];
  if (typeof id !== "string" || id.trim() === "") {
    problems.push(problem(`${at}/id`, "recovery.action", "Give every action a non-empty id."));
  } else if (seen.has(id)) {
    problems.push(problem(`${at}/id`, "recovery.duplicate-action", `Remove the second action with id "${id}".`));
  } else {
    seen.add(id);
  }
  const hazard = value["hazard"];
  if (typeof hazard !== "string" || !(RECOVERY_HAZARDS as readonly string[]).includes(hazard)) {
    problems.push(problem(`${at}/hazard`, "recovery.action", `Write one of: ${RECOVERY_HAZARDS.join(", ")}.`));
  }
  const status = value["status"];
  if (typeof status !== "string" || !(RECOVERY_STATUSES as readonly string[]).includes(status)) {
    problems.push(problem(`${at}/status`, "recovery.action", `Write one of: ${RECOVERY_STATUSES.join(", ")}.`));
  }
  const path = value["path"];
  if (typeof path !== "string" || !isRecoveryPath(path)) {
    problems.push(problem(`${at}/path`, "recovery.action", "Write the affected path relative to the site root, with forward slashes and no `..` segment."));
  }
  const quarantine = value["quarantine"];
  if (status === "recovered" && (typeof quarantine !== "string" || !isRecoveryPath(quarantine))) {
    problems.push(problem(`${at}/quarantine`, "recovery.action", "Name where the moved bytes live, relative to the site root."));
  } else if (status !== "recovered" && quarantine !== undefined) {
    problems.push(problem(`${at}/quarantine`, "recovery.action", "A preserved or failed action moves nothing, so it names no quarantine."));
  }
  if (value["code"] !== undefined && (typeof value["code"] !== "string" || value["code"].trim() === "")) {
    problems.push(problem(`${at}/code`, "recovery.action", "Write the diagnostic code as a non-empty string, or leave it out."));
  }
  if (value["pos"] !== undefined && !validPos(value["pos"])) {
    problems.push(problem(`${at}/pos`, "recovery.pos", "Write a position as a relative file and five whole numbers of at least 1 with the end not before the start."));
  }
  return problems;
}

/** Reads a serialized report, returning every problem it finds before deciding. */
export function parseRecoveryReport(value: unknown): RecoveryReportParseResult {
  if (!isRecord(value)) return { problems: [problem("", "recovery.type", "Write the recovery report as a JSON object.")] };
  const problems: RecoveryProblem[] = [];
  const keys = ["version", "outcome", "actions", "receipt"];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) problems.push(problem(`/${key}`, "recovery.unknown-key", `Remove /${key}; version 1 does not name that field.`));
  }
  if (value["version"] !== VERSION) problems.push(problem("/version", "recovery.version", "Set version to 1; this release reads no other version."));
  const outcome = value["outcome"];
  if (typeof outcome !== "string" || !(RECOVERY_OUTCOMES as readonly string[]).includes(outcome)) {
    problems.push(problem("/outcome", "recovery.outcome", `Write one of: ${RECOVERY_OUTCOMES.join(", ")}.`));
  }
  const actions = value["actions"];
  if (!Array.isArray(actions)) {
    problems.push(problem("/actions", "recovery.type", "Write `actions` as a list."));
    return { problems };
  }
  const seen = new Set<string>();
  for (let index = 0; index < actions.length; index++) problems.push(...actionProblems(actions[index], index, seen));
  if (problems.length > 0) return { problems };

  const ordered = orderRecoveryActions(actions as unknown as RecoveryAction[]);
  const proved = outcomeOf(ordered);
  if (proved !== outcome) {
    problems.push(problem("/outcome", "recovery.outcome", `This report's actions prove "${proved}", not "${String(outcome)}".`));
  }
  const receiptRaw = value["receipt"];
  const receipt = typeof receiptRaw === "string" && isRecoveryPath(receiptRaw) ? receiptRaw : undefined;
  if (receiptRaw !== undefined && receipt === undefined) {
    problems.push(problem("/receipt", "recovery.action", "Write the receipt path relative to the site root, or leave it out."));
  }
  if (problems.length > 0) return { problems };
  return {
    report: {
      version: VERSION,
      outcome: proved,
      actions: ordered,
      ...(receipt === undefined ? {} : { receipt }),
    },
    problems: [],
  };
}

/** Reads a serialized rollback receipt, returning every problem it finds before deciding. */
export function parseRecoveryReceipt(value: unknown): RecoveryReceiptParseResult {
  if (!isRecord(value)) return { problems: [problem("", "recovery.type", "Write the rollback receipt as a JSON object.")] };
  const problems: RecoveryProblem[] = [];
  const keys = ["version", "id", "actions", "moves"];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) problems.push(problem(`/${key}`, "recovery.unknown-key", `Remove /${key}; version 1 does not name that field.`));
  }
  if (value["version"] !== VERSION) problems.push(problem("/version", "recovery.version", "Set version to 1; this release reads no other version."));
  if (typeof value["id"] !== "string" || !HASH.test(value["id"])) {
    problems.push(problem("/id", "recovery.receipt", "Write the receipt id as 64 lowercase hexadecimal characters."));
  }
  const actions = value["actions"];
  if (!Array.isArray(actions) || !actions.every((entry) => typeof entry === "string" && entry.trim() !== "")) {
    problems.push(problem("/actions", "recovery.receipt", "Write `actions` as a list of non-empty action ids."));
  } else if (new Set(actions).size !== actions.length) {
    problems.push(problem("/actions", "recovery.receipt", "List every action id once."));
  }
  const moves = value["moves"];
  if (!Array.isArray(moves)) {
    problems.push(problem("/moves", "recovery.receipt", "Write `moves` as a list."));
  } else {
    const seen = new Set<string>();
    for (let index = 0; index < moves.length; index++) {
      const move = moves[index];
      const at = `/moves/${index}`;
      if (!isRecord(move)) {
        problems.push(problem(at, "recovery.receipt", "Write every move as an object with from, to, and kind."));
        continue;
      }
      for (const key of Object.keys(move)) {
        if (!["from", "to", "kind"].includes(key)) problems.push(problem(`${at}/${key}`, "recovery.unknown-key", `Remove ${at}/${key}; version 1 does not name that field.`));
      }
      if (typeof move["from"] !== "string" || !isRecoveryPath(move["from"])) {
        problems.push(problem(`${at}/from`, "recovery.receipt", "Write the original path relative to the site root."));
      }
      if (typeof move["to"] !== "string" || !isRecoveryPath(move["to"])) {
        problems.push(problem(`${at}/to`, "recovery.receipt", "Write the destination path relative to the site root."));
      }
      if (move["kind"] !== "quarantine" && move["kind"] !== "restore") {
        problems.push(problem(`${at}/kind`, "recovery.receipt", "Write `quarantine` or `restore`."));
      }
      if (typeof move["from"] === "string" && typeof move["to"] === "string") {
        const key = `${move["from"]}\u0000${move["to"]}`;
        if (seen.has(key)) problems.push(problem(at, "recovery.receipt", "List every move once."));
        seen.add(key);
      }
    }
  }
  if (problems.length > 0) return { problems };
  return {
    receipt: {
      version: VERSION,
      id: value["id"] as string,
      actions: actions as string[],
      moves: moves as RecoveryMove[],
    },
    problems: [],
  };
}

/** SHA-256 of a receipt's identity: its action ids and moves, so equivalent passes share one id. */
export function recoveryReceiptId(actions: readonly string[], moves: readonly RecoveryMove[]): string {
  return createHash("sha256").update(JSON.stringify({ actions: [...actions].sort(byCodePoint), moves })).digest("hex");
}

/** The report as bytes: two-space JSON and one trailing line feed. */
export function recoveryReportText(report: RecoveryReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** The receipt as bytes: two-space JSON and one trailing line feed. */
export function recoveryReceiptText(receipt: RecoveryReceipt): string {
  return `${JSON.stringify(receipt, null, 2)}\n`;
}

/** The report as the text the CLI prints. */
export function recoveryText(report: RecoveryReport): string {
  if (report.outcome === "clean") return "recovery: clean.\n";
  const counts = { recovered: 0, preserved: 0, failed: 0 };
  for (const action of report.actions) counts[action.status] += 1;
  const lines = [
    `recovery: ${report.actions.length} action${report.actions.length === 1 ? "" : "s"}, ${counts.recovered} recovered, ${counts.preserved} preserved, ${counts.failed} failed`,
  ];
  for (const action of report.actions) {
    lines.push(`  ${action.status}: ${action.hazard} ${action.path}${action.code === undefined ? "" : ` (${action.code})`}`);
  }
  if (report.receipt !== undefined) lines.push(`  receipt: ${report.receipt}`);
  return `${lines.join("\n")}\n`;
}

/** True when a pass found nothing it could not handle. */
export function recoveryPasses(report: RecoveryReport): boolean {
  return report.outcome !== "failed";
}
