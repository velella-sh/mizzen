/**
 * The Real-Profile Optimization runtime: it turns one build's measured stage and output times into a versioned
 * `BuildProfileReport`, reads a serialized profile back, reads a committed profile corpus, and compares a build with it.
 *
 * The values come from the build's own timers, never from a second read of the site. Stages are listed in canonical
 * order and outputs by name, so the report's shape is the same on every build; the milliseconds are a measurement and
 * differ between runs, which is why the corpus holds ceilings rather than byte-identical numbers. A comparison names
 * the corpus value it broke, at that value's own line and column, so a regression is actionable instead of a shrug.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BUILD_STAGE_ORDER } from "./stages.ts";
import type {
  BuildProfileBottleneck,
  BuildProfileOutput,
  BuildProfileOutputSize,
  BuildProfileParseResult,
  BuildProfileProblem,
  BuildProfileReport,
  BuildProfileStage,
  BuildProfileSubstage,
  BuildProfileSubstageId,
  BuildProfileWorkers,
  BuildStageId,
  ProfileCorpus,
  ProfileCorpusBudgets,
  ProfileCorpusParseResult,
  ProfileCorpusProblem,
} from "../contracts/index.ts";
import type { SourcePos } from "../contracts/source.ts";
import type { Diagnostic } from "../contracts/diagnostic.ts";
import { JsonPositionError, parseJsonWithPositions, type JsonNode } from "../surface/json-pos.ts";

/** Where `mizzen build --diagnose` writes the profile, relative to the site root. */
export const BUILD_PROFILE_PATH = ".mizzen/build-profile.json";

/** The model substages in canonical order, so two profiles name the same breakdown. */
export const BUILD_PROFILE_SUBSTAGE_ORDER: readonly BuildProfileSubstageId[] = [
  "model-build",
  "drift",
  "trust",
  "tools",
  "render-settings",
  "social",
  "other",
];

/** The facts one build hands to {@link buildProfileReport}; every value is already measured by the build. */
export interface BuildProfileFacts {
  readonly cached: boolean;
  readonly totalMs: number;
  readonly writeMs: number;
  /** One measured time per stage, in milliseconds; a stage that did not run is `0`. */
  readonly stageMs: Readonly<Record<BuildStageId, number>>;
  /** One measured time per model substage; absent from callers that only measure the eight stages. */
  readonly substageMs?: Readonly<Record<BuildProfileSubstageId, number>>;
  /** Every output that ran, with the wall time it spent, not counting the page renders it asked for. */
  readonly outputMs: readonly { readonly name: string; readonly ms: number; readonly files?: number; readonly bytes?: number }[];
  readonly pages: number;
  readonly renderedPages: number;
  readonly cachedPages: number;
  /** Total files written by the build, and their total bytes; absent from callers that do not measure sizes. */
  readonly files?: number;
  readonly bytes?: number;
  /** The render pool's setup and wait times, when the build used worker threads. */
  readonly workers?: BuildProfileWorkers | undefined;
}

