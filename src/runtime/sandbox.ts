/**
 * Runs one command inside a bounded sandbox workspace and returns a result, never a throw (#029-sandbox-execution).
 *
 * A run starts from a valid profile: an invalid one is refused before a workspace exists or a process is started. The
 * workspace is temporary, with a read-only `snapshot/` of the source and a writable `overlay/` the command runs in.
 * The environment is built from an allowlist, stdout and stderr are capped, the deadline kills the process group, and
 * cleanup removes only folders this run created.
 *
 * The result carries the status, the sanitized streams, the changed files, resource use, and a receipt whose digests
 * an offline reader can verify. Nothing here reads the clock into a decision: `durationMs` is measured, never reused as
 * an identity.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type {
  AccessPolicyProblem,
  SandboxArtifact,
  SandboxProfile,
  SandboxReceipt,
  SandboxReceiptReadResult,
  SandboxReceiptVerification,
  SandboxResourceUse,
  SandboxRunStatus,
} from "../contracts/permissions.ts";
import { pathMatches } from "../permissions/match.ts";
import { parseSandboxProfile, decideSandboxPath, sandboxProfileDigest } from "./sandbox-profile.ts";
import { planSandboxEnforcement } from "./sandbox-enforcement.ts";

/** The folders one run owns while it exists. */
export interface SandboxWorkspace {
  /** The temporary run folder that holds the snapshot, overlay, home, and temp folders. */
  readonly root: string;
  /** The read-only copy of the source the run may read. */
  readonly snapshot: string;
  /** The writable copy the run executes in; changes stay here until a caller approves them. */
  readonly overlay: string;
}

/** What {@link runSandbox} needs. */
export interface SandboxRunRequest {
  /** The untrusted profile value; it is parsed and refused before anything is created. */
  readonly profile: unknown;
  /** The executable to run. It is spawned directly, never through a shell. */
  readonly command: string;
  /** Its arguments. */
  readonly args?: readonly string[];
  /** Folder copied into `snapshot/` and `overlay/`; absent means an empty workspace. */
  readonly source?: string;
  /** Values for the names the profile allows; a name the profile does not list is ignored. */
  readonly env?: Readonly<Record<string, string>>;
  /** Cancels a run in flight; the process group is killed and the workspace removed. */
  readonly signal?: AbortSignal;
  /** Keeps the workspace for inspection; default `false`, and cleanup removes it either way when false. */
  readonly keepWorkspace?: boolean;
}

/** What one run produced. */
export interface SandboxRunResult {
  readonly status: SandboxRunStatus;
  readonly exitCode: number | null;
  /** Stdout with control sequences removed and the profile's byte cap applied. */
  readonly stdout: string;
  /** Stderr with control sequences removed and the profile's byte cap applied. */
  readonly stderr: string;
  /** Every reason the profile or a boundary refused the run; empty when it started. */
  readonly problems: readonly AccessPolicyProblem[];
  /** Wall-clock milliseconds of the whole run. */
  readonly durationMs: number;
  /** Workspace-relative paths the overlay gained, changed, or lost, sorted. */
  readonly changed: readonly string[];
  /** Files the run wrote, with their digests. */
  readonly artifacts: readonly SandboxArtifact[];
  readonly resources: SandboxResourceUse;
  /** Present only with `keepWorkspace`; paths are gone afterwards otherwise. */
  readonly workspace?: SandboxWorkspace;
  /** Present exactly when the profile was valid and a result was recorded. */
  readonly receipt?: SandboxReceipt;
}

const TRUNCATION_MARKER = "\n[output truncated]\n";

/** Every recorded run status, in the order the contract documents them, for the untrusted reader to accept. */
const SANDBOX_RUN_STATUSES: readonly SandboxRunStatus[] = [
  "ok",
  "failed",
  "denied",
  "timed-out",
  "cancelled",
  "output-limited",
  "limit-reached",
];
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** A boundary refused the run before it could cross it. */
class SandboxBoundaryError extends Error {
  readonly problems: readonly AccessPolicyProblem[];

