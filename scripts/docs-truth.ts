/**
 * Writes the generated Documentation and Release Consistency tables from code, checks them, or prints them.
 *
 * `--write` replaces the body of every `docs-truth:<id>` marker block under the site root with the table this build
 * renders; `--check` runs the same comparison `mizzen check site` runs and exits `1` on a finding; with neither, the
 * generated tables and their markers are printed to stdout. `--root <dir>` defaults to this repository's `site`.
 */
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { docsTruthDiagnostics, synchronizeDocsTruth } from "../src/docs-truth/check.ts";
import { DOCS_TRUTH_TABLE_IDS, docsTruthEnd, docsTruthStart, renderDocsTruthTable } from "../src/docs-truth/tables.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The site root: `--root <dir>`, or this repository's `site`. */
function rootOf(args: readonly string[]): string {
  const at = args.indexOf("--root");
  const value = at < 0 ? undefined : args[at + 1];
  return resolve(value ?? join(ROOT, "site"));
}

/** Prints every finding as `file:line id message`. */
function report(diagnostics: readonly { readonly id: string; readonly message: string; readonly pos?: { readonly file: string; readonly line: number } }[]): void {
  for (const problem of diagnostics) {
    console.error(`${problem.pos?.file ?? ""}:${problem.pos?.line ?? 1} ${problem.id} ${problem.message}`);
  }
}

async function main(args: readonly string[]): Promise<void> {
  const root = rootOf(args);
  if (args.includes("--write")) {
    const result = await synchronizeDocsTruth(root);
    for (const file of result.files) console.log(`wrote ${file}`);
    report(result.diagnostics);
    if (result.diagnostics.length > 0) process.exitCode = 1;
    return;
  }
  if (args.includes("--check")) {
    const diagnostics = await docsTruthDiagnostics(root);
    report(diagnostics);
    if (diagnostics.length > 0) process.exitCode = 1;
    return;
  }
  for (const id of DOCS_TRUTH_TABLE_IDS) {
    console.log(docsTruthStart(id));
    console.log(renderDocsTruthTable(id));
    console.log(docsTruthEnd(id));
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main(process.argv.slice(2));
}