/** Whole milliseconds, never negative, so a clock that moved backwards still serializes a readable value. */
function roundMs(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/** Sorts by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The three largest measured costs, highest first, then by kind and id; a zero-cost entry is not a bottleneck. */
function bottlenecksOf(stageMs: Readonly<Record<BuildStageId, number>>, outputs: readonly BuildProfileOutput[], totalMs: number): BuildProfileBottleneck[] {
  const all: Omit<BuildProfileBottleneck, "share">[] = [
    ...BUILD_STAGE_ORDER.map((id) => ({ kind: "stage" as const, id, ms: roundMs(stageMs[id]) })),
    ...outputs.map((output) => ({ kind: "output" as const, id: output.name, ms: output.ms })),
  ];
  return all
    .filter((entry) => entry.ms > 0)
    .sort((a, b) => b.ms - a.ms || byCodePoint(a.kind, b.kind) || byCodePoint(a.id, b.id))
    .slice(0, 3)
    .map((entry) => ({ ...entry, share: totalMs === 0 ? 0 : Math.round((entry.ms / totalMs) * 1000) / 1000 }));
}

/**
 * The profile for one build: every stage in canonical order, every output by name, and the three largest costs. A
 * whole-build cache hit ran only the config stage, so its other stages are `0` and it lists no output.
 */
export function buildProfileReport(facts: BuildProfileFacts): BuildProfileReport {
  const stages: BuildProfileStage[] = BUILD_STAGE_ORDER.map((id) => ({ id, ms: roundMs(facts.stageMs[id]) }));
  const substages: BuildProfileSubstage[] | undefined =
    facts.substageMs === undefined
      ? undefined
      : BUILD_PROFILE_SUBSTAGE_ORDER.map((id) => ({ id, ms: roundMs(facts.substageMs![id]) }));
  const outputs: BuildProfileOutput[] = [...facts.outputMs]
    .map((output) => ({
      name: output.name,
      ms: roundMs(output.ms),
      ...(output.files === undefined ? {} : { files: roundMs(output.files) }),
      ...(output.bytes === undefined ? {} : { bytes: roundMs(output.bytes) }),
    }))
    .sort((a, b) => byCodePoint(a.name, b.name));
  const largestOutputs: BuildProfileOutputSize[] = outputs
    .filter((output): output is typeof output & { readonly files: number; readonly bytes: number } => output.files !== undefined && output.bytes !== undefined)
    .map((output) => ({ name: output.name, files: output.files, bytes: output.bytes }))
    .sort((a, b) => b.bytes - a.bytes || b.files - a.files || byCodePoint(a.name, b.name))
    .slice(0, 3);
  const totalMs = roundMs(facts.totalMs);
  const sized = facts.files !== undefined || facts.bytes !== undefined || outputs.some((output) => output.files !== undefined || output.bytes !== undefined);
  return {
    version: 1,
    cached: facts.cached,
    totalMs,
    writeMs: roundMs(facts.writeMs),
    stages,
    ...(substages === undefined ? {} : { substages }),
    outputs,
    bottlenecks: bottlenecksOf(facts.stageMs, outputs, totalMs),
    ...(facts.files === undefined ? {} : { files: roundMs(facts.files) }),
    ...(facts.bytes === undefined ? {} : { bytes: roundMs(facts.bytes) }),
    ...(sized ? { largestOutputs } : {}),
    counts: {
      pages: roundMs(facts.pages),
      renderedPages: roundMs(facts.renderedPages),
      cachedPages: roundMs(facts.cachedPages),
    },
    ...(facts.workers === undefined
      ? {}
      : {
          workers: {
            count: facts.workers.count,
            spawnMs: roundMs(facts.workers.spawnMs),
            transferMs: roundMs(facts.workers.transferMs),
            initMs: roundMs(facts.workers.initMs),
            renderWaitMs: roundMs(facts.workers.renderWaitMs),
          },
        }),
  };
}

/**
 * The report as JSON with a trailing newline. Stages are written in canonical order, outputs by name, and the counts in
 * one order, so the report's shape is byte-identical between two builds of the same site; the measured milliseconds are
 * the only values that differ.
 */
export function serializeBuildProfileReport(report: BuildProfileReport): string {
  const byStage = new Map(report.stages.map((stage) => [stage.id, stage]));
  const stages = BUILD_STAGE_ORDER.map((id) => byStage.get(id)).filter((stage): stage is BuildProfileStage => stage !== undefined);
  const bySubstage = new Map((report.substages ?? []).map((substage) => [substage.id, substage]));
  const substages = BUILD_PROFILE_SUBSTAGE_ORDER.map((id) => bySubstage.get(id)).filter(
    (substage): substage is BuildProfileSubstage => substage !== undefined,
  );
  const outputs = [...report.outputs]
    .sort((a, b) => byCodePoint(a.name, b.name))
    .map((output) => ({
      name: output.name,
      ms: output.ms,
      ...(output.files === undefined ? {} : { files: output.files }),
      ...(output.bytes === undefined ? {} : { bytes: output.bytes }),
    }));
  const largestOutputs = report.largestOutputs?.map((output) => ({ name: output.name, files: output.files, bytes: output.bytes }));
  return `${JSON.stringify(
    {
      version: report.version,
      cached: report.cached,
      totalMs: report.totalMs,
      writeMs: report.writeMs,
      stages: stages.map((stage) => ({ id: stage.id, ms: stage.ms })),
      ...(report.substages === undefined ? {} : { substages: substages.map((substage) => ({ id: substage.id, ms: substage.ms })) }),
      outputs,
      bottlenecks: report.bottlenecks.map((entry) => ({ kind: entry.kind, id: entry.id, ms: entry.ms, share: entry.share })),
      ...(report.files === undefined ? {} : { files: report.files }),
      ...(report.bytes === undefined ? {} : { bytes: report.bytes }),
      ...(largestOutputs === undefined ? {} : { largestOutputs }),
      counts: { pages: report.counts.pages, renderedPages: report.counts.renderedPages, cachedPages: report.counts.cachedPages },
      ...(report.workers === undefined
        ? {}
        : {
            workers: {
              count: report.workers.count,
              spawnMs: report.workers.spawnMs,
              transferMs: report.workers.transferMs,
              initMs: report.workers.initMs,
              renderWaitMs: report.workers.renderWaitMs,
            },
          }),
    },
    null,
    2,
  )}\n`;
}

const REPORT_KEYS = ["version", "cached", "totalMs", "writeMs", "stages", "substages", "outputs", "bottlenecks", "files", "bytes", "largestOutputs", "counts", "workers"] as const;
const STAGE_KEYS = ["id", "ms"] as const;
const SUBSTAGE_KEYS = ["id", "ms"] as const;
const OUTPUT_KEYS = ["name", "ms", "files", "bytes"] as const;
const LARGEST_OUTPUT_KEYS = ["name", "files", "bytes"] as const;
const BOTTLENECK_KEYS = ["kind", "id", "ms", "share"] as const;
const COUNT_KEYS = ["pages", "renderedPages", "cachedPages"] as const;
const WORKER_KEYS = ["count", "spawnMs", "transferMs", "initMs", "renderWaitMs"] as const;
const BOTTLENECK_KINDS: ReadonlySet<string> = new Set(["stage", "output"]);
const STAGE_IDS: ReadonlySet<string> = new Set(BUILD_STAGE_ORDER);
const SUBSTAGE_IDS: ReadonlySet<string> = new Set(BUILD_PROFILE_SUBSTAGE_ORDER);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWhole(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

function problem(path: string, code: string, message: string): BuildProfileProblem {
  return { path, code, message };
}

function unknownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string, owner: string): BuildProfileProblem[] {
  const problems: BuildProfileProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) problems.push(problem(`${path}/${key}`, "build-profile.unknown-key", `${owner} names no field \`${key}\` in version 1.`));
  }
  return problems;
}

