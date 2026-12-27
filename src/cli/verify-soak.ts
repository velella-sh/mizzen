/**
 * `mizzen verify <dir> --soak <report>`: checks the candidate build on a real site against the version 1 soak report
 * from continuous builds. The folder must match its own manifest, every soak scenario must be passed or skipped, and
 * the report's reference digest and each passed scenario's digest must equal the folder's soak digest.
 *
 * Failures print as `file:line:column  code: message` with stable `stability-candidate.*` codes; a soak report whose
 * shape is wrong exits 2 and keeps its positioned `soak.*` codes. Reads no clock and writes nothing.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  SoakReport,
  SoakScenario,
  SourcePos,
  StabilityCandidateFinding,
  StabilityCandidateProblem,
} from "../contracts/index.ts";
import { MANIFEST_PATH } from "../outputs/build-hash.ts";
import { parseSoakReport } from "../soak/report.ts";
import { outputDigest, type OutputDigest } from "../soak/run.ts";
import { JsonPositionError, parseJsonWithPositions, type JsonNode } from "../surface/json-pos.ts";
import { verify, verifyMessage, type VerifyResult } from "./verify.ts";

/** What a candidate check may print. */
export interface StabilityCandidateIo {
  readonly log: (message: string) => void;
  readonly error: (message: string) => void;
}

/** The result of reading a soak report for the candidate check: the report or every positioned shape problem. */
export interface StabilityCandidateRead {
  readonly report?: SoakReport;
  readonly problems: readonly StabilityCandidateProblem[];
  readonly posOf: (pointer: string) => SourcePos | undefined;
}

/** A source position at the start of a relative path. */
function pointAt(file: string): SourcePos {
  const normalized = file.split("\\").join("/");
  return { file: normalized, line: 1, column: 1, endLine: 1, endColumn: 1 };
}

