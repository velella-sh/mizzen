/**
 * Records and checks the committed profile corpus.
 *
 * A corpus budget is only useful if it came from a measurement of a real site, so this tool copies a fixture to a
 * temporary folder, builds it cold `--runs` times through `mizzen build --diagnose`, and takes the median of every
 * stage, output, and the whole build. `--write` records that median with headroom as the ceiling a later build may
 * spend; `--corpus` compares a fresh run against a recorded one and names each value over its ceiling at the corpus
 * line, the same findings `mizzen build --diagnose --profile-corpus` prints.
 *
 * The fixture is copied for every run, so the repository's fixtures stay read-only and a run is always cold. The
 * budgets name the eight stages and the eight largest outputs; an output a corpus does not name is left alone, so the
 * file records the bottlenecks that matter and nothing else.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BuildProfileReport, BuildStageId } from "../src/contracts/index.ts";
import { BUILD_STAGE_ORDER } from "../src/pipeline/stages.ts";
import { buildProfileReport, compareProfileReport, BUILD_PROFILE_SUBSTAGE_ORDER, readProfileCorpus } from "../src/pipeline/profile.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(ROOT, "bin", "mizzen.ts");

/** How many outputs the recorded corpus names, highest median first. */
const RECORDED_OUTPUTS = 8;

/** Whole milliseconds of slack every ceiling gets, so a scheduler hiccup does not fail a check. */
const SLACK_MS = 100;

/** Options of one run. */
interface Options {
  /** The fixture path as the user typed it, which is what the corpus records. */
  readonly label: string;
  /** The resolved fixture path this run reads. */
  readonly site: string;
  readonly theme: string;
  readonly runs: number;
  readonly headroom: number;
  readonly write?: string;
  readonly corpus?: string;
}

/** Reads the command line, refusing an unknown or incomplete one. */
function optionsOf(argv: readonly string[]): Options | string {
  let site: string | undefined;
  let theme = "../lateen";
  let runs = 3;
  let headroom = 1.5;
  let write: string | undefined;
  let corpus: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const value = (): string => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "--site") site = value();
      else if (arg === "--theme") theme = value();
      else if (arg === "--runs") runs = Number(value());
      else if (arg === "--headroom") headroom = Number(value());
      else if (arg === "--write") write = value();
      else if (arg === "--corpus") corpus = value();
      else throw new Error(`unknown option: ${arg}`);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  if (site === undefined) return "--site <dir> is required";
  if (write === undefined && corpus === undefined) return "name --write <file> to record a corpus, or --corpus <file> to check one";
  if (write !== undefined && corpus !== undefined) return "use one of --write and --corpus, not both";
  if (!Number.isInteger(runs) || runs < 1) return "--runs must be a whole number of at least 1";
  if (!(headroom >= 1)) return "--headroom must be at least 1";
  return { label: site, site: resolve(site), theme: resolve(theme), runs, headroom, ...(write === undefined ? {} : { write: resolve(write) }), ...(corpus === undefined ? {} : { corpus: resolve(corpus) }) };
}