/** Validates one `{ id, ms }` stage at `/stages/<i>`. */
function stageProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.stage", "Write every stage as { id, ms }.")];
  const problems = unknownKeys(value, STAGE_KEYS, path, "A stage");
  if (typeof value["id"] !== "string" || !STAGE_IDS.has(value["id"])) {
    problems.push(problem(`${path}/id`, "build-profile.stage", `Write id as one of ${BUILD_STAGE_ORDER.join(", ")}.`));
  }
  if (!isWhole(value["ms"])) problems.push(problem(`${path}/ms`, "build-profile.stage", "Write ms as a whole number of at least 0."));
  return problems;
}

/** Validates one `{ id, ms }` model substage at `/substages/<i>`. */
function substageProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.substage", "Write every substage as { id, ms }.")];
  const problems = unknownKeys(value, SUBSTAGE_KEYS, path, "A substage");
  if (typeof value["id"] !== "string" || !SUBSTAGE_IDS.has(value["id"])) {
    problems.push(problem(`${path}/id`, "build-profile.substage", `Write id as one of ${BUILD_PROFILE_SUBSTAGE_ORDER.join(", ")}.`));
  }
  if (!isWhole(value["ms"])) problems.push(problem(`${path}/ms`, "build-profile.substage", "Write ms as a whole number of at least 0."));
  return problems;
}

/** Validates one `{ name, ms, files?, bytes? }` output at `/outputs/<i>`. */
function outputProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.output", "Write every output as { name, ms }.")];
  const problems = unknownKeys(value, OUTPUT_KEYS, path, "An output");
  if (typeof value["name"] !== "string" || value["name"] === "") {
    problems.push(problem(`${path}/name`, "build-profile.output", "Give every output a non-empty name."));
  }
  if (!isWhole(value["ms"])) problems.push(problem(`${path}/ms`, "build-profile.output", "Write ms as a whole number of at least 0."));
  if (value["files"] !== undefined && !isWhole(value["files"])) {
    problems.push(problem(`${path}/files`, "build-profile.output", "Write files as a whole number of at least 0."));
  }
  if (value["bytes"] !== undefined && !isWhole(value["bytes"])) {
    problems.push(problem(`${path}/bytes`, "build-profile.output", "Write bytes as a whole number of at least 0."));
  }
  return problems;
}

/** Validates one `{ name, files, bytes }` entry of `/largestOutputs/<i>`. */
function largestOutputProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.output", "Write every largest output as { name, files, bytes }.")];
  const problems = unknownKeys(value, LARGEST_OUTPUT_KEYS, path, "A largest output");
  if (typeof value["name"] !== "string" || value["name"] === "") {
    problems.push(problem(`${path}/name`, "build-profile.output", "Give every largest output a non-empty name."));
  }
  if (!isWhole(value["files"])) problems.push(problem(`${path}/files`, "build-profile.output", "Write files as a whole number of at least 0."));
  if (!isWhole(value["bytes"])) problems.push(problem(`${path}/bytes`, "build-profile.output", "Write bytes as a whole number of at least 0."));
  return problems;
}