/** Decodes one JSON Pointer segment (`~1` is `/`, `~0` is `~`). */
function segmentOf(part: string): string {
  return part.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** The line and column of the key or value at `pointer`, falling back to the nearest ancestor and then the root. */
function pointerPosition(root: JsonNode, pointer: string): SourcePos | undefined {
  const parts = pointer.split("/").slice(1).map(segmentOf);
  let node: JsonNode | undefined = root;
  let resolved: JsonNode = root;
  let hasKey = false;
  for (const part of parts) {
    if (node === undefined) break;
    const child: JsonNode | undefined = node.members?.get(part) ?? (/^\d+$/.test(part) ? node.items?.[Number(part)] : undefined);
    if (child === undefined) break;
    node = child;
    resolved = child;
    hasKey = child.keySpan !== undefined;
  }
  return hasKey ? resolved.keySpan : resolved.span;
}

/** Reads a soak report with line and column positions; output, backend, version, and shape problems keep soak codes. */
export function readStabilityCandidate(text: string, file: string): StabilityCandidateRead {
  let root: JsonNode;
  try {
    root = parseJsonWithPositions(text, file, true);
  } catch (error) {
    if (!(error instanceof JsonPositionError)) throw error;
    return {
      problems: [{ path: "", code: "stability-candidate.json", message: `The soak report is not valid JSON: ${error.message}`, pos: error.pos }],
      posOf: () => undefined,
    };
  }
  const posOf = (pointer: string): SourcePos | undefined => pointerPosition(root, pointer);
  const parsed = parseSoakReport(root.value);
  if (parsed.report === undefined) {
    return {
      problems: parsed.problems.map((problem) => ({ ...problem, pos: posOf(problem.path) ?? root.span })),
      posOf,
    };
  }
  return { report: parsed.report, problems: [], posOf };
}

/** One finding for a built folder that does not match its own manifest. */
function verifyFinding(result: VerifyResult): StabilityCandidateFinding {
  const failure = result.failure;
  if (failure === undefined) return { code: "stability-candidate.folder", message: `"${result.dir}" could not be verified.`, pos: pointAt(".") };
  const message = verifyMessage(result);
  if (failure.kind === "folder") return { code: "stability-candidate.folder", message, pos: pointAt(".") };
  if (failure.kind === "manifest" || failure.kind === "record" || failure.kind === "malformed") {
    return { code: "stability-candidate.manifest", message, pos: pointAt(MANIFEST_PATH) };
  }
  if (failure.kind === "unsupported" || failure.kind === "file") {
    return { code: "stability-candidate.file", message, pos: pointAt(failure.path) };
  }
  return { code: "stability-candidate.hash", message, pos: pointAt(".") };
}

/** The detail of a failed scenario: the leaks it names, or the wrong bytes it wrote. */
function scenarioDetail(scenario: SoakScenario): string {
  const leaks = scenario.leaks?.map((leak) => `${leak.kind} ${leak.count}`).join(", ");
  return leaks === undefined || leaks === "" ? "it did not reproduce the reference output" : `it left ${leaks}`;
}

/** Finds every candidate failure: the built folder, failed P1 scenarios, and any unrecorded digest difference. */
export function checkStabilityCandidate(
  report: SoakReport,
  posOf: (pointer: string) => SourcePos | undefined,
  verified: VerifyResult,
  built?: OutputDigest,
): readonly StabilityCandidateFinding[] {
  const findings: StabilityCandidateFinding[] = [];
  if (!verified.ok) findings.push(verifyFinding(verified));
  const reportAt = pointAt(".mizzen/soak.json");
  if (verified.ok && built !== undefined && report.digest !== built.digest) {
    findings.push({
      code: "stability-candidate.digest",
      message: `The verified build has digest ${built.digest}, not the soak report's reference digest ${report.digest}; rerun the soak on this build.`,
      pos: posOf("/digest") ?? reportAt,
    });
  }
  report.scenarios.forEach((scenario, index) => {
    if (scenario.status === "failed") {
      findings.push({
        code: "stability-candidate.scenario",
        message: `The ${scenario.id} scenario failed as a P1 blocker: ${scenarioDetail(scenario)}.`,
        pos: scenario.pos ?? posOf(`/scenarios/${index}`) ?? reportAt,
      });
    } else if (scenario.status === "passed" && scenario.digest !== undefined && scenario.digest !== report.digest) {
      findings.push({
        code: "stability-candidate.scenario-digest",
        message: `The ${scenario.id} scenario reproduced ${scenario.digest}, not the report's reference digest ${report.digest}.`,
        pos: posOf(`/scenarios/${index}/digest`) ?? reportAt,
      });
    }
  });
  return findings.sort(
    (a, b) =>
      (a.pos.file < b.pos.file ? -1 : a.pos.file > b.pos.file ? 1 : 0) ||
      a.pos.line - b.pos.line ||
      a.pos.column - b.pos.column ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/** One finding as `file:line:column  code: message`. */
export function formatStabilityCandidateFinding(finding: StabilityCandidateFinding): string {
  const { pos } = finding;
  return `${pos.file}:${pos.line}:${pos.column}  ${finding.code}: ${finding.message}`;
}

/** One shape problem as `file:line:column  code pointer: message`. */
export function formatStabilityCandidateProblem(problem: StabilityCandidateProblem): string {
  const pointer = problem.path === "" ? "" : ` ${problem.path}`;
  return `${problem.pos.file}:${problem.pos.line}:${problem.pos.column}  ${problem.code}${pointer}: ${problem.message}`;
}

/** The summary line a passing candidate prints. */
function summary(report: SoakReport, verified: VerifyResult): string {
  const passed = report.scenarios.filter((scenario) => scenario.status === "passed").length;
  const skipped = report.scenarios.filter((scenario) => scenario.status === "skipped").length;
  return `ok: stability candidate: build ${verified.actual} matches soak reference ${report.digest} over ${report.scenarios.length} scenarios (${passed} passed, ${skipped} skipped)`;
}

/**
 * Runs `mizzen verify <dir> --soak <report>`: exit 0 when the folder is the candidate build every soak scenario
 * reproduced, 1 on any candidate finding, and 2 when the report cannot be read or is not the version 1 shape.
 */
export async function runStabilityCandidateVerification(root: string, reportPath: string, io: StabilityCandidateIo): Promise<number> {
  let text: string;
  try {
    text = await readFile(reportPath, "utf8");
  } catch (error) {
    io.error(`mizzen: cannot read the soak report ${reportPath}: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const read = readStabilityCandidate(text, reportPath);
  if (read.report === undefined) {
    for (const problem of read.problems) io.error(formatStabilityCandidateProblem(problem));
    return 2;
  }
  const verified = await verify({ dir: root });
  const built = verified.ok ? await outputDigest(resolve(root)) : undefined;
  const findings = checkStabilityCandidate(read.report, read.posOf, verified, built);
  if (findings.length > 0) {
    for (const finding of findings) io.error(formatStabilityCandidateFinding(finding));
    return 1;
  }
  io.log(summary(read.report, verified));
  return 0;
}
