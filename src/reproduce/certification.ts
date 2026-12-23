/**
 * The Deterministic Output Certification (#2274): one canonical JSON report over two or more isolated builds made on
 * different operating systems, Node versions, locales, and time zones.
 *
 * Every run is the Public Reproducibility Comparison's build record. Before anything is compared, each run is
 * verified on its own: its shape and digests are read, its whole-output digest is recomputed from the published file
 * digests, and its receipt is published so a reader can recompute it from the record it names. A record that does not
 * describe itself is refused instead of certified.
 *
 * The runs are then compared with the reference run (the first by id). Locked inputs, the config digest and reference
 * date, the Mizzen and theme versions, and every output digest must agree; the operating system, Node version,
 * locale, and time zone may differ, and each is kept in `axes` and in `differences`. The verdict is `certified`
 * exactly when nothing but those axes differs, so two different bytes are never called certified.
 *
 * Building reads no file, network, clock, or environment: the caller hands in records, and every list is sorted by
 * code point.
 */
import type {
  ReproducibilityBuild,
  ReproducibilityCategory,
  ReproducibilityDifference,
  ReproducibilityProblem,
} from "../contracts/reproducibility.ts";
import type {
  DeterminismAxes,
  DeterminismCertification,
  DeterminismCertificationInput,
  DeterminismCertificationResult,
  DeterminismDifference,
  DeterminismRunReceipt,
  DeterminismVerdict,
} from "../contracts/determinism.ts";
import { canonicalJson, sha256 } from "../data/lock.ts";
import { buildHashOf, isIdentityPath } from "../outputs/build-hash.ts";
import { compareReproducibilityBuilds, reproducibilityBuildProblems } from "./comparison.ts";

/** The only input version this release reads. */
const VERSION = 1;

/** The top-level keys version 1 names; anything else is refused instead of guessed. */
const INPUT_KEYS = ["version", "runs"] as const;

/** The keys one run names: the comparison's build record, with the operating system in `environment.os`. */
const RUN_KEYS = ["id", "inputs", "config", "tools", "environment", "outputs"] as const;

/** The categories in the order a report names them. */
const CATEGORIES: readonly ReproducibilityCategory[] = ["inputs", "config", "tools", "environment", "outputs"];

/** A digest is 64 lowercase hexadecimal characters. */
const DIGEST = /^[0-9a-f]{64}$/;

/** Sorts by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** An object with string keys. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One problem, with a JSON Pointer and a sentence that says what to write instead. */
function problem(path: string, code: string, message: string): ReproducibilityProblem {
  return { path, code, message };
}

/** Every problem, in path then code order so a reversed input gives the same list. */
function orderedProblems(problems: readonly ReproducibilityProblem[]): ReproducibilityProblem[] {
  return [...problems].sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message));
}

/** The distinct values of one axis, sorted by code point. */
function uniqueOf(values: readonly string[]): string[] {
  return [...new Set(values)].sort(byCodePoint);
}

/** Validates the top-level shape before any run is read. */
function topProblems(input: DeterminismCertificationInput): readonly ReproducibilityProblem[] {
  if (!isRecord(input)) return [problem("", "determinism-certification.version", "Supply an object with version 1 and a list of runs.")];
  const problems: ReproducibilityProblem[] = [];
  if (input.version !== VERSION) {
    problems.push(problem("", "determinism-certification.version", "Set version to 1; this release reads no other version."));
  }
  for (const key of Object.keys(input)) {
    if (!(INPUT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "determinism-certification.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (!Array.isArray(input.runs)) {
    problems.push(problem("/runs", "determinism-certification.type", "Supply `runs` as a list of at least two build records."));
  }
  return problems;
}

/**
 * Validates one run and verifies it independently: the comparison reads its shape, this adds the run's own field
 * names and recomputes the whole-output digest from the file map it publishes.
 */
function runProblems(value: unknown, index: number): readonly ReproducibilityProblem[] {
  const path = `/runs/${index}`;
  const problems: ReproducibilityProblem[] = [];
  if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (!(RUN_KEYS as readonly string[]).includes(key)) {
        problems.push(problem(`${path}/${key}`, "determinism-certification.unknown-key", `Remove ${key}; version 1 does not name that run field.`));
      }
    }
  }
  problems.push(...reproducibilityBuildProblems(value, path));

  const outputs = isRecord(value) ? value["outputs"] : undefined;
  if (!isRecord(outputs) || typeof outputs["hash"] !== "string" || !DIGEST.test(outputs["hash"])) return problems;
  const files = outputs["files"];
  if (!isRecord(files) || !Object.values(files).every((digest) => typeof digest === "string")) return problems;
  const ambiguous = Object.keys(files).find((file) => !isIdentityPath(file));
  if (ambiguous !== undefined) {
    problems.push(problem(`${path}/outputs/files/${ambiguous}`, "determinism-certification.path", "Write every output path relative, with forward slashes, and without a control character."));
    return problems;
  }
  const recomputed = buildHashOf(files as Readonly<Record<string, string>>);
  if (recomputed !== outputs["hash"]) {
    problems.push(problem(`${path}/outputs/hash`, "determinism-certification.outputs", `Record the whole-output digest as ${recomputed}; it must be the hash of the file map.`));
  }
  return problems;
}

