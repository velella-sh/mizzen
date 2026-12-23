/** `mizzen reproduce` and `mizzen compare`: preflight a recorded build, rebuild it, and attribute the differences. */
import { realpathSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { cacheProofCommand } from "./cache-proof.ts";
import { build } from "../pipeline/build.ts";
import { rollbackRecovery, RecoveryReceiptError } from "../recovery/rollback.ts";
import { recoveryPasses, recoveryText } from "../recovery/report.ts";
import { runRecovery } from "../recovery/run.ts";
import { createDeterminismCertification, determinismCertificationJson, determinismCertificationText } from "../reproduce/certification.ts";
import { reproducibilityBuildOf } from "../reproduce/comparison.ts";
import type { ReproducibilityBuild } from "../contracts/reproducibility.ts";
import {
  BUILD_REPORT_PATH,
  buildReportOf,
  compareBuildReports,
  comparisonJson,
  comparisonText,
  preflightReport,
  preflightText,
  readBuildReport,
  writeBuildReport,
  type BuildComparison,
  type Preflight,
} from "../reproduce/manifest.ts";

/** What `mizzen reproduce` parsed from its arguments. */
export type ReproduceOpts = {
  readonly command: "reproduce";
  readonly manifest: string;
  readonly root: string;
  readonly out: string;
  readonly theme?: string;
  readonly check: boolean;
  readonly cacheProof: boolean;
  /** `--recover`: run recovery only, with no report and no build. */
  readonly recover?: true;
  /** `--rollback <receipt>`: undo one recovery pass. */
  readonly rollback?: string;
  /** `--certify`: the recorded reports to certify instead of rebuilding, in argument order. */
  readonly certify?: readonly string[];
  readonly format: "text" | "json";
};

/** The parser's answer: help, one usage error, or the options. */
export type ReproduceParsed =
  | { readonly help: true }
  | { readonly error: string }
  | { readonly options: ReproduceOpts };


export interface ReproduceOptions {
  /** The report to reproduce; empty for `--cache-proof`, `--recover`, and `--rollback`. */
  readonly manifest: string;
  /** Site root. */
  readonly root: string;
  /** Output folder. */
  readonly out: string;
  /** Theme root, already resolved. */
  readonly themeRoot: string;
  readonly check: boolean;
  /** Run a cache proof over the output folder instead of reproducing the report. */
  readonly cacheProof?: boolean;
  /** Run recovery only, then stop; no report is read and nothing is built. */
  readonly recover?: boolean;
  /** Undo one recovery pass from this rollback receipt. */
  readonly rollback?: string;
  /** Certify these recorded reports across environments instead of rebuilding. */
  readonly certify?: readonly string[];
  readonly format: "text" | "json";
  readonly asOf?: string;
  readonly base?: string;
}

export interface ReproduceResult {
  readonly code: number;
  readonly output: string;
  readonly problems: readonly string[];
}

/** The JSON form of a preflight, shared by `--check` and a full reproduction. */
function preflightJson(preflight: Preflight): unknown {
  return { ok: preflight.ok, problems: preflight.problems };
}

/** Undoes one recovery pass; a receipt this version cannot read is a usage error, never a silent no-op. */
async function rollback(options: ReproduceOptions): Promise<ReproduceResult> {
  try {
    const result = await rollbackRecovery({ root: options.root, receipt: options.rollback! });
    if (options.format === "json") return { code: 0, output: `${JSON.stringify(result, null, 2)}\n`, problems: [] };
    const lines = [
      ...result.restored.map((path) => `recovery rollback: restored ${path}`),
      ...result.preserved.map((path) => `recovery rollback: preserved ${path}`),
    ];
    return { code: 0, output: `${lines.join("\n")}\n`, problems: [] };
  } catch (error) {
    if (error instanceof RecoveryReceiptError) return { code: 2, output: "", problems: [error.message] };
    throw error;
  }
}

/** Runs recovery alone, so a project whose migration died can be cleaned before it has a build report. */
async function recoverOnly(options: ReproduceOptions): Promise<ReproduceResult> {
  const recovery = await runRecovery({ root: options.root, out: options.out });
  return {
    code: recoveryPasses(recovery.report) ? 0 : 1,
    output: options.format === "json" ? `${JSON.stringify(recovery.report, null, 2)}\n` : recoveryText(recovery.report),
    problems: [],
  };
}

/**
 * The run id of one report: its path relative to the working directory without the `.json` extension, so two
 * environments' `.mizzen/build-report.json` copies stay distinct. Both paths are resolved first, because a working
 * directory reached through a symlink (a temporary folder on macOS) would otherwise look unrelated. A path outside the
 * directory falls back to its base name, which the certification refuses if it repeats.
 */
function runIdOf(file: string): string {
  const absolute = resolve(file);
  let from = process.cwd();
  let to = absolute;
  try {
    from = realpathSync(from);
    to = realpathSync(absolute);
  } catch {
    // An unreadable path keeps its lexical form; a repeated id is refused with its pointer.
  }
  const path = relative(from, to).split(sep).join("/").replace(/\.json$/i, "");
  return path === "" || path.startsWith("../") || isAbsolute(path) ? basename(file, extname(file)) : path;
}

/**
 * Certifies recorded build reports from several environments. Each file is read as the report version 1 writes,
 * converted to the public build record under its run id, and certified together: the operating system, Node
 * version, locale, and time zone may differ, while the locked inputs, config, producer, and output digests must
 * agree. Exit `0` is certified, `1` diverged, and `2` is an unreadable or invalid input.
 */
async function certifyReports(options: ReproduceOptions): Promise<ReproduceResult> {
  const runs: ReproducibilityBuild[] = [];
  for (const file of options.certify!) {
    const read = await readBuildReport(file);
    if ("error" in read) return { code: 2, output: "", problems: [read.error] };
    runs.push(reproducibilityBuildOf(read.report, runIdOf(file)));
  }
  const result = createDeterminismCertification({ version: 1, runs });
  if (result.certification === undefined) {
    return { code: 2, output: "", problems: result.problems.map((entry) => `${entry.path === "" ? "(input)" : entry.path}: ${entry.code}: ${entry.message}`) };
  }
  const certification = result.certification;
  return {
    code: certification.verdict === "certified" ? 0 : 1,
    output: options.format === "json" ? determinismCertificationJson(certification) : determinismCertificationText(certification),
    problems: [],
  };
}

/**
 * Reads `options.manifest`, names every missing input or incompatible version, then builds without the cache and
 * compares the fresh report with the recorded one. A fatal preflight problem stops before the build.
 *
 * With `cacheProof`, the build runs and the cache proof restores its finished output under every hazard instead of
 * comparing reports. The proof writes `.mizzen/cache-proof.json` and exits `1` when any hazard published bytes that
 * differ from the build, so a cache that would hand a build wrong output fails the run.
 *
 * Every mode first runs one recovery pass: abandoned locks and staging folders move aside, and a corrupt cache entry
 * or interrupted migration journal is quarantined instead of deleted. The pass writes `.mizzen/recovery.json` and,
 * when it moved something, `.mizzen/recovery-receipt.json`; `--rollback` reads that receipt.
 */
export async function reproduce(options: ReproduceOptions): Promise<ReproduceResult> {
  if (options.certify !== undefined) return certifyReports(options);
  if (options.rollback !== undefined) return rollback(options);
  if (options.recover === true) return recoverOnly(options);

  const recovery = await runRecovery({ root: options.root, out: options.out });
  if (options.cacheProof === true) {
    const proof = await cacheProofCommand({
      root: options.root,
      out: options.out,
      themeRoot: options.themeRoot,
      format: options.format,
      ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
      ...(options.base === undefined ? {} : { base: options.base }),
    });
    return recoveryPasses(recovery.report) ? proof : { code: 1, output: proof.output, problems: proof.problems };
  }

  const read = await readBuildReport(options.manifest);
  if ("error" in read) return { code: 2, output: "", problems: [read.error] };

  const asOf = options.asOf ?? read.report.config.referenceDate;
  const preflight = await preflightReport(read.report, {
    root: options.root,
    ...(options.themeRoot === undefined ? {} : { themeRoot: options.themeRoot }),
    ...(asOf === undefined ? {} : { asOf }),
    ...(options.base === undefined ? {} : { base: options.base }),
  });
  const passed = recoveryPasses(recovery.report);

  if (options.check) {
    return {
      code: passed && preflight.ok ? 0 : 1,
      output:
        options.format === "json"
          ? `${JSON.stringify({ recovery: recovery.report, ...(preflightJson(preflight) as object) }, null, 2)}\n`
          : `${recoveryText(recovery.report)}${preflightText(preflight)}`,
      problems: [],
    };
  }
  if (!preflight.ok) {
    return {
      code: 1,
      output: "",
      problems: preflight.problems.filter((problem) => problem.fatal).map((problem) => `${problem.category}: ${problem.message}`),
    };
  }

  const result = await build({
    root: options.root,
    out: options.out,
    themeRoot: options.themeRoot,
    defaultLayout: "doc",
    cache: false,
    ...(asOf === undefined ? {} : { asOf: asOf }),
    ...(options.base === undefined ? {} : { base: options.base }),
  });
  const report = await buildReportOf({
    root: options.root,
    out: options.out,
    themeRoot: options.themeRoot,
    ...(asOf === undefined ? {} : { asOf: asOf }),
    ...(options.base === undefined ? {} : { base: options.base }),
  });
  await writeBuildReport(join(options.root, BUILD_REPORT_PATH), report);
  const comparison = compareBuildReports(read.report, report);

  const output =
    options.format === "json"
      ? `${JSON.stringify({ recovery: recovery.report, preflight: preflightJson(preflight), comparison }, null, 2)}\n`
      : `${recoveryText(recovery.report)}${preflightText(preflight)}${comparisonText(comparison)}`;
  const errors = result.diagnostics.filter((finding) => finding.severity === "error");
  return {
    code: passed && errors.length === 0 && read.report.outputs.hash === report.outputs.hash ? 0 : 1,
    output,
    problems: [],
  };
}

export interface CompareOptions {
  readonly before: string;
  readonly after: string;
  readonly format: "text" | "json";
}

/** Reads two reports and prints the differences grouped by category. */
export async function compareReports(options: CompareOptions): Promise<ReproduceResult> {
  const before = await readBuildReport(options.before);
  if ("error" in before) return { code: 2, output: "", problems: [before.error] };
  const after = await readBuildReport(options.after);
  if ("error" in after) return { code: 2, output: "", problems: [after.error] };
  const comparison: BuildComparison = compareBuildReports(before.report, after.report);
  return {
    code: 0,
    output: options.format === "json" ? comparisonJson(comparison) : comparisonText(comparison),
    problems: [],
  };
}

/**
 * Parses `reproduce <report> [dir] [--out <dir>] [--theme <dir>] [--check] [--cache-proof] [--recover]
 * [--rollback <receipt>] [--certify <report>...] [--format text|json]`. With `--certify`, every positional is a
 * recorded report and no site is built.
 */
export function parseReproduce(args: readonly string[]): ReproduceParsed {
  const positionals: string[] = [];
  let out = "dist";
  let theme: string | undefined;
  let check = false;
  let cacheProof = false;
  let recover = false;
  let rollback: string | undefined;
  let certify = false;
  let format: "text" | "json" = "text";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (): string => {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--out") out = value();
      else if (arg === "--theme") theme = value();
      else if (arg === "--check") check = true;
      else if (arg === "--cache-proof") cacheProof = true;
      else if (arg === "--recover") recover = true;
      else if (arg === "--rollback") rollback = value();
      else if (arg === "--certify") certify = true;
      else if (arg === "--format") {
        const raw = value();
        if (raw !== "text" && raw !== "json") return { error: `--format for reproduce must be text or json, not ${raw}` };
        format = raw;
      } else if (arg.startsWith("-")) return { error: `unknown option for reproduce: ${arg}` };
      else positionals.push(arg);
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  const [manifest, root, ...extra] = positionals;
  const common = { command: "reproduce" as const, out, check, cacheProof, format, ...(theme === undefined ? {} : { theme }) };
  if (certify) {
    if (rollback !== undefined || recover || cacheProof) return { error: "--certify cannot be combined with --rollback, --recover, or --cache-proof" };
    if (positionals.length < 2) return { error: "--certify needs at least two reports: mizzen reproduce --certify <report> <report>" };
    return { options: { ...common, manifest: "", root: ".", certify: positionals } };
  }
  if (extra.length > 0) return { error: `unexpected argument: ${extra[0]}` };
  // `--rollback` and `--recover` name no report: their one positional is the site root, and neither builds anything.
  if (rollback !== undefined) {
    if (recover || cacheProof) return { error: "--rollback cannot be combined with --recover or --cache-proof" };
    if (root !== undefined) return { error: `unexpected argument: ${root}` };
    return { options: { ...common, manifest: "", root: manifest ?? ".", check: false, cacheProof: false, rollback } };
  }
  if (recover) {
    if (cacheProof) return { error: "--recover cannot be combined with --cache-proof" };
    if (root !== undefined) return { error: `unexpected argument: ${root}` };
    return { options: { ...common, manifest: "", root: manifest ?? ".", recover: true as const } };
  }
  // A cache proof builds the site itself and proves its output, so it reads no recorded report and its first positional
  // is the site root; every other reproduction reads a report and then an optional root.
  if (cacheProof) {
    if (root !== undefined) return { error: `unexpected argument: ${root}` };
    return { options: { ...common, manifest: "", root: manifest ?? "." } };
  }
  if (manifest === undefined) return { error: "reproduce needs a report: mizzen reproduce <report> [dir]" };
  return { options: { ...common, manifest, root: root ?? "." } };
}
