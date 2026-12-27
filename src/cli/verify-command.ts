/**
 * `mizzen verify <dir> [--hash <hex>] [--runtime <file>] [--validation <report> [--out <file>]]`: the whole verify
 * command, kept out of the dispatcher so the command table stays under its line budget.
 *
 * A plain run checks a built folder against its manifest. `--runtime` records or compares the Node/OS matrix once the
 * folder matches its own build. `--validation` instead evaluates the pinned sites and workflows a production validation
 * report records; it is a different check entirely, so it never reads the folder the positional argument names.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { ValidationIo } from "./verify-validation.ts";
import { runProductionValidation } from "./verify-validation.ts";
import { runStabilityCandidateVerification } from "./verify-soak.ts";
import { verify, verifyMessage } from "./verify.ts";
import {
  parseRuntimeMatrix,
  readRuntimeMatrix,
  runtimeDifferenceLine,
  runtimeMatrixDifference,
  runtimeMatrixMessage,
  runtimeMatrixOf,
  serializeRuntimeMatrix,
} from "./runtime-matrix.ts";

/** The command name a usage message names. */
const NAME = "mizzen";

/** One verify invocation, as the parser produced it. */
export interface VerifyCommandOptions {
  readonly root: string;
  readonly hash?: string;
  /** The matrix file to write, or a baseline matrix to compare against. */
  readonly runtime?: string;
  /** The production validation report to check against, or to record when `out` is set. */
  readonly validation?: string;
  /** The version 1 soak report from continuous builds to check the folder against. */
  readonly soak?: string;
  /** Where a `--validation` recording run writes the observed report. */
  readonly out?: string;
}

/** What a verify run may write. */
export interface VerifyIo {
  readonly log: (message: string) => void;
  readonly error: (message: string) => void;
  /** Resolves a site's theme root from its own config; used by `--validation`. */
  readonly resolveTheme: (siteRoot: string) => Promise<string | undefined>;
  /** Layout for a page that names none; used by `--validation`. */
  readonly defaultLayout?: string;
}

/** The production validation half of the command. */
async function validation(options: VerifyCommandOptions, io: VerifyIo): Promise<number> {
  const validationIo: ValidationIo = {
    log: io.log,
    error: io.error,
    resolveTheme: io.resolveTheme,
    ...(io.defaultLayout === undefined ? {} : { defaultLayout: io.defaultLayout }),
    ...(options.out === undefined ? {} : { out: resolve(options.out) }),
  };
  return runProductionValidation(resolve(options.validation!), validationIo);
}

/** The plain and `--runtime` halves of the command, once the folder is known to match its manifest. */
async function plainOrRuntime(options: VerifyCommandOptions, io: VerifyIo): Promise<number> {
  const result = await verify({
    dir: options.root,
    ...(options.hash === undefined ? {} : { hash: options.hash }),
  });
  if (!result.ok) {
    io.error(`${NAME}: ${verifyMessage(result)}`);
    return 1;
  }
  // A folder that does not match its own build cannot record compatibility with another runtime, so `--runtime`
  // runs only once the hash matches. It then records the matrix, or compares it with a recording already there.
  if (options.runtime === undefined) {
    io.log(verifyMessage(result));
    return 0;
  }
  const matrix = await runtimeMatrixOf(options.root);
  let baseline: string | undefined;
  try {
    baseline = await readRuntimeMatrix(options.runtime);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (baseline === undefined) {
    await mkdir(dirname(resolve(options.runtime)), { recursive: true });
    await writeFile(options.runtime, serializeRuntimeMatrix(matrix));
    io.log(`${verifyMessage(result)}; recorded ${options.runtime}`);
    io.log(runtimeMatrixMessage(matrix));
    return 0;
  }
  const parsed = parseRuntimeMatrix(JSON.parse(baseline));
  if (parsed.matrix === undefined) {
    for (const problem of parsed.problems) io.error(`${NAME}: ${options.runtime}${problem.path}: ${problem.code}: ${problem.message}`);
    return 1;
  }
  const differences = runtimeMatrixDifference(parsed.matrix, matrix);
  io.log(verifyMessage(result));
  if (differences.length === 0) {
    io.log(runtimeMatrixMessage(matrix, differences));
    return 0;
  }
  for (const difference of differences) io.error(`${NAME}: ${runtimeDifferenceLine(difference)}`);
  io.error(`${NAME}: ${runtimeMatrixMessage(matrix, differences)}`);
  return 1;
}

/** Runs the verify command: its validation check, or its plain and runtime checks. A thrown error is exit 2. */
export async function verifyCommand(options: VerifyCommandOptions, io: VerifyIo): Promise<number> {
  try {
    if (options.validation !== undefined) return await validation(options, io);
    if (options.soak !== undefined) {
      return await runStabilityCandidateVerification(options.root, options.soak, { log: io.log, error: io.error });
    }
    return await plainOrRuntime(options, io);
  } catch (err) {
    io.error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
}
