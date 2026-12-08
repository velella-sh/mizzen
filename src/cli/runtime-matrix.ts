/**
 * The Node and OS Compatibility runtime: it records what one run of `mizzen verify <dir> --runtime <file>` observed
 * about a built folder, reads a serialized matrix back, and compares two matrices' evidence.
 *
 * The whole point is that two runs over equivalent output agree on every observed fact. The runtime and machine a run
 * happened on are recorded, but they are not evidence: {@link runtimeMatrixDifference} compares the build hash and every
 * path. So a checkout that stores a name in a decomposed normalization form, or a filesystem that refuses a long path,
 * shows up as one named file instead of a hash that quietly differs.
 */
import { readFile } from "node:fs/promises";
import type {
  RuntimeMatrix,
  RuntimeMatrixDifference,
  RuntimeMatrixNormalization,
  RuntimeMatrixParseResult,
  RuntimeMatrixPath,
  RuntimeMatrixPlatform,
  RuntimeMatrixProblem,
  RuntimeMatrixRuntime,
} from "../contracts/index.ts";
import { byCodePoint, fingerprint } from "../outputs/build-hash.ts";
import { RUNTIME_MATRIX_VERSION } from "../contracts/version.ts";

/** Where `mizzen verify --runtime` reads or writes a matrix by default, relative to the checked folder. */
export const RUNTIME_MATRIX_FILE = ".mizzen/runtime-matrix.json";

/** The platforms this contract names; a runtime outside the set is recorded as `unknown`. */
const PLATFORMS: ReadonlySet<RuntimeMatrixPlatform> = new Set(["linux", "darwin", "win32"]);

/** The fields version 1 names; anything else is refused instead of guessed or dropped. */
const TOP_KEYS = ["version", "build", "paths", "runtime"] as const;
const PATH_KEYS = ["path", "length", "normalization"] as const;
const RUNTIME_KEYS = ["node", "platform", "arch"] as const;

const BUILD = /^[0-9a-f]{64}$/;

/** The platform a run happened on, as this contract names it. */
export function runtimePlatformOf(platform: string = process.platform): RuntimeMatrixPlatform {
  return PLATFORMS.has(platform as RuntimeMatrixPlatform) ? (platform as RuntimeMatrixPlatform) : "unknown";
}

/** The runtime and machine this process runs on, as the matrix records them. */
export function runtimeOf(): RuntimeMatrixRuntime {
  return { node: process.versions.node, platform: runtimePlatformOf(), arch: process.arch };
}

/** The number of Unicode code points in `text`, which is how this contract counts a path's length. */
export function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/**
 * The normalization form a filesystem returned for `path`: `nfc` when it is already NFC, `changed` when NFC had to
 * rewrite it. A checkout that stores NFD names therefore records `changed` instead of hiding the difference.
 */
export function normalizationOf(path: string): RuntimeMatrixNormalization {
  return path.normalize("NFC") === path ? "nfc" : "changed";
}

/** A path as the matrix records it: relative with `/`, in NFC, with its code-point length and normalization form. */
export function matrixPath(onDisk: string): RuntimeMatrixPath {
  const disk = onDisk.split("\\").join("/");
  const path = disk.normalize("NFC");
  return { path, length: codePointLength(path), normalization: normalizationOf(disk) };
}

/**
 * The matrix for one built folder: its whole-build hash, and every written file the fingerprint hashed, sorted by path.
 * The value is derived from the same fingerprint `mizzen verify` checks, so the two can never disagree about the hash.
 */
export async function runtimeMatrixOf(dir: string, runtime: RuntimeMatrixRuntime = runtimeOf()): Promise<RuntimeMatrix> {
  const record = await fingerprint(dir);
  const paths = Object.keys(record.files).sort(byCodePoint).map(matrixPath);
  return { build: record.hash, paths, runtime };
}