/** The median of a list of numbers, or `0` for an empty one. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

/** Builds the copied site once and reads the profile it wrote. */
function measure(site: string, theme: string): BuildProfileReport {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-profile-"));
  const copy = join(workspace, "site");
  const out = join(workspace, "out");
  try {
    cpSync(site, copy, { recursive: true });
    rmSync(join(copy, ".mizzen"), { recursive: true, force: true });
    const run = spawnSync(process.execPath, [BIN, "build", copy, "--out", out, "--theme", theme, "--diagnose"], {
      encoding: "utf8",
      timeout: 600_000,
    });
    if (run.status !== 0) {
      throw new Error(`the build exited ${run.status}\n${run.stdout}${run.stderr}`);
    }
    const file = join(copy, ".mizzen", "build-profile.json");
    if (!existsSync(file)) throw new Error(`the build wrote no ${join(".mizzen", "build-profile.json")}`);
    return JSON.parse(readFileSync(file, "utf8")) as BuildProfileReport;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

/** The median of every measured value over `runs`, as one report the writer or the comparator can read. */
export function aggregate(reports: readonly BuildProfileReport[]): BuildProfileReport {
  const first = reports[0]!;
  const stageMs = Object.fromEntries(
    BUILD_STAGE_ORDER.map((id) => [id, median(reports.map((report) => report.stages.find((stage) => stage.id === id)?.ms ?? 0))]),
  ) as Record<BuildStageId, number>;
  const substageMs = Object.fromEntries(
    BUILD_PROFILE_SUBSTAGE_ORDER.map((id) => [
      id,
      median(reports.map((report) => report.substages?.find((substage) => substage.id === id)?.ms ?? 0)),
    ]),
  ) as Record<(typeof BUILD_PROFILE_SUBSTAGE_ORDER)[number], number>;
  const names = [...new Set(reports.flatMap((report) => report.outputs.map((output) => output.name)))].sort();
  const outputMs = names.map((name) => {
    const found = reports.map((report) => report.outputs.find((output) => output.name === name)).filter((output) => output !== undefined);
    return {
      name,
      ms: median(found.map((output) => output.ms)),
      files: median(found.flatMap((output) => (output.files === undefined ? [] : [output.files]))),
      bytes: median(found.flatMap((output) => (output.bytes === undefined ? [] : [output.bytes]))),
    };
  });
  return buildProfileReport({
    cached: false,
    totalMs: median(reports.map((report) => report.totalMs)),
    writeMs: median(reports.map((report) => report.writeMs)),
    stageMs,
    substageMs,
    outputMs,
    pages: first.counts.pages,
    renderedPages: median(reports.map((report) => report.counts.renderedPages)),
    cachedPages: median(reports.map((report) => report.counts.cachedPages)),
    files: median(reports.flatMap((report) => (report.files === undefined ? [] : [report.files]))),
    bytes: median(reports.flatMap((report) => (report.bytes === undefined ? [] : [report.bytes]))),
  });
}

/** A ceiling from a measured median: headroom over the measurement, plus a fixed slack. */
export function ceiling(measured: number, headroom: number): number {
  return Math.ceil(measured * headroom) + SLACK_MS;
}

/** A size ceiling with the same proportional headroom, without adding the millisecond slack to bytes. */
function sizeCeiling(measured: number, headroom: number): number {
  return Math.ceil(measured * headroom);
}

/** The corpus document for one aggregate report, with fixed key order and a trailing line feed. */
export function corpusOf(site: string, report: BuildProfileReport, headroom: number): string {
  const stages = Object.fromEntries(BUILD_STAGE_ORDER.map((id) => [id, ceiling(report.stages.find((stage) => stage.id === id)?.ms ?? 0, headroom)]));
  const recorded = [...report.outputs]
    .filter((output) => output.ms > 0)
    .sort((a, b) => b.ms - a.ms || (a.name < b.name ? -1 : 1))
    .slice(0, RECORDED_OUTPUTS)
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const outputs = Object.fromEntries(recorded.map((output) => [output.name, ceiling(output.ms, headroom)]));
  const outputFiles = Object.fromEntries(
    recorded.filter((output) => output.files !== undefined).map((output) => [output.name, sizeCeiling(output.files!, headroom)]),
  );
  const outputBytes = Object.fromEntries(
    recorded.filter((output) => output.bytes !== undefined).map((output) => [output.name, sizeCeiling(output.bytes!, headroom)]),
  );
  return `${JSON.stringify(
    {
      version: 1,
      format: "mizzen-profile-corpus",
      site,
      pages: report.counts.pages,
      budgets: {
        totalMs: ceiling(report.totalMs, headroom),
        stages,
        outputs,
        writeMs: ceiling(report.writeMs, headroom),
        files: sizeCeiling(report.files ?? 0, headroom),
        bytes: sizeCeiling(report.bytes ?? 0, headroom),
        outputFiles,
        outputBytes,
      },
    },
    null,
    2,
  )}\n`;
}

/** A table of the measured times, for a person reading the run. */
function table(report: BuildProfileReport): string {
  const lines = [
    "| Cost | Measured ms | Files | Bytes |",
    "| --- | ---: | ---: | ---: |",
    `| whole build | ${report.totalMs} | ${report.files ?? 0} | ${report.bytes ?? 0} |`,
  ];
  for (const stage of report.stages) lines.push(`| ${stage.id} | ${stage.ms} | - | - |`);
  for (const substage of report.substages ?? []) lines.push(`| ${stageLabel(substage.id)} | ${substage.ms} | - | - |`);
  for (const output of report.outputs.filter((entry) => entry.ms > 0)) {
    lines.push(`| output ${output.name} | ${output.ms} | ${output.files ?? 0} | ${output.bytes ?? 0} |`);
  }
  return `${lines.join("\n")}\n`;
}

/** A substage id as the table prints it, indented under the model stage. */
function stageLabel(id: string): string {
  return `  ${id}`;
}

/** Runs the tool; returns the process exit code. */
export function run(argv: readonly string[]): number {
  const parsed = optionsOf(argv);
  if (typeof parsed === "string") {
    process.stderr.write(`mizzen profile corpus: ${parsed}\n`);
    return 2;
  }
  const { site, theme, runs, headroom, write, corpus } = parsed;
  if (!existsSync(site)) {
    process.stderr.write(`mizzen profile corpus: ${site} does not exist\n`);
    return 2;
  }

  let reports: BuildProfileReport[];
  try {
    reports = Array.from({ length: runs }, () => measure(site, theme));
  } catch (error) {
    process.stderr.write(`mizzen profile corpus: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const aggregateReport = aggregate(reports);
  process.stdout.write(`${runs} cold ${runs === 1 ? "run" : "runs"} of ${parsed.label} (median):\n\n${table(aggregateReport)}\n`);

  if (write !== undefined) {
    writeFileSync(write, corpusOf(parsed.label, aggregateReport, headroom));
    process.stdout.write(`Wrote ${write} with a ${headroom}× ceiling plus ${SLACK_MS} ms of slack.\n`);
    return 0;
  }

  const file = corpus!;
  if (!existsSync(file)) {
    process.stderr.write(`mizzen profile corpus: ${file} does not exist; record it with --write\n`);
    return 2;
  }
  const read = readProfileCorpus(readFileSync(file, "utf8"), file);
  if (read.corpus === undefined) {
    for (const problem of read.problems) process.stderr.write(`${problem.path}  ${problem.code}  ${problem.message}\n`);
    return 1;
  }
  const problems = compareProfileReport(aggregateReport, read.corpus, read.posOf);
  for (const problem of problems) {
    const where = problem.pos === undefined ? "" : `${problem.pos.file}:${problem.pos.line}:${problem.pos.column}  `;
    process.stdout.write(`${where}${problem.code}  ${problem.message}\n`);
  }
  process.stdout.write(problems.length === 0 ? `Every stage and recorded output is within its ceiling.\n` : `${problems.length} profile ${problems.length === 1 ? "finding" : "findings"}.\n`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
