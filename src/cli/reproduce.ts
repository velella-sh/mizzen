/** `mizzen reproduce` and `mizzen compare`: preflight a recorded build, rebuild it, and attribute the differences. */
import { join } from "node:path";
import { cacheProofCommand } from "./cache-proof.ts";
import { build } from "../pipeline/build.ts";
import { rollbackRecovery, RecoveryReceiptError } from "../recovery/rollback.ts";
import { recoveryPasses, recoveryText } from "../recovery/report.ts";
import { runRecovery } from "../recovery/run.ts";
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