/** True for a value that is a plain JSON record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): RuntimeMatrixProblem {
  return { path, code, message };
}

/** Every problem, sorted by path then code then message, so a reversed document gives the same list. */
function ordered(problems: readonly RuntimeMatrixProblem[]): RuntimeMatrixProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/** Validates one recorded path at `/paths/<i>`. */
function pathProblems(value: unknown, at: string): RuntimeMatrixProblem[] {
  if (!isRecord(value)) return [problem(at, "runtime-matrix.path", "Write every path as { path, length, normalization }.")];
  const problems: RuntimeMatrixProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(PATH_KEYS as readonly string[]).includes(key)) problems.push(problem(`${at}/${key}`, "runtime-matrix.unknown-key", `Remove /${key}; version 1 does not name that field.`));
  }
  if (typeof value["path"] !== "string" || value["path"] === "" || value["path"].startsWith("/") || value["path"].includes("\\")) {
    problems.push(problem(`${at}/path`, "runtime-matrix.path", "Write path as a relative `/`-separated path with no leading slash."));
  } else if (value["path"].normalize("NFC") !== value["path"]) {
    problems.push(problem(`${at}/path`, "runtime-matrix.path", "Write path in Unicode NFC; a decomposed name is a difference, not an identity."));
  } else if (typeof value["length"] === "number" && Number.isInteger(value["length"]) && codePointLength(value["path"]) !== value["length"]) {
    problems.push(problem(`${at}/length`, "runtime-matrix.length", "Write length as the number of Unicode code points in path, not UTF-16 units."));
  }
  if (typeof value["length"] !== "number" || !Number.isInteger(value["length"]) || value["length"] < 1) {
    problems.push(problem(`${at}/length`, "runtime-matrix.length", "Write length as a whole number of Unicode code points, at least 1."));
  }
  if (value["normalization"] !== "nfc" && value["normalization"] !== "changed") {
    problems.push(problem(`${at}/normalization`, "runtime-matrix.normalization", "Write normalization as nfc or changed."));
  }
  return problems;
}

/** Validates the runtime block at `/runtime`. */
function runtimeProblems(value: unknown): RuntimeMatrixProblem[] {
  if (!isRecord(value)) return [problem("/runtime", "runtime-matrix.runtime", "Write runtime as { node, platform, arch }.")];
  const problems: RuntimeMatrixProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(RUNTIME_KEYS as readonly string[]).includes(key)) problems.push(problem(`/runtime/${key}`, "runtime-matrix.unknown-key", `Remove /runtime/${key}; version 1 does not name that field.`));
  }
  for (const key of ["node", "arch"] as const) {
    if (typeof value[key] !== "string" || value[key] === "") problems.push(problem(`/runtime/${key}`, "runtime-matrix.runtime", `Write /runtime/${key} as a non-empty string.`));
  }
  if (typeof value["platform"] !== "string" || (!PLATFORMS.has(value["platform"] as RuntimeMatrixPlatform) && value["platform"] !== "unknown")) {
    problems.push(problem("/runtime/platform", "runtime-matrix.runtime", "Write platform as linux, darwin, win32, or unknown."));
  }
  return problems;
}

/**
 * Reads a serialized matrix and rejects anything this version does not name: an unknown field, a wrong version, a
 * malformed build hash, a path that is absolute, decomposed, or holds a wrong length, and a runtime block that is not
 * one. Every problem is reported before deciding; a shape problem stops the matrix.
 */
export function parseRuntimeMatrix(value: unknown): RuntimeMatrixParseResult {
  if (!isRecord(value)) return { problems: [problem("", "runtime-matrix.type", "Supply the matrix as a JSON object.")] };

  const problems: RuntimeMatrixProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(TOP_KEYS as readonly string[]).includes(key)) problems.push(problem(`/${key}`, "runtime-matrix.unknown-key", `Remove /${key}; version 1 does not name that field.`));
  }
  if (value["version"] !== RUNTIME_MATRIX_VERSION) {
    problems.push(problem("/version", "runtime-matrix.version", `Set version to ${RUNTIME_MATRIX_VERSION}; this release reads no other version.`));
  }
  if (typeof value["build"] !== "string" || !BUILD.test(value["build"])) {
    problems.push(problem("/build", "runtime-matrix.build", "Write build as 64 lowercase hexadecimal characters."));
  }

  const paths = value["paths"];
  if (!Array.isArray(paths)) {
    problems.push(problem("/paths", "runtime-matrix.paths", "Write paths as a list."));
  } else {
    paths.forEach((entry, index) => problems.push(...pathProblems(entry, `/paths/${index}`)));
    if (problems.length === 0) {
      const seen = (paths as { path: string }[]).map((entry) => entry.path);
      if (new Set(seen).size !== seen.length) problems.push(problem("/paths", "runtime-matrix.duplicate-path", "List each path once; a path appears twice."));
      if (seen.join("\0") !== [...seen].sort(byCodePoint).join("\0")) {
        problems.push(problem("/paths", "runtime-matrix.order", "Sort paths by code point, so two equal runs serialize the same bytes."));
      }
    }
  }

  problems.push(...runtimeProblems(value["runtime"]));

  if (problems.length > 0) return { problems: ordered(problems) };
  return { matrix: value as unknown as RuntimeMatrix, problems: [] };
}