/** Validates one `{ kind, id, ms, share }` bottleneck at `/bottlenecks/<i>`. */
function bottleneckProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.bottleneck", "Write every bottleneck as { kind, id, ms, share }.")];
  const problems = unknownKeys(value, BOTTLENECK_KEYS, path, "A bottleneck");
  if (typeof value["kind"] !== "string" || !BOTTLENECK_KINDS.has(value["kind"])) {
    problems.push(problem(`${path}/kind`, "build-profile.bottleneck", "Write kind as stage or output."));
  }
  if (typeof value["id"] !== "string" || value["id"] === "") {
    problems.push(problem(`${path}/id`, "build-profile.bottleneck", "Give every bottleneck a stage id or an output name."));
  }
  if (!isWhole(value["ms"])) problems.push(problem(`${path}/ms`, "build-profile.bottleneck", "Write ms as a whole number of at least 0."));
  if (typeof value["share"] !== "number" || !Number.isFinite(value["share"]) || value["share"] < 0 || value["share"] > 1) {
    problems.push(problem(`${path}/share`, "build-profile.bottleneck", "Write share as a number from 0 to 1."));
  }
  return problems;
}

/** Validates the counts object at `/counts`. */
function countsProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.counts", "Write counts as { pages, renderedPages, cachedPages }.")];
  const problems = unknownKeys(value, COUNT_KEYS, path, "The counts object");
  for (const key of COUNT_KEYS) {
    if (!isWhole(value[key])) problems.push(problem(`${path}/${key}`, "build-profile.counts", `Write ${key} as a whole number of at least 0.`));
  }
  return problems;
}