/** True for a difference the certification may accept: an environment axis, or the Node version. */
function allowed(difference: DeterminismDifference): boolean {
  return difference.category === "environment" || (difference.category === "tools" && difference.path === "node");
}

/** Certifies a set of isolated build records, or refuses them at the value that is wrong. */
export function createDeterminismCertification(input: DeterminismCertificationInput): DeterminismCertificationResult {
  const problems = [...topProblems(input)];
  if (!isRecord(input) || !Array.isArray(input.runs)) return { problems: orderedProblems(problems) };

  if (input.runs.length < 2) {
    problems.push(problem("/runs", "determinism-certification.runs", "Supply at least two runs so there is something to certify."));
  }
  input.runs.forEach((run, index) => problems.push(...runProblems(run, index)));
  const seen = new Set<string>();
  input.runs.forEach((run, index) => {
    if (!isRecord(run) || typeof run["id"] !== "string" || run["id"] === "") return;
    if (seen.has(run["id"])) {
      problems.push(problem(`/runs/${index}/id`, "determinism-certification.duplicate-run", `Give every run a different id; ${run["id"]} appears more than once.`));
    }
    seen.add(run["id"]);
  });
  if (problems.length > 0) return { problems: orderedProblems(problems) };

  const runs = [...input.runs].sort((a, b) => byCodePoint(a.id, b.id));
  const reference = runs[0]!;
  const differences: DeterminismDifference[] = [];
  for (const run of runs.slice(1)) {
    for (const difference of compareReproducibilityBuilds(reference, run)) {
      differences.push({ run: run.id, ...difference });
    }
  }
  const rank = (category: ReproducibilityCategory): number => CATEGORIES.indexOf(category);
  differences.sort(
    (a, b) =>
      rank(a.category) - rank(b.category) ||
      byCodePoint(a.path, b.path) ||
      byCodePoint(a.run, b.run) ||
      byCodePoint(a.before ?? "", b.before ?? "") ||
      byCodePoint(a.after ?? "", b.after ?? ""),
  );
  const blocking = differences.filter((difference) => !allowed(difference));
  const verdict: DeterminismVerdict = blocking.length === 0 ? "certified" : "diverged";
  const first = blocking[0];
  const receipts: DeterminismRunReceipt[] = runs.map((run) => ({
    id: run.id,
    os: run.environment.os ?? "unknown",
    node: run.tools.node,
    locale: run.environment.locale,
    timezone: run.environment.timezone,
    receipt: sha256(canonicalJson(run)),
    outputs: run.outputs.hash,
  }));
  const axes: DeterminismAxes = {
    os: uniqueOf(runs.map((run) => run.environment.os ?? "unknown")),
    node: uniqueOf(runs.map((run) => run.tools.node)),
    locale: uniqueOf(runs.map((run) => run.environment.locale)),
    timezone: uniqueOf(runs.map((run) => run.environment.timezone)),
  };
  const reason =
    verdict === "diverged"
      ? `The runs diverge, and the first difference that bears on the verdict is ${first!.category} at ${first!.path} (run ${first!.run}).`
      : differences.length === 0
        ? `All ${runs.length} runs recorded the same locked inputs, configuration, tools, and output digests.`
        : `All ${runs.length} runs recorded the same locked inputs, configuration, and output digests; ${differences.length} environment or Node difference${differences.length === 1 ? "" : "s"} do not change the bytes.`;

  const body = {
    version: VERSION as 1,
    format: "mizzen-determinism-certification" as const,
    runs: receipts,
    axes,
    verdict,
    reason,
    ...(first === undefined ? {} : { first }),
    differences,
  };
  return { certification: { ...body, id: sha256(canonicalJson(body)) }, problems: [] };
}

/** The report as canonical JSON with one trailing LF; two producers give the same bytes. */
export function determinismCertificationJson(report: DeterminismCertification): string {
  return `${canonicalJson(report)}\n`;
}

/** The report as the short text the CLI prints: the verdict, the axes, each run, and the first difference. */
export function determinismCertificationText(report: DeterminismCertification): string {
  const lines = [
    `${report.verdict}: ${report.reason}`,
    `  os: ${report.axes.os.join(", ")}`,
    `  node: ${report.axes.node.join(", ")}`,
    `  locale: ${report.axes.locale.join(", ")}`,
    `  timezone: ${report.axes.timezone.join(", ")}`,
    ...report.runs.map((run) => `  ${run.id}: ${run.outputs}`),
  ];
  if (report.first !== undefined) lines.push(`  first difference: ${report.first.category} ${report.first.path} (${report.first.run})`);
  return `${lines.join("\n")}\n`;
}
