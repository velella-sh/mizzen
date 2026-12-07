/**
 * `mizzen import --corpus <manifest> [--out <file>]`: evaluates the pinned public sites with the shipped importers and
 * compares the result with the recorded baseline. The manifest names, per importer, the snapshot folder it reads; the
 * check exits 1 when an importer carries less than the baseline says, a common error reappears, or a case cannot run.
 * `--out` writes the observed corpus so a contributor can review and commit it; the baseline file is never rewritten.
 */
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { RealWorldCorpusCase } from "../contracts/index.ts";
import { analyzeImport } from "../import/analyze.ts";
import { caseOf, corpusJson, corpusPasses, corpusReport, readRealWorldCorpus, runCorpus, type CorpusRunner, type EvaluatedCase } from "../import/corpus.ts";
import { importerNamed, type ImportIo } from "./import.ts";

/** The runner over the shipped importer registry: resolves each case's importer and analyzes its snapshot. */
function registryRunner(): CorpusRunner {
  return {
    async evaluate(entry: RealWorldCorpusCase, source: string): Promise<EvaluatedCase> {
      const importer = importerNamed(entry.importer);
      if (importer === undefined) {
        return { path: "", code: "real-world-corpus.unknown-importer", message: `\`${entry.importer}\` is not a shipped importer; name one \`mizzen import\` selects.` };
      }
      if (!existsSync(source)) {
        return { path: "", code: "real-world-corpus.source-missing", message: `The snapshot folder \`${entry.source}\` does not exist.` };
      }
      return { case: caseOf(entry.importer, entry.source, await analyzeImport(importer, source)) };
    },
  };
}

/**
 * Reads the manifest, evaluates every case, prints the report, and writes the observed corpus when `out` is given.
 * Exits 2 on a usage or read error, 1 when the observed result does not match the baseline, and 0 otherwise.
 */
export async function runCorpusImport(manifest: string, io: ImportIo, out?: string): Promise<number> {
  let text: string;
  try {
    text = await readFile(manifest, "utf8");
  } catch (error) {
    io.error(`mizzen: cannot read the corpus manifest ${manifest}: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    io.error(`mizzen: the corpus manifest is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const read = readRealWorldCorpus(value);
  if (read.corpus === undefined) {
    for (const entry of read.problems) io.error(`${manifest}${entry.path}  ${entry.code}  ${entry.message}`);
    return 2;
  }
  const run = await runCorpus(read.corpus, resolve(manifest), registryRunner());
  for (const finding of run.diagnostics) {
    const where = finding.pos === undefined ? "" : `${finding.pos.file}:${finding.pos.line}:${finding.pos.column}  `;
    io.error(`${where}${finding.id}  ${finding.message}`);
  }
  if (out !== undefined) await writeFile(resolve(out), corpusJson(run.observed), { flag: "wx" });
  io.log(corpusReport(run.comparison, manifest).replace(/\n$/, ""));
  return corpusPasses(run.comparison) ? 0 : 1;
}