/** Validates the optional workers object at `/workers`. */
function workersProblems(value: unknown, path: string): BuildProfileProblem[] {
  if (!isRecord(value)) return [problem(path, "build-profile.workers", "Write workers as { count, spawnMs, transferMs, initMs, renderWaitMs }.")];
  const problems = unknownKeys(value, WORKER_KEYS, path, "The workers object");
  if (!isWhole(value["count"], 1)) problems.push(problem(`${path}/count`, "build-profile.workers", "Write count as a whole number of at least 1."));
  for (const key of ["spawnMs", "transferMs", "initMs", "renderWaitMs"] as const) {
    if (!isWhole(value[key])) problems.push(problem(`${path}/${key}`, "build-profile.workers", `Write ${key} as a whole number of at least 0.`));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function ordered<T extends { readonly path: string; readonly code: string; readonly message: string }>(problems: readonly T[]): T[] {
  return [...problems].sort(
    (a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message),
  );
}

/**
 * Reads a serialized profile and rejects anything this version does not name: an unknown top-level key, a wrong version,
 * a wrong type, a stage out of canonical order, an output out of name order, a fourth bottleneck, or a negative or
 * fractional millisecond. Every problem is reported before deciding, and a shape problem stops the report.
 */
export function parseBuildProfileReport(value: unknown): BuildProfileParseResult {
  if (!isRecord(value)) return { problems: [problem("", "build-profile.type", "Supply the profile as a JSON object.")] };

  const problems: BuildProfileProblem[] = unknownKeys(value, REPORT_KEYS, "", "The profile");
  if (value["version"] !== 1) problems.push(problem("/version", "build-profile.version", "Set version to 1; this release reads no other version."));
  if (typeof value["cached"] !== "boolean") problems.push(problem("/cached", "build-profile.type", "Write cached as true or false."));
  if (!isWhole(value["totalMs"])) problems.push(problem("/totalMs", "build-profile.type", "Write totalMs as a whole number of at least 0."));
  if (!isWhole(value["writeMs"])) problems.push(problem("/writeMs", "build-profile.type", "Write writeMs as a whole number of at least 0."));

  const stages = value["stages"];
  if (!Array.isArray(stages)) {
    problems.push(problem("/stages", "build-profile.type", "Write stages as a list."));
  } else {
    stages.forEach((stage, index) => problems.push(...stageProblems(stage, `/stages/${index}`)));
    if (stages.length === BUILD_STAGE_ORDER.length) {
      const ids = stages.map((stage) => (isRecord(stage) ? stage["id"] : undefined));
      if (ids.some((id, index) => id !== BUILD_STAGE_ORDER[index])) {
        problems.push(problem("/stages", "build-profile.stage", `List the eight stages in this order: ${BUILD_STAGE_ORDER.join(", ")}.`));
      }
    } else {
      problems.push(problem("/stages", "build-profile.stage", `List exactly ${BUILD_STAGE_ORDER.length} stages, one per id.`));
    }
  }

  const outputs = value["outputs"];
  if (!Array.isArray(outputs)) {
    problems.push(problem("/outputs", "build-profile.type", "Write outputs as a list."));
  } else {
    outputs.forEach((output, index) => problems.push(...outputProblems(output, `/outputs/${index}`)));
    const names = outputs.map((output) => (isRecord(output) ? output["name"] : undefined));
    if (names.every((name): name is string => typeof name === "string") && names.some((name, index) => index > 0 && byCodePoint(names[index - 1]!, name) >= 0)) {
      problems.push(problem("/outputs", "build-profile.unsorted", "List outputs once each, ascending by name."));
    }
  }

  const substages = value["substages"];
  if (substages !== undefined) {
    if (!Array.isArray(substages)) {
      problems.push(problem("/substages", "build-profile.type", "Write substages as a list."));
    } else {
      substages.forEach((substage, index) => problems.push(...substageProblems(substage, `/substages/${index}`)));
      if (substages.length === BUILD_PROFILE_SUBSTAGE_ORDER.length) {
        const ids = substages.map((substage) => (isRecord(substage) ? substage["id"] : undefined));
        if (ids.some((id, index) => id !== BUILD_PROFILE_SUBSTAGE_ORDER[index])) {
          problems.push(problem("/substages", "build-profile.substage", `List the model substages in this order: ${BUILD_PROFILE_SUBSTAGE_ORDER.join(", ")}.`));
        }
      } else {
        problems.push(problem("/substages", "build-profile.substage", `List exactly ${BUILD_PROFILE_SUBSTAGE_ORDER.length} model substages, one per id.`));
      }
    }
  }

  const bottlenecks = value["bottlenecks"];
  if (!Array.isArray(bottlenecks)) {
    problems.push(problem("/bottlenecks", "build-profile.type", "Write bottlenecks as a list."));
  } else if (bottlenecks.length > 3) {
    problems.push(problem("/bottlenecks", "build-profile.bottleneck", "Name at most three bottlenecks."));
  } else {
    bottlenecks.forEach((entry, index) => problems.push(...bottleneckProblems(entry, `/bottlenecks/${index}`)));
    const sizes = bottlenecks.map((entry) => (isRecord(entry) ? entry["ms"] : undefined));
    if (sizes.every(isWhole) && sizes.some((size, index) => index > 0 && (sizes[index - 1] as number) < (size as number))) {
      problems.push(problem("/bottlenecks", "build-profile.unsorted", "Order bottlenecks from the largest cost to the smallest."));
    }
  }

  if (value["files"] !== undefined && !isWhole(value["files"])) {
    problems.push(problem("/files", "build-profile.type", "Write files as a whole number of at least 0."));
  }
  if (value["bytes"] !== undefined && !isWhole(value["bytes"])) {
    problems.push(problem("/bytes", "build-profile.type", "Write bytes as a whole number of at least 0."));
  }
  const largestOutputs = value["largestOutputs"];
  if (largestOutputs !== undefined) {
    if (!Array.isArray(largestOutputs)) {
      problems.push(problem("/largestOutputs", "build-profile.type", "Write largestOutputs as a list."));
    } else {
      if (largestOutputs.length > 3) problems.push(problem("/largestOutputs", "build-profile.output", "Name at most three largest outputs."));
      largestOutputs.forEach((output, index) => problems.push(...largestOutputProblems(output, `/largestOutputs/${index}`)));
      const sized = largestOutputs.map((output) =>
        isRecord(output) && typeof output["name"] === "string" && isWhole(output["files"]) && isWhole(output["bytes"])
          ? { name: output["name"], files: output["files"], bytes: output["bytes"] }
          : undefined,
      );
      if (sized.every((output): output is { name: string; files: number; bytes: number } => output !== undefined)) {
        const order = (a: { files: number; bytes: number; name: string }, b: { files: number; bytes: number; name: string }): number =>
          a.bytes !== b.bytes ? b.bytes - a.bytes : a.files !== b.files ? b.files - a.files : byCodePoint(a.name, b.name);
        const names = sized.map((output) => output.name);
        if (new Set(names).size !== names.length || sized.some((output, index) => index > 0 && order(sized[index - 1]!, output) >= 0)) {
          problems.push(problem("/largestOutputs", "build-profile.unsorted", "List largest outputs once each, by bytes and files descending, then name ascending."));
        }
      }
    }
  }

  problems.push(...countsProblems(value["counts"], "/counts"));
  if (value["workers"] !== undefined) problems.push(...workersProblems(value["workers"], "/workers"));

  if (problems.length > 0) return { problems: ordered(problems) };
  return { report: value as unknown as BuildProfileReport, problems: [] };
}

const CORPUS_KEYS = ["version", "format", "site", "pages", "budgets"] as const;
const BUDGET_KEYS = ["totalMs", "stages", "outputs", "writeMs", "files", "bytes", "outputFiles", "outputBytes"] as const;

/** The node a JSON Pointer names, or undefined when the pointer does not resolve. */
function nodeAt(root: JsonNode, pointer: string): JsonNode | undefined {
  let node: JsonNode | undefined = root;
  for (const raw of pointer === "" ? [] : pointer.split("/").slice(1)) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (node?.members !== undefined) node = node.members.get(key);
    else if (node?.items !== undefined && /^\d+$/.test(key)) node = node.items[Number(key)];
    else return undefined;
  }
  return node;
}

/** A corpus problem at a JSON Pointer, positioned at the value's key when the tree has one. */
function corpusProblem(root: JsonNode | undefined, path: string, code: string, message: string): ProfileCorpusProblem {
  const node = root === undefined ? undefined : nodeAt(root, path);
  const pos = node === undefined ? undefined : (node.keySpan ?? node.span);
  return { path, code, message, ...(pos === undefined ? {} : { pos }) };
}

/** Reads a budget value at `path`, requiring a whole number of at least 0. */
function budgetValue(root: JsonNode | undefined, path: string, label: string, problems: ProfileCorpusProblem[]): number | undefined {
  const node = root === undefined ? undefined : nodeAt(root, path);
  if (node !== undefined && isWhole(node.value)) return node.value;
  problems.push(corpusProblem(root, path, "profile-corpus.budget", `Write ${label} as a whole number of at least 0.`));
  return undefined;
}

/** Reads an optional budget value at `path`; an absent path contributes nothing. */
function optionalBudgetValue(root: JsonNode | undefined, path: string, label: string, problems: ProfileCorpusProblem[]): number | undefined {
  const node = root === undefined ? undefined : nodeAt(root, path);
  if (node === undefined) return undefined;
  if (isWhole(node.value)) return node.value;
  problems.push(corpusProblem(root, path, "profile-corpus.budget", `Write ${label} as a whole number of at least 0.`));
  return undefined;
}

/** Reads an optional map of per-output ceilings at `path`, refusing malformed or empty names. */
function optionalOutputBudgets(
  root: JsonNode,
  path: string,
  label: string,
  problems: ProfileCorpusProblem[],
): Readonly<Record<string, number>> | undefined {
  const node = nodeAt(root, path);
  if (node === undefined) return undefined;
  if (!isRecord(node.value)) {
    problems.push(corpusProblem(root, path, "profile-corpus.budget", `Write ${label} as an object from output name to ceiling.`));
    return undefined;
  }
  const found: Record<string, number> = {};
  for (const name of Object.keys(node.value)) {
    if (name === "") {
      problems.push(corpusProblem(root, path, "profile-corpus.budget", `${label} needs a non-empty output name.`));
      continue;
    }
    const value = budgetValue(root, `${path}/${name}`, `the ${name} output's ceiling`, problems);
    if (value !== undefined) found[name] = value;
  }
  return Object.keys(found).length === Object.keys(node.value).length ? found : undefined;
}

/** Reads the eight stage budgets, refusing an unknown or missing stage id. */
function stageBudgets(root: JsonNode, problems: ProfileCorpusProblem[]): Readonly<Record<BuildStageId, number>> | undefined {
  const node = nodeAt(root, "/budgets/stages");
  if (node === undefined || !isRecord(node.value)) {
    problems.push(corpusProblem(root, "/budgets/stages", "profile-corpus.budget", "Write budgets.stages as an object with one ceiling per stage."));
    return undefined;
  }
  const found: Partial<Record<BuildStageId, number>> = {};
  for (const key of Object.keys(node.value)) {
    if (!STAGE_IDS.has(key)) {
      problems.push(corpusProblem(root, `/budgets/stages/${key}`, "profile-corpus.stage", `Remove \`${key}\`; version 1 names no such stage.`));
    }
  }
  for (const id of BUILD_STAGE_ORDER) {
    const value = budgetValue(root, `/budgets/stages/${id}`, `the ${id} stage's ceiling`, problems);
    if (value !== undefined) found[id] = value;
  }
  return Object.keys(found).length === BUILD_STAGE_ORDER.length ? (found as Record<BuildStageId, number>) : undefined;
}

/** Reads the per-output budgets, refusing a negative, fractional, or unnamed ceiling. */
function outputBudgets(root: JsonNode, problems: ProfileCorpusProblem[]): Readonly<Record<string, number>> | undefined {
  const node = nodeAt(root, "/budgets/outputs");
  if (node === undefined || !isRecord(node.value)) {
    problems.push(corpusProblem(root, "/budgets/outputs", "profile-corpus.budget", "Write budgets.outputs as an object from output name to ceiling."));
    return undefined;
  }
  const found: Record<string, number> = {};
  for (const name of Object.keys(node.value)) {
    const value = budgetValue(root, `/budgets/outputs/${name}`, `the ${name} output's ceiling`, problems);
    if (value !== undefined) found[name] = value;
  }
  return Object.keys(found).length === Object.keys(node.value).length ? found : undefined;
}

/**
 * Reads a committed profile corpus. The document must be a JSON object with version 1, the format, a site, a page
 * count, and a budget for every one of the eight stages; an unknown key, stage, or a malformed ceiling is refused with
 * the position of the offending value, so a contributor can fix the exact line.
 */
export function readProfileCorpus(text: string, file: string): ProfileCorpusParseResult & { readonly posOf: (pointer: string) => SourcePos | undefined } {
  let root: JsonNode;
  try {
    root = parseJsonWithPositions(text, file, true);
  } catch (error) {
    const pos = error instanceof JsonPositionError ? error.pos : undefined;
    return {
      problems: [{ path: "", code: "profile-corpus.json", message: error instanceof Error ? error.message : String(error), ...(pos === undefined ? {} : { pos }) }],
      posOf: () => undefined,
    };
  }
  const posOf = (pointer: string): SourcePos | undefined => {
    const node = nodeAt(root, pointer);
    return node === undefined ? undefined : (node.keySpan ?? node.span);
  };
  const value = root.value;
  if (!isRecord(value)) {
    return { problems: [corpusProblem(root, "", "profile-corpus.type", "Supply the corpus as a JSON object.")], posOf };
  }

  const problems: ProfileCorpusProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(CORPUS_KEYS as readonly string[]).includes(key)) {
      problems.push(corpusProblem(root, `/${key}`, "profile-corpus.unknown-key", `Remove \`${key}\`; version 1 names no such field.`));
    }
  }
  if (value["version"] !== 1) problems.push(corpusProblem(root, "/version", "profile-corpus.version", "Set version to 1; this release reads no other version."));
  if (value["format"] !== "mizzen-profile-corpus") {
    problems.push(corpusProblem(root, "/format", "profile-corpus.format", "Set format to \"mizzen-profile-corpus\"."));
  }
  if (typeof value["site"] !== "string" || value["site"] === "") {
    problems.push(corpusProblem(root, "/site", "profile-corpus.site", "Name the fixture the profile was recorded from."));
  }
  if (!isWhole(value["pages"])) problems.push(corpusProblem(root, "/pages", "profile-corpus.pages", "Write pages as a whole number of at least 0."));

  const budgetsNode = nodeAt(root, "/budgets");
  let budgets: ProfileCorpusBudgets | undefined;
  if (budgetsNode === undefined || !isRecord(budgetsNode.value)) {
    problems.push(corpusProblem(root, "/budgets", "profile-corpus.budget", "Write budgets as { totalMs, stages, outputs }."));
  } else {
    for (const key of Object.keys(budgetsNode.value)) {
      if (!(BUDGET_KEYS as readonly string[]).includes(key)) {
        problems.push(corpusProblem(root, `/budgets/${key}`, "profile-corpus.unknown-key", `Remove \`${key}\`; a budget names only ${BUDGET_KEYS.join(", ")}.`));
      }
    }
    const totalMs = budgetValue(root, "/budgets/totalMs", "the whole build's ceiling", problems);
    const stages = stageBudgets(root, problems);
    const outputs = outputBudgets(root, problems);
    const writeMs = optionalBudgetValue(root, "/budgets/writeMs", "the write ceiling", problems);
    const files = optionalBudgetValue(root, "/budgets/files", "the total file-count ceiling", problems);
    const bytes = optionalBudgetValue(root, "/budgets/bytes", "the total byte ceiling", problems);
    const outputFiles = optionalOutputBudgets(root, "/budgets/outputFiles", "the per-output file-count ceilings", problems);
    const outputBytes = optionalOutputBudgets(root, "/budgets/outputBytes", "the per-output byte ceilings", problems);
    if (totalMs !== undefined && stages !== undefined && outputs !== undefined) {
      budgets = {
        totalMs,
        stages,
        outputs,
        ...(writeMs === undefined ? {} : { writeMs }),
        ...(files === undefined ? {} : { files }),
        ...(bytes === undefined ? {} : { bytes }),
        ...(outputFiles === undefined ? {} : { outputFiles }),
        ...(outputBytes === undefined ? {} : { outputBytes }),
      };
    }
  }

  if (problems.length > 0 || budgets === undefined) return { problems: ordered(problems), posOf };
  return {
    corpus: {
      version: 1,
      format: "mizzen-profile-corpus",
      site: value["site"] as string,
      pages: value["pages"] as number,
      budgets,
    },
    problems: [],
    posOf,
  };
}