/** The matrix as JSON with a trailing line feed. Paths are sorted here as well, so equal matrices are byte-identical. */
export function serializeRuntimeMatrix(matrix: RuntimeMatrix): string {
  const paths = [...matrix.paths]
    .sort((a, b) => byCodePoint(a.path, b.path))
    .map((entry) => ({ path: entry.path, length: entry.length, normalization: entry.normalization }));
  return `${JSON.stringify(
    {
      version: RUNTIME_MATRIX_VERSION,
      build: matrix.build,
      paths,
      runtime: { node: matrix.runtime.node, platform: matrix.runtime.platform, arch: matrix.runtime.arch },
    },
    null,
    2,
  )}\n`;
}

/**
 * Compares two matrices' evidence — the whole-build hash and every path with its length and form — and returns one
 * difference per disagreement, sorted by path then code. The runtime and machine are deliberately not compared: two
 * runs prove compatibility exactly when they agree on what they wrote, whatever produced them.
 */
export function runtimeMatrixDifference(baseline: RuntimeMatrix, current: RuntimeMatrix): RuntimeMatrixDifference[] {
  const differences: RuntimeMatrixDifference[] = [];
  // The built folder is the source of a difference, so a path difference is located at that output file's first line.
  const at = (path: string) => (path === "" ? {} : { pos: { file: path, line: 1, column: 1, endLine: 1, endColumn: 1 } });
  if (baseline.build !== current.build) {
    differences.push({ path: "", code: "runtime-matrix.build", message: `The baseline hashes to ${baseline.build} and this run to ${current.build}.` });
  }
  const before = new Map(baseline.paths.map((entry) => [entry.path, entry]));
  const after = new Map(current.paths.map((entry) => [entry.path, entry]));
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort(byCodePoint)) {
    const first = before.get(path);
    const next = after.get(path);
    if (first === undefined) {
      differences.push({ path, code: "runtime-matrix.extra", message: `This run wrote "${path}", which the baseline did not.`, ...at(path) });
    } else if (next === undefined) {
      differences.push({ path, code: "runtime-matrix.missing", message: `The baseline wrote "${path}", which this run did not.`, ...at(path) });
    } else if (first.normalization !== next.normalization) {
      differences.push({ path, code: "runtime-matrix.normalization", message: `The baseline recorded "${path}" as ${first.normalization} and this run as ${next.normalization}.`, ...at(path) });
    } else if (first.length !== next.length) {
      differences.push({ path, code: "runtime-matrix.length", message: `The baseline records "${path}" as ${first.length} code points and this run as ${next.length}.`, ...at(path) });
    }
  }
  return differences;
}

/** Reads a matrix file, returning the text so the caller can report a parse problem against the file. */
export async function readRuntimeMatrix(file: string): Promise<string> {
  return readFile(file, "utf8");
}

/** One difference as one line a person can act on: its location, its code, and what differs. */
export function runtimeDifferenceLine(difference: RuntimeMatrixDifference): string {
  const where = difference.pos === undefined ? "the build hash" : `"${difference.pos.file}"`;
  return `${where}: ${difference.code}: ${difference.message}`;
}

/** One sentence a person can act on: the evidence this run observed, or the first difference from a baseline. */
export function runtimeMatrixMessage(matrix: RuntimeMatrix, differences?: readonly RuntimeMatrixDifference[]): string {
  if (differences === undefined) {
    return `ok: ${matrix.build} over ${matrix.paths.length} path${matrix.paths.length === 1 ? "" : "s"} on Node ${matrix.runtime.node}/${matrix.runtime.platform}`;
  }
  if (differences.length === 0) return "ok: the run matches the baseline on every path";
  const first = differences[0]!;
  return `${differences.length} difference${differences.length === 1 ? "" : "s"} from the baseline; first at ${first.path === "" ? "the build hash" : `"${first.path}"`}: ${first.message}`;
}
