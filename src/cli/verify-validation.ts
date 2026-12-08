/**
 * `mizzen verify <dir> --validation <report> [--out <file>]`: evaluates the pinned sites and workflows a report records
 * and compares the result with the recorded facts. The report names, per case, the site folder it reads and the workflow
 * it runs; the check exits 1 when a site no longer builds to the recorded hash, a workflow changes the diagnostics it
 * recorded, a pack changes, or a case cannot run. `--out` writes the observed report so a contributor can review and
 * commit it; the report file is never rewritten.
 *
 * The positional `<dir>` a `verify` run normally names is ignored here: every case names its own site relative to the
 * report, so the check is independent of the working directory. A read or JSON error exits 2.
 */
import { readFile, writeFile } from "node:fs/promises";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Diagnostic } from "../contracts/index.ts";
import { productionRunner } from "./production-runner.ts";
import {
  readProductionValidation,
  runValidation,
  validationJson,
  validationPasses,
  validationReport,
} from "../verification/production-proof.ts";

/** What a validation run may write. */
export interface ValidationIo {
  /** Writes the report to stdout. */
  readonly log: (message: string) => void;
  /** Writes diagnostics and errors to stderr. */
  readonly error: (message: string) => void;
  /** Resolves a site's theme root from its own config; `undefined` when the site names none. */
  readonly resolveTheme: (siteRoot: string) => Promise<string | undefined>;
  /** Layout for a page that names none. */
  readonly defaultLayout?: string;
  /** Where a recording run writes the observed report; absent means compare only. */
  readonly out?: string;
}

/** Prints one reported diagnostic with its position, as `edit verify` does. */
function reportFinding(finding: Diagnostic, io: ValidationIo): void {
  const where = finding.pos === undefined ? "" : `${finding.pos.file}:${finding.pos.line}:${finding.pos.column}  `;
  io.error(`${where}${finding.id}  ${finding.message}`);
}

/**
 * Reads the report, evaluates every case, prints the result, and writes the observed report when `out` is given.
 * Exits 2 on a read or parse error or a refused report, 1 when the observed result does not match, and 0 otherwise.
 */
export async function runProductionValidation(reportPath: string, io: ValidationIo): Promise<number> {
  let text: string;
  try {
    text = await readFile(reportPath, "utf8");
  } catch (error) {
    io.error(`mizzen: cannot read the validation report ${reportPath}: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    io.error(`mizzen: the validation report is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const read = readProductionValidation(value);
  if (read.report === undefined) {
    for (const entry of read.problems) io.error(`${reportPath}${entry.path}  ${entry.code}  ${entry.message}`);
    return 2;
  }
  const run = await runValidation(read.report, reportPath, productionRunner({ resolveTheme: io.resolveTheme, ...(io.defaultLayout === undefined ? {} : { defaultLayout: io.defaultLayout }) }));
  for (const finding of run.diagnostics) reportFinding(finding, io);
  if (io.out !== undefined) {
    await mkdir(dirname(io.out), { recursive: true });
    await writeFile(io.out, validationJson(run.observed), { flag: "wx" });
  }
  io.log(validationReport(run.comparison, reportPath).replace(/\n$/, ""));
  return validationPasses(run.comparison) ? 0 : 1;
}
