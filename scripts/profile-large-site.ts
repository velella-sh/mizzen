/**
 * The large-site performance scenario (#2686): generates the synthetic data-large site with 10,000+ records into a
 * temporary folder, builds it cold with `--diagnose --no-cache`, and records or checks a committed profile corpus.
 *
 * The theme is a tiny generated `doc` layout so the measurement depends on the engine, not on a sibling theme checkout.
 * The corpus budgets the eight stages (including model, render, and outputs), writeMs, total and per-output file/byte
 * ceilings, and the eight largest outputs. Run:
 *
 *   node scripts/profile-large-site.ts --write profile/large-site.json
 *   node scripts/profile-large-site.ts --corpus profile/large-site.json
 *
 * `--records <n>` lowers the record count for a quick smoke run; the committed corpus records 10,000 records. `--runs`
 * defaults to 3 and `--headroom` to 1.5, like `scripts/profile-corpus.ts`. The script leaves out generated fixture files
 * and runs with `--no-cache`, so the measured write stage is the parallel staging write itself.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generate } from "../fixtures/data-large/generate.ts";
import type { BuildProfileReport } from "../src/contracts/index.ts";
import { compareProfileReport, readProfileCorpus } from "../src/pipeline/profile.ts";
import { aggregate, corpusOf } from "./profile-corpus.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(ROOT, "bin", "mizzen.ts");
const DEFAULT_RECORDS = 10_000;

interface Options {
  readonly records: number;
  readonly runs: number;
  readonly headroom: number;
  readonly write?: string;
  readonly corpus?: string;
}

/** Reads the command line, refusing an unknown or incomplete one. */
function optionsOf(argv: readonly string[]): Options | string {
  let records = DEFAULT_RECORDS;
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
      if (arg === "--records") records = Number(value());
      else if (arg === "--runs") runs = Number(value());
      else if (arg === "--headroom") headroom = Number(value());
      else if (arg === "--write") write = value();
      else if (arg === "--corpus") corpus = value();
      else throw new Error(`unknown option: ${arg}`);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  if (!Number.isInteger(records) || records < 3) return "--records must be a whole number of at least 3";
  if (!Number.isInteger(runs) || runs < 1) return "--runs must be a whole number of at least 1";
  if (!(headroom >= 1)) return "--headroom must be at least 1";
  if (write === undefined && corpus === undefined) return "name --write <file> to record a corpus, or --corpus <file> to check one";
  if (write !== undefined && corpus !== undefined) return "use one of --write and --corpus, not both";
  return {
    records,
    runs,
    headroom,
    ...(write === undefined ? {} : { write: resolve(write) }),
    ...(corpus === undefined ? {} : { corpus: resolve(corpus) }),
  };
}

/** A minimal theme with one layout, written into `root`, so no sibling theme checkout is needed. */
function writeTheme(root: string): string {
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "layouts"), { recursive: true });
  writeFileSync(join(root, "src", "index.ts"), 'export const theme = { name: "profile-large", folders: ["layouts"] };\n');
  writeFileSync(join(root, "layouts", "doc.ts"), 'export default (p: any) => `<html><body><h1>${p.page.title}</h1>${p.page.html}</body></html>`;\n');
  return root;
}

/** Writes one generated site into `root`, replacing anything there. */
function writeSite(root: string, records: number): void {
  rmSync(root, { recursive: true, force: true });
  for (const [path, text] of generate(records)) {
    const abs = join(root, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

/** Builds one fresh generated site cold with `--diagnose --no-cache` and reads its profile. */
function measure(records: number): BuildProfileReport {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-large-profile-"));
  const site = join(workspace, "site");
  const out = join(workspace, "out");
  const theme = writeTheme(join(workspace, "theme"));
  try {
    writeSite(site, records);
    const run = spawnSync(process.execPath, [BIN, "build", site, "--out", out, "--theme", theme, "--diagnose", "--no-cache"], {
      encoding: "utf8",
      timeout: 900_000,
    });
    if (run.status !== 0) throw new Error(`the build exited ${run.status}\n${run.stdout}${run.stderr}`);
    const file = join(site, ".mizzen", "build-profile.json");
    return JSON.parse(readFileSync(file, "utf8")) as BuildProfileReport;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

/** Runs the tool; returns the process exit code. */
export function run(argv: readonly string[]): number {
  const parsed = optionsOf(argv);
  if (typeof parsed === "string") {
    process.stderr.write(`mizzen profile large-site: ${parsed}\n`);
    return 2;
  }
  const { records, runs, headroom, write, corpus } = parsed;
  if (corpus !== undefined && !existsSync(corpus)) {
    process.stderr.write(`mizzen profile large-site: ${corpus} does not exist; record it with --write\n`);
    return 2;
  }
  let reports: BuildProfileReport[];
  try {
    reports = Array.from({ length: runs }, () => measure(records));
  } catch (error) {
    process.stderr.write(`mizzen profile large-site: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const report = aggregate(reports);
  process.stdout.write(
    `${runs} cold ${runs === 1 ? "run" : "runs"} of synthetic:${records}-records (median):\n\n` +
      `| Cost | Measured ms |\n| --- | ---: |\n| whole build | ${report.totalMs} |\n` +
      report.stages.map((stage) => `| ${stage.id} | ${stage.ms} |`).join("\n") +
      "\n" +
      report.outputs.map((output) => `| output ${output.name} | ${output.ms} |`).join("\n") +
      `\n\nfiles: ${report.files ?? 0}, bytes: ${report.bytes ?? 0}, pages: ${report.counts.pages}\n`,
  );
  if (write !== undefined) {
    writeFileSync(write, corpusOf(`synthetic:${records}-records`, report, headroom));
    process.stdout.write(`Wrote ${write} with a ${headroom}× ceiling plus 100 ms of slack.\n`);
    return 0;
  }
  const file = corpus!;
  const read = readProfileCorpus(readFileSync(file, "utf8"), file);
  if (read.corpus === undefined) {
    for (const problem of read.problems) process.stderr.write(`${problem.path}  ${problem.code}  ${problem.message}\n`);
    return 1;
  }
  const problems = compareProfileReport(report, read.corpus, read.posOf);
  for (const problem of problems) {
    const where = problem.pos === undefined ? "" : `${problem.pos.file}:${problem.pos.line}:${problem.pos.column}  `;
    process.stdout.write(`${where}${problem.code}  ${problem.message}\n`);
  }
  process.stdout.write(
    problems.length === 0 ? "Every stage, ceiling, and recorded output is within its budget.\n" : `${problems.length} profile finding(s).\n`,
  );
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