  constructor(problems: readonly AccessPolicyProblem[]) {
    super(problems[0]?.message ?? "The sandbox boundary refused the run.");
    this.name = "SandboxBoundaryError";
    this.problems = problems;
  }
}

/** Removes terminal control sequences and control characters while keeping tabs and newlines. */
export function cleanSandboxOutput(text: string): string {
  return text.replace(ANSI, "").replace(CONTROL, "");
}

/** Escapes text for an HTML report, so active markup is displayed instead of executed. */
export function escapeSandboxHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Artifact types a report may carry; anything else stays in the discarded overlay. */
const ARTIFACT_EXTENSIONS = new Set([
  "csv",
  "css",
  "gif",
  "htm",
  "html",
  "jpeg",
  "jpg",
  "js",
  "json",
  "md",
  "pdf",
  "png",
  "svg",
  "txt",
  "xml",
  "yaml",
  "yml",
]);

/** True when an overlay file has an extension the report supports. A file without one is not an artifact. */
export function isSandboxArtifactType(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 && ARTIFACT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Collects bytes until `budget`, then drops the rest and remembers that it did. */
interface Collector {
  readonly push: (chunk: Buffer) => void;
  readonly text: () => string;
  readonly full: () => boolean;
}

function collector(budget: number): Collector {
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  return {
    push(chunk) {
      if (truncated) return;
      const room = budget - size;
      if (chunk.length > room) {
        if (room > 0) chunks.push(chunk.subarray(0, room));
        size = budget;
        truncated = true;
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
    },
    text() {
      const body = Buffer.concat(chunks, size).toString("utf8");
      return truncated ? body + TRUNCATION_MARKER : body;
    },
    full() {
      return truncated;
    },
  };
}

/** Kills the process group led by `pid`, falling back to the process itself. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // The process is already gone; `close` settles the run.
    }
  }
}

/** The scrubbed environment: the fixed allow-list, then only the profile's names. */
function environmentFor(profile: SandboxProfile, root: string, extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: join(root, "home"),
    TMPDIR: join(root, "tmp"),
    LANG: process.env.LANG ?? "C.UTF-8",
    NO_COLOR: "1",
  };
  for (const name of profile.env) {
    const value = extra[name] ?? process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/**
 * The shell prelude that applies the OS limits this host supports. `ulimit -t` is CPU seconds, `-f` is 512-byte blocks,
 * `-u` is the process count, and `-v` is address space in KiB; a host that refuses one leaves it unset rather than
 * failing the run. The command still runs as a single process group so the deadline can kill every child.
 */
function limitsPrelude(limits: SandboxProfile["limits"]): string {
  const cpuSeconds = Math.max(1, Math.ceil(limits.cpuMs / 1_000));
  const diskBlocks = Math.max(1, limits.diskMb * 2_048);
  // shortcut: RLIMIT_NPROC is per user, not per run, so applying `ulimit -u` would starve the whole host; the
  // process budget stays recorded in the profile and the receipt until a per-run cgroup or job limit exists.
  const parts = [
    `ulimit -t ${cpuSeconds} 2>/dev/null || true`,
    `ulimit -f ${diskBlocks} 2>/dev/null || true`,
    `ulimit -v ${limits.memoryMb * 1_024} 2>/dev/null || true`,
  ];
  return `${parts.join("; ")}; exec "$0" "$@"`;
}

interface ProcessOutcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly status: SandboxRunStatus;
}

/** Spawns one process, collects both streams, and settles once, however it ends. */
function runProcess(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  profile: SandboxProfile,
  signal: AbortSignal | undefined,
): Promise<ProcessOutcome> {
  return new Promise((settle) => {
    const stdout = collector(profile.limits.outputBytes);
    const stderr = collector(profile.limits.outputBytes);
    let status: SandboxRunStatus = "ok";
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let child: ChildProcess;

    const onAbort = (): void => stop("cancelled");
    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      settle({ stdout: cleanSandboxOutput(stdout.text()), stderr: cleanSandboxOutput(stderr.text()), exitCode, status });
    };
    const stop = (reason: SandboxRunStatus): void => {
      if (settled) return;
      if (status === "ok") status = reason;
      clearTimeout(timer);
      killGroup(child?.pid);
    };

    try {
      child = spawn(command, [...args], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      stderr.push(Buffer.from(`${messageOf(error)}\n`));
      status = "failed";
      finish(null);
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => stop("timed-out"), profile.limits.deadlineMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      if (stdout.full()) stop("output-limited");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr.push(chunk);
      if (stderr.full()) stop("output-limited");
    });
    child.once("error", (error) => {
      stderr.push(Buffer.from(`${messageOf(error)}\n`));
      if (status === "ok") status = "failed";
      finish(null);
    });
    child.once("close", (code, signal) => {
      if (status === "ok" && code !== 0) {
        status = signal === "SIGXCPU" || signal === "SIGXFSZ" ? "limit-reached" : "failed";
      }
      finish(code);
    });
    if (signal?.aborted === true) stop("cancelled");
  });
}

function digestOfBuffer(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function digestOf(text: string): { sha256: string; bytes: number } {
  return { sha256: digestOfBuffer(Buffer.from(text)), bytes: Buffer.byteLength(text) };
}

/** What an offline reader can compare with a receipt: the streams and the artifact bytes it re-read. */
export interface SandboxObservation {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly artifacts?: readonly { readonly path: string; readonly data: string | Uint8Array }[];
  /** The profile digest the reader expects, when it has the profile. */
  readonly profile?: string;
  /** The snapshot digest the reader expects, when it has the tree. */
  readonly snapshot?: string;
}

/**
 * Reads a receipt from untrusted JSON, such as the `.mizzen-interactive.json` a build reads or a value another process
 * handed over. An unknown key, a missing field, or a malformed value refuses the whole receipt instead of returning a
 * partial one, so a reader never trusts a record it patched together.
 */
export function readSandboxReceipt(value: unknown): SandboxReceiptReadResult {
  const problems: AccessPolicyProblem[] = [];
  const fail = (path: string, code: string, message: string): void => {
    problems.push({ path, code, message });
  };
  const isRecord = (candidate: unknown): candidate is Record<string, unknown> =>
    typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
  if (!isRecord(value)) {
    fail("", "sandbox.receipt-shape", "A sandbox receipt must be a JSON object.");
    return { problems };
  }
  const keys = ["artifacts", "command", "enforcement", "env", "exitCode", "profile", "resources", "snapshot", "status", "stderr", "stdout", "version"];
  for (const key of Object.keys(value).sort()) {
    if (!keys.includes(key)) fail(`/${key}`, "sandbox.receipt-unknown-key", `Unknown field \`${key}\`; a receipt names only ${keys.join(", ")}.`);
  }
  for (const key of keys) {
    if (!(key in value)) fail(`/${key}`, "sandbox.receipt-missing", `Missing required field \`${key}\`.`);
  }
  if (problems.length > 0) return { problems };
  if (value.version !== 1) fail("/version", "sandbox.receipt-version", `Receipt version ${String(value.version)} is not supported.`);

  const digest = (candidate: unknown, at: string): boolean => {
    if (!isRecord(candidate)) {
      fail(at, "sandbox.receipt-shape", `\`${at}\` must be a \`{ sha256, bytes }\` object.`);
      return false;
    }
    const ok = typeof candidate.sha256 === "string" && /^[0-9a-f]{64}$/.test(candidate.sha256) && typeof candidate.bytes === "number" && Number.isSafeInteger(candidate.bytes) && candidate.bytes >= 0;
    if (!ok) fail(at, "sandbox.receipt-shape", `\`${at}\` must carry a 64-character \`sha256\` and a non-negative \`bytes\`.`);
    return ok;
  };
  const hex = (candidate: unknown, at: string): boolean => {
    const ok = typeof candidate === "string" && /^[0-9a-f]{64}$/.test(candidate);
    if (!ok) fail(at, "sandbox.receipt-shape", `\`${at}\` must be a 64-character lowercase hexadecimal digest.`);
    return ok;
  };
  const strings = (candidate: unknown, at: string): boolean => {
    const ok = Array.isArray(candidate) && candidate.every((entry) => typeof entry === "string");
    if (!ok) fail(at, "sandbox.receipt-shape", `\`${at}\` must be an array of strings.`);
    return ok;
  };

  hex(value.profile, "/profile");
  hex(value.snapshot, "/snapshot");
  strings(value.command, "/command");
  strings(value.env, "/env");
  if (typeof value.status !== "string" || !SANDBOX_RUN_STATUSES.includes(value.status as SandboxRunStatus)) {
    fail("/status", "sandbox.receipt-shape", "`/status` must name one of the recorded run statuses.");
  }
  if (value.exitCode !== null && !(typeof value.exitCode === "number" && Number.isSafeInteger(value.exitCode))) {
    fail("/exitCode", "sandbox.receipt-shape", "`/exitCode` must be an integer or null.");
  }
  digest(value.stdout, "/stdout");
  digest(value.stderr, "/stderr");
  if (!Array.isArray(value.artifacts)) {
    fail("/artifacts", "sandbox.receipt-shape", "`/artifacts` must be an array.");
  } else {
    for (const [index, artifact] of value.artifacts.entries()) {
      const at = `/artifacts/${index}`;
      if (!isRecord(artifact)) {
        fail(at, "sandbox.receipt-shape", `\`${at}\` must be an artifact object.`);
        continue;
      }
      if (typeof artifact.path !== "string" || artifact.path === "" || artifact.path.startsWith("/") || artifact.path.split("/").includes("..")) {
        fail(`${at}/path`, "sandbox.receipt-shape", `\`${at}/path\` must be a workspace-relative path.`);
      }
      hex(artifact.sha256, `${at}/sha256`);
      if (typeof artifact.bytes !== "number" || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0) {
        fail(`${at}/bytes`, "sandbox.receipt-shape", `\`${at}/bytes\` must be a non-negative integer.`);
      }
    }
  }
  const resources = value.resources;
  if (!isRecord(resources)) {
    fail("/resources", "sandbox.receipt-shape", "`/resources` must be an object.");
  } else {
    const nonNegative = (candidate: unknown): boolean => typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0;
    if (!nonNegative(resources.durationMs)) fail("/resources/durationMs", "sandbox.receipt-shape", "`/resources/durationMs` must be a non-negative number.");
    for (const key of ["diskBytes", "outputBytes"]) {
      if (!nonNegative(resources[key]) || !Number.isSafeInteger(resources[key])) {
        fail(`/resources/${key}`, "sandbox.receipt-shape", `\`/resources/${key}\` must be a non-negative integer.`);
      }
    }
  }
  const enforcement = value.enforcement;
  if (!isRecord(enforcement)) {
    fail("/enforcement", "sandbox.receipt-shape", "`/enforcement` must name the operating-system control that confined the run.");
  } else {
    for (const key of Object.keys(enforcement).sort()) {
      if (!["filesystem", "method", "network", "version"].includes(key)) {
        fail(`/enforcement/${key}`, "sandbox.receipt-unknown-key", `Unknown enforcement field \`${key}\`.`);
      }
    }
    if (enforcement.version !== 1) fail("/enforcement/version", "sandbox.receipt-shape", "`/enforcement/version` must be 1.");
    if (enforcement.method !== "sandbox-exec" && enforcement.method !== "bwrap") {
      fail("/enforcement/method", "sandbox.receipt-shape", "`/enforcement/method` must be `sandbox-exec` or `bwrap`.");
    }
    if (enforcement.filesystem !== "confined") {
      fail("/enforcement/filesystem", "sandbox.receipt-shape", "`/enforcement/filesystem` must be `confined`.");
    }
    if (enforcement.network !== "closed" && enforcement.network !== "unavailable") {
      fail("/enforcement/network", "sandbox.receipt-shape", "`/enforcement/network` must be `closed` or `unavailable`.");
    }
  }
  if (problems.length > 0) return { problems };
  return { receipt: value as unknown as SandboxReceipt, problems };
}

/**
 * Verifies a receipt against observed output without rerunning the command. A changed stream, a missing or extra
 * artifact, or a different artifact byte is named; the wildly variable duration is never compared.
 */
export function verifySandboxReceipt(
  receipt: SandboxReceipt,
  observation: SandboxObservation = {},
): SandboxReceiptVerification {
  const problems: AccessPolicyProblem[] = [];
  const fail = (path: string, code: string, message: string): void => {
    problems.push({ path, code, message });
  };
  if (receipt.version !== 1) {
    fail("/version", "sandbox.receipt-version", `Receipt version ${String(receipt.version)} is not supported.`);
  }
  if (receipt.enforcement?.filesystem !== "confined" || (receipt.enforcement?.network !== "closed" && receipt.enforcement?.network !== "unavailable")) {
    fail("/enforcement", "sandbox.unconfined", "The receipt does not record an operating-system boundary, so it proves nothing about confinement.");
  }
  if (observation.profile !== undefined && observation.profile !== receipt.profile) {
    fail("/profile", "sandbox.profile-mismatch", "The receipt was recorded under a different profile.");
  }
  if (observation.snapshot !== undefined && observation.snapshot !== receipt.snapshot) {
    fail("/snapshot", "sandbox.snapshot-mismatch", "The receipt was recorded against a different snapshot.");
  }
  if (observation.stdout !== undefined) {
    const digest = digestOf(observation.stdout);
    if (digest.sha256 !== receipt.stdout.sha256 || digest.bytes !== receipt.stdout.bytes) {
      fail("/stdout", "sandbox.output-mismatch", "The observed stdout does not match the receipt.");
    }
  }
  if (observation.stderr !== undefined) {
    const digest = digestOf(observation.stderr);
    if (digest.sha256 !== receipt.stderr.sha256 || digest.bytes !== receipt.stderr.bytes) {
      fail("/stderr", "sandbox.output-mismatch", "The observed stderr does not match the receipt.");
    }
  }
  if (observation.artifacts !== undefined) {
    const recorded = new Map(receipt.artifacts.map((artifact) => [artifact.path, artifact]));
    for (const artifact of observation.artifacts) {
      const expected = recorded.get(artifact.path);
      if (expected === undefined) {
        fail(`/artifacts/${artifact.path}`, "sandbox.artifact-unexpected", `\`${artifact.path}\` is not in the receipt.`);
        continue;
      }
      const data = Buffer.from(artifact.data);
      const sha256 = digestOfBuffer(data);
      if (data.length !== expected.bytes || sha256 !== expected.sha256) {
        fail(`/artifacts/${artifact.path}`, "sandbox.artifact-mismatch", `\`${artifact.path}\` does not match its recorded digest.`);
      }
      recorded.delete(artifact.path);
    }
    for (const path of recorded.keys()) {
      fail(`/artifacts/${path}`, "sandbox.artifact-missing", `\`${path}\` is recorded but was not observed.`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/** The name of one entry, compared by code point so a listing never depends on the host locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** One file under a workspace folder, named by its workspace-relative POSIX path. */
interface WorkspaceFile {
  readonly path: string;
  readonly absolute: string;
  readonly bytes: number;
  readonly sha256: string;
}

/**
 * Lists the regular files under `root`. A symlink is refused instead of followed, so a link cannot carry the walk
 * outside the workspace; the same rule applies to the snapshot and the overlay after the run.
 */
async function listFiles(root: string, prefix = ""): Promise<WorkspaceFile[]> {
  const directory = join(root, prefix);
  const entries = await readdir(directory, { withFileTypes: true });
  const files: WorkspaceFile[] = [];
  for (const entry of [...entries].sort((a, b) => byCodePoint(a.name, b.name))) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const absolute = join(root, path);
    if (entry.isSymbolicLink()) {
      throw new SandboxBoundaryError([
        { path: `/${path}`, code: "sandbox.symlink", message: `\`${path}\` is a symbolic link; the sandbox never follows one.` },
      ]);
    }
    if (entry.isDirectory()) {
      files.push(...(await listFiles(root, path)));
    } else if (entry.isFile()) {
      const data = await readFile(absolute);
      files.push({ path, absolute, bytes: data.length, sha256: digestOfBuffer(data) });
    }
  }
  return files;
}

/** True when the profile allows reading `path`. */
function readable(profile: SandboxProfile, path: string): boolean {
  return profile.filesystem.read.some((pattern) => pattern === "**" || pattern === "*" || pathMatches(pattern, path));
}

/** Credential file names that never enter a workspace, even when the source holds one. */
const CREDENTIAL_NAMES = new Set([
  ".env",
  ".git-credentials",
  ".netrc",
  ".npmrc",
  "auth.json",
  "credentials",
  "credentials.json",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
]);

/** Credential folders that never enter a workspace. */
const CREDENTIAL_SEGMENTS = new Set([".aws", ".docker", ".gnupg", ".ssh"]);

/** True when a source path names a credential the sandbox must not copy. */
export function isSandboxCredentialPath(path: string): boolean {
  const segments = path.split("/");
  const name = segments[segments.length - 1] ?? "";
  return (
    segments.some((segment) => CREDENTIAL_SEGMENTS.has(segment)) ||
    CREDENTIAL_NAMES.has(name) ||
    /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/.test(name) ||
    name.endsWith(".pem") ||
    name.endsWith(".key") ||
    name.endsWith(".p12") ||
    name.endsWith(".pfx")
  );
}

/**
 * Copies the readable files of `source` into `destination`, keeping only workspace-relative paths. A symbolic link or
 * a path outside `source` is refused before anything is copied. A credential file is skipped, so the host's secrets
 * never reach the overlay or the child's view.
 */
async function copyTree(source: string, destination: string, profile: SandboxProfile): Promise<void> {
  const root = resolve(source);
  const info = await stat(root);
  if (!info.isDirectory()) {
    throw new SandboxBoundaryError([{ path: "/source", code: "sandbox.source-invalid", message: "`source` must be a directory." }]);
  }
  for (const file of await listFiles(root)) {
    if (!readable(profile, file.path) || isSandboxCredentialPath(file.path)) continue;
    const target = resolve(destination, file.path);
    if (target !== destination && !target.startsWith(destination + sep)) {
      throw new SandboxBoundaryError([{ path: `/${file.path}`, code: "sandbox.escape", message: `\`${file.path}\` escapes the workspace.` }]);
    }
    await mkdir(dirname(target), { recursive: true });
    await copyFile(file.absolute, target);
  }
}

/** Makes the snapshot read-only for the child: directories are unlistable-to-write and files are read-only. */
async function sealTree(root: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      await sealTree(path);
      await chmod(path, 0o555);
    } else if (entry.isFile()) {
      await chmod(path, 0o444);
    }
  }
  await chmod(root, 0o555);
}

/** Restores write permission so cleanup can remove a sealed snapshot. Only run-owned folders are passed here. */
async function unsealTree(root: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) await unsealTree(path);
    await chmod(path, 0o755).catch(() => {});
  }
  await chmod(root, 0o755).catch(() => {});
}

/** Removes a workspace kept with `keepWorkspace`, including the read-only snapshot. Only run-owned folders belong here. */
export async function removeSandboxWorkspace(workspace: SandboxWorkspace): Promise<void> {
  await unsealTree(workspace.root);
  await rm(workspace.root, { recursive: true, force: true }).catch(() => {});
}

/** A digest of the snapshot tree: sorted path, byte length, and content hash, one line per file. */
function treeDigest(files: readonly WorkspaceFile[]): string {
  const lines = files.map((file) => `${file.path}\0${file.bytes}\0${file.sha256}\n`).join("");
  return digestOfBuffer(Buffer.from(lines));
}

interface OverlayDiff {
  readonly changed: readonly string[];
  readonly artifacts: readonly SandboxArtifact[];
  readonly diskBytes: number;
}

/** Compares the overlay with the snapshot: additions, changes, and deletions, all workspace-relative. */
async function diffTrees(snapshot: string, overlay: string): Promise<OverlayDiff> {
  const before = new Map((await listFiles(snapshot)).map((file) => [file.path, file]));
  const after = await listFiles(overlay);
  const changed: string[] = [];
  const artifacts: SandboxArtifact[] = [];
  let diskBytes = 0;
  for (const file of after) {
    diskBytes += file.bytes;
    const previous = before.get(file.path);
    if (previous === undefined || previous.sha256 !== file.sha256 || previous.bytes !== file.bytes) {
      changed.push(file.path);
      artifacts.push({ path: file.path, sha256: file.sha256, bytes: file.bytes });
    }
  }
  for (const path of before.keys()) {
    if (!after.some((file) => file.path === path)) changed.push(path);
  }
  return { changed: changed.sort(byCodePoint), artifacts, diskBytes };
}

/**
 * Runs one command in a temporary sandbox workspace and reports what happened.
 *
 * The promise never rejects for a refused profile, a missing executable, a non-zero exit, a deadline, a cancellation,
 * or an output flood: each is a result with a distinct status.
 */
export async function runSandbox(request: SandboxRunRequest): Promise<SandboxRunResult> {
  const started = performance.now();
  const parsed = parseSandboxProfile(request.profile);
  if (parsed.profile === undefined) {
    return {
      status: "denied",
      exitCode: null,
      stdout: "",
      stderr: "",
      problems: parsed.problems,
      durationMs: performance.now() - started,
      changed: [],
      artifacts: [],
      resources: { durationMs: 0, diskBytes: 0, outputBytes: 0 },
    };
  }
  const profile = parsed.profile;

  let root: string | undefined;
  let sealed = false;
  let cleanupEnforcement: (() => Promise<void>) | undefined;
  try {
    root = await mkdtemp(join(tmpdir(), "mizzen-sandbox-"));
    const snapshot = join(root, "snapshot");
    const overlay = join(root, "overlay");
    const home = join(root, "home");
    const temp = join(root, "tmp");
    await mkdir(snapshot, { recursive: true });
    await mkdir(overlay, { recursive: true });
    await mkdir(home, { recursive: true });
    await mkdir(temp, { recursive: true });

    if (request.source !== undefined) {
      await copyTree(request.source, snapshot, profile);
      await copyTree(snapshot, overlay, profile);
      await sealTree(snapshot);
      sealed = true;
    }
    const snapshotDigest = treeDigest(await listFiles(snapshot));

    const runStarted = performance.now();
    const args = request.args ?? [];
    // The operating-system boundary is built before the command exists: a host that cannot apply it refuses the run
    // here, so nothing runs less confined than the profile claims.
    const enforcement = await planSandboxEnforcement({ profile, workspace: { root, overlay, home, tmp: temp } }, "/bin/sh", [
      "-c",
      limitsPrelude(profile.limits),
      request.command,
      ...args,
    ]);
    if (enforcement.plan === undefined) {
      if (sealed) await unsealTree(snapshot);
      sealed = false;
      return {
        status: "denied",
        exitCode: null,
        stdout: "",
        stderr: "",
        problems: enforcement.problems,
        durationMs: performance.now() - started,
        changed: [],
        artifacts: [],
        resources: { durationMs: 0, diskBytes: 0, outputBytes: 0 },
      };
    }
    cleanupEnforcement = enforcement.plan.cleanup;
    const outcome = await runProcess(
      enforcement.plan.command,
      enforcement.plan.args,
      enforcement.plan.cwd,
      environmentFor(profile, root, request.env),
      profile,
      request.signal,
    );
    const durationMs = performance.now() - runStarted;
    const diff = await diffTrees(snapshot, overlay);
    const outside = diff.changed.filter((path) => !decideSandboxPath(profile, "write", path).allowed);
    const diskLimit = profile.limits.diskMb * 1_024 * 1_024;
    const overDisk = diff.diskBytes > diskLimit || (diff.diskBytes >= diskLimit && outcome.status !== "ok");
    const wrongType = diff.artifacts.filter((artifact) => !isSandboxArtifactType(artifact.path));
    const oversized = diff.artifacts.filter(
      (artifact) => isSandboxArtifactType(artifact.path) && artifact.bytes > profile.limits.outputBytes,
    );
    const oversizedPaths = new Set(oversized.map((artifact) => artifact.path));
    const status: SandboxRunStatus =
      outside.length > 0
        ? "denied"
        : overDisk && (outcome.status === "ok" || outcome.status === "failed")
          ? "limit-reached"
          : oversized.length > 0 && (outcome.status === "ok" || outcome.status === "failed")
            ? "output-limited"
            : outcome.status;
    const allowedArtifacts = diff.artifacts.filter(
      (artifact) =>
        decideSandboxPath(profile, "write", artifact.path).allowed &&
        isSandboxArtifactType(artifact.path) &&
        !oversizedPaths.has(artifact.path),
    );
    const outputBytes = Buffer.byteLength(outcome.stdout) + Buffer.byteLength(outcome.stderr);
    const resources: SandboxResourceUse = { durationMs, diskBytes: diff.diskBytes, outputBytes };
    const problems: AccessPolicyProblem[] = outside.map((path) => ({
      path: `/${path}`,
      code: "sandbox.write-denied",
      message: `\`${path}\` is outside the write allowlist, so the run is refused.`,
    }));
    if (overDisk) {
      problems.push({
        path: "/limits/diskMb",
        code: "sandbox.disk-exceeded",
        message: `The overlay holds ${diff.diskBytes} bytes, over the ${profile.limits.diskMb} MiB limit.`,
      });
    }
    for (const artifact of wrongType) {
      problems.push({
        path: `/${artifact.path}`,
        code: "sandbox.artifact-type",
        message: `\`${artifact.path}\` is not a supported artifact type, so it is not reported.`,
      });
    }
    for (const artifact of oversized) {
      problems.push({
        path: `/${artifact.path}`,
        code: "sandbox.artifact-too-large",
        message: `\`${artifact.path}\` is ${artifact.bytes} bytes, over the ${profile.limits.outputBytes} byte cap.`,
      });
    }
    const receipt: SandboxReceipt = {
      version: 1,
      profile: sandboxProfileDigest(profile),
      snapshot: snapshotDigest,
      command: [request.command, ...args],
      env: [...profile.env],
      status,
      exitCode: outcome.exitCode,
      stdout: digestOf(outcome.stdout),
      stderr: digestOf(outcome.stderr),
      artifacts: allowedArtifacts,
      resources,
      enforcement: enforcement.plan.enforcement,
    };
    return {
      status,
      exitCode: outcome.exitCode,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
      problems,
      durationMs: performance.now() - started,
      changed: diff.changed,
      artifacts: allowedArtifacts,
      resources,
      ...(request.keepWorkspace === true ? { workspace: { root, snapshot, overlay } } : {}),
      receipt,
    };
  } catch (error) {
    if (error instanceof SandboxBoundaryError) {
      return {
        status: "denied",
        exitCode: null,
        stdout: "",
        stderr: "",
        problems: error.problems,
        durationMs: performance.now() - started,
        changed: [],
        artifacts: [],
        resources: { durationMs: 0, diskBytes: 0, outputBytes: 0 },
        ...(request.keepWorkspace === true && root !== undefined
          ? { workspace: { root, snapshot: join(root, "snapshot"), overlay: join(root, "overlay") } }
          : {}),
      };
    }
    return {
      status: "failed",
      exitCode: null,
      stdout: "",
      stderr: `${messageOf(error)}\n`,
      problems: [],
      durationMs: performance.now() - started,
      changed: [],
      artifacts: [],
      resources: { durationMs: 0, diskBytes: 0, outputBytes: 0 },
    };
  } finally {
    if (cleanupEnforcement !== undefined) await cleanupEnforcement();
    if (root !== undefined && request.keepWorkspace !== true) {
      if (sealed) await unsealTree(join(root, "snapshot"));
      await rm(root, { recursive: true, force: true }).catch(() => {});
    }
  }
}
