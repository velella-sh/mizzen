/**
 * `mizzen compat <file>`: read one external compatibility input, test every consumer against every version, and print
 * the conformance report as JSON or the compatibility matrix as Markdown.
 *
 * The command reads the file, refuses an unusable input before it tests anything, and returns `0` when every cell is
 * compatible or skipped, `1` when one cell is incompatible, and `2` when the input cannot be read or is refused. The
 * same input gives byte-identical output in both formats.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ExternalCompatibilityInput } from "../contracts/external-compatibility-lab.ts";
import { createExternalCompatibilityReport, externalCompatibilityJson, externalCompatibilityMarkdown } from "./lab.ts";

/** What `mizzen compat` prints to. */
export interface ExternalCompatibilityIo {
  readonly write: (text: string) => void;
  readonly error: (message: string) => void;
}

/** The parsed `mizzen compat` options. */
export interface ExternalCompatibilityOptions {
  readonly input: string;
  readonly format: "markdown" | "json";
}

/** What `mizzen compat` parsing observed: the command's options, a help request, or a usage error. */
export type ExternalCompatibilityParse =
  | { readonly help: true }
  | { readonly error: string }
  | { readonly options: ExternalCompatibilityOptions & { readonly command: "compat" } };

/** Parses `mizzen compat <file> [--format markdown|json]`; a bare `--help` requests the help. */
export function parseExternalCompatibilityArgs(args: readonly string[]): ExternalCompatibilityParse {
  let input: string | undefined;
  let format: "markdown" | "json" = "markdown";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--format") {
      const raw = args[++i];
      if (raw !== "markdown" && raw !== "json") return { error: `--format for compat must be markdown or json, not ${raw ?? ""}` };
      format = raw;
    } else if (arg.startsWith("-")) {
      return { error: `unknown option: ${arg}` };
    } else if (input === undefined) {
      input = arg;
    } else {
      return { error: `unexpected argument: ${arg}` };
    }
  }
  if (input === undefined) return { error: "compat needs an input: compat <file.json>" };
  return { options: { command: "compat", input, format } };
}

/**
 * `mizzen compat <file> [--format json|markdown]`: test every consumer against every version and print the result.
 * Exit `0` when no cell is incompatible, `1` when one is, and `2` for an unreadable or refused input.
 */
export async function externalCompatibilityCommand(options: ExternalCompatibilityOptions, io: ExternalCompatibilityIo): Promise<number> {
  const path = resolve(options.input);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    io.error(`mizzen: cannot read compatibility input "${options.input}": ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    io.error(`mizzen: compatibility input "${options.input}" is not valid JSON`);
    return 2;
  }
  const result = createExternalCompatibilityReport(value as ExternalCompatibilityInput);
  if (result.report === undefined) {
    for (const problem of result.problems) {
      const at = problem.pos === undefined ? problem.path || "/" : `${problem.pos.file}:${problem.pos.line}:${problem.pos.column}`;
      io.error(`mizzen: ${at}: ${problem.message} (${problem.code})`);
    }
    return 2;
  }
  io.write(options.format === "json" ? externalCompatibilityJson(result.report) : externalCompatibilityMarkdown(result.report));
  return result.report.passed ? 0 : 1;
}
