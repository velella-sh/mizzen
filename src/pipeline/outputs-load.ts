/**
 * Loading the outputs folder: every `*.ts` file becomes one output.
 *
 * A file must export exactly one output, under any export name, and the output's `name` must equal the file name. A
 * file that exports no output is a helper and is not run. Extracted from the build so the build's own file stays within
 * its line budget and a broken output is reported with the same stable code wherever the folder is read.
 */
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Output } from "../contracts/output.ts";
import { moduleName } from "../runtime/modules.ts";
import type { Diagnostics } from "./diagnostics.ts";

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True for anything shaped like an output: a name and a `run` function. */
function isOutput(value: unknown): value is Output {
  if (typeof value !== "object" || value === null) return false;
  const { name, run } = value as { name?: unknown; run?: unknown };
  return typeof name === "string" && typeof run === "function";
}

/** One loaded output and the module file it came from, so a worker can import the same file. */
export interface LoadedOutput {
  readonly output: Output;
  readonly file: string;
}

/** Reads every `*.ts` file of the outputs folder in file-name order and returns the outputs with their files. */
export async function loadOutputEntries(dir: string, diagnostics: Diagnostics): Promise<LoadedOutput[]> {
  if (!existsSync(dir)) {
    diagnostics.error("output.missing-folder", `Output folder "${dir}" does not exist.`, {
      help: "Point `outputsDir` at the folder of output files.",
    });
    return [];
  }
  const names = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && moduleName(entry.name) !== null)
    .map((entry) => entry.name)
    .sort(byCodePoint);

  const outputs: LoadedOutput[] = [];
  for (const file of names) {
    let mod: Record<string, unknown>;
    try {
      mod = (await import(pathToFileURL(join(dir, file)).href)) as Record<string, unknown>;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      diagnostics.error("output.load-failed", `Failed to load output "${file}": ${detail}.`, {
        help: "Fix the file so Node can import it.",
      });
      continue;
    }
    const found = Object.keys(mod)
      .sort(byCodePoint)
      .map((key) => mod[key])
      .filter(isOutput);
    if (found.length === 0) continue;
    if (found.length > 1) {
      diagnostics.error("output.multiple", `Output file "${file}" exports ${found.length} outputs; it may export one.`, {
        help: "Move the extra outputs into their own files.",
      });
      continue;
    }
    const output = found[0]!;
    const expected = moduleName(file)!;
    if (output.name !== expected) {
      diagnostics.error("output.name-mismatch", `Output file "${file}" is named "${output.name}"; it must be "${expected}".`, {
        help: "Make the output's name equal to its file name, without its extension.",
      });
      continue;
    }
    outputs.push({ output, file });
  }
  return outputs;
}

/** Reads every `*.ts` file of the outputs folder in file-name order and returns the outputs they export. */
export async function loadOutputs(dir: string, diagnostics: Diagnostics): Promise<Output[]> {
  return (await loadOutputEntries(dir, diagnostics)).map((entry) => entry.output);
}