/**
 * Compares one measured profile with its corpus. A stage, a recorded output, or the whole build over its ceiling is a
 * `profile.regressed` finding at that ceiling's own line; a recorded output this build did not run and a different page
 * count are findings too. An output the build ran without a ceiling is left alone, so a corpus names only the costs it
 * records. A cache hit measured no stage, so it is refused with `profile.cached` instead of reporting every output
 * missing.
 */
export function compareProfileReport(
  report: BuildProfileReport,
  corpus: ProfileCorpus,
  posOf: (pointer: string) => SourcePos | undefined = () => undefined,
): ProfileCorpusProblem[] {
  const find = (path: string, code: string, message: string): ProfileCorpusProblem => {
    const pos = posOf(path);
    return { path, code, message, ...(pos === undefined ? {} : { pos }) };
  };
  if (report.cached) {
    return [find("/", "profile.cached", "A cache hit measured no stage or output; build once without the cache to compare this corpus.")];
  }

  const problems: ProfileCorpusProblem[] = [];
  for (const stage of report.stages) {
    const budget = corpus.budgets.stages[stage.id];
    if (stage.ms > budget) {
      problems.push(find(`/budgets/stages/${stage.id}`, "profile.regressed", `The ${stage.id} stage took ${stage.ms} ms; the corpus allows ${budget} ms.`));
    }
  }
  for (const output of report.outputs) {
    const budget = corpus.budgets.outputs[output.name];
    if (budget !== undefined && output.ms > budget) {
      problems.push(find(`/budgets/outputs/${output.name}`, "profile.regressed", `The ${output.name} output took ${output.ms} ms; the corpus allows ${budget} ms.`));
    }
    const filesBudget = corpus.budgets.outputFiles?.[output.name];
    if (filesBudget !== undefined && output.files !== undefined && output.files > filesBudget) {
      problems.push(find(`/budgets/outputFiles/${output.name}`, "profile.regressed", `The ${output.name} output wrote ${output.files} files; the corpus allows ${filesBudget}.`));
    }
    const bytesBudget = corpus.budgets.outputBytes?.[output.name];
    if (bytesBudget !== undefined && output.bytes !== undefined && output.bytes > bytesBudget) {
      problems.push(find(`/budgets/outputBytes/${output.name}`, "profile.regressed", `The ${output.name} output wrote ${output.bytes} bytes; the corpus allows ${bytesBudget}.`));
    }
  }
  const measured = new Set(report.outputs.map((output) => output.name));
  for (const [path, budgets] of [
    ["/budgets/outputs", corpus.budgets.outputs],
    ["/budgets/outputFiles", corpus.budgets.outputFiles ?? {}],
    ["/budgets/outputBytes", corpus.budgets.outputBytes ?? {}],
  ] as const) {
    for (const name of Object.keys(budgets)) {
      if (!measured.has(name)) {
        problems.push(find(`${path}/${name}`, "profile-corpus.missing-output", `The corpus names the ${name} output, which this build did not run.`));
      }
    }
  }
  if (report.totalMs > corpus.budgets.totalMs) {
    problems.push(find("/budgets/totalMs", "profile.regressed", `The build took ${report.totalMs} ms; the corpus allows ${corpus.budgets.totalMs} ms.`));
  }
  if (corpus.budgets.writeMs !== undefined && report.writeMs > corpus.budgets.writeMs) {
    problems.push(find("/budgets/writeMs", "profile.regressed", `Writing the output took ${report.writeMs} ms; the corpus allows ${corpus.budgets.writeMs} ms.`));
  }
  if (corpus.budgets.files !== undefined && report.files !== undefined && report.files > corpus.budgets.files) {
    problems.push(find("/budgets/files", "profile.regressed", `The build wrote ${report.files} files; the corpus allows ${corpus.budgets.files}.`));
  }
  if (corpus.budgets.bytes !== undefined && report.bytes !== undefined && report.bytes > corpus.budgets.bytes) {
    problems.push(find("/budgets/bytes", "profile.regressed", `The build wrote ${report.bytes} bytes; the corpus allows ${corpus.budgets.bytes}.`));
  }
  if (report.counts.pages !== corpus.pages) {
    problems.push(find("/pages", "profile.pages", `The build assembled ${report.counts.pages} pages; the corpus recorded ${corpus.pages}.`));
  }
  return ordered(problems);
}

/**
 * The diagnostics one corpus comparison makes: a refused corpus or the measured profile's findings, each positioned at
 * the corpus value it is about. The caller prints them with the build's own findings, so one run reports both.
 */
export function profileCorpusDiagnostics(profile: BuildProfileReport, file: string, text: string): Diagnostic[] {
  const read = readProfileCorpus(text, file);
  const problems = read.corpus === undefined ? read.problems : compareProfileReport(profile, read.corpus, read.posOf);
  return problems.map((problem) => ({
    id: problem.code,
    severity: "error" as const,
    message: `${problem.path === "" ? "/" : problem.path}: ${problem.message}`,
    ...(problem.pos === undefined ? {} : { pos: problem.pos }),
  }));
}

/**
 * Writes one build's profile and, when a corpus is named, returns the comparison's diagnostics.
 *
 * `mizzen build --diagnose` calls this once: the profile goes to `.mizzen/build-profile.json` beside the site, and a
 * named corpus is read and compared in the same place, so the build's own findings and the corpus's are printed
 * together. An ordinary build carries no profile, so it writes nothing.
 */
export async function recordProfile(root: string, profile: BuildProfileReport | undefined, corpusPath?: string): Promise<Diagnostic[]> {
  if (profile === undefined) return [];
  await writeFile(join(root, BUILD_PROFILE_PATH), serializeBuildProfileReport(profile));
  if (corpusPath === undefined) return [];
  return profileCorpusDiagnostics(profile, corpusPath, await readFile(corpusPath, "utf8"));
}
