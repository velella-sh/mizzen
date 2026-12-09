/**
 * Runs the documentation acceptance and writes `.mizzen/docs-acceptance.json`, the report `mizzen check site` reads.
 *
 * `docs-acceptance.json` at the site root names each guide fence (`test`) and the repository test that proves its
 * command. `--check` resolves the checks and runs those tests without writing, exiting `1` when a check fails or does
 * not run; with neither flag it runs them, writes the report, and exits `1` on any failure. `--root <dir>` defaults to
 * this repository's `site`, and the repository root the tests run from is this checkout.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { docsAcceptanceText, runDocsAcceptance } from "../src/docs-acceptance/run.ts";
import { DOCS_ACCEPTANCE_REPORT_PATH, readDocsAcceptanceManifest } from "../src/docs-acceptance/manifest.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The site root: `--root <dir>`, or this repository's `site`. */
function rootOf(args: readonly string[]): string {
  const at = args.indexOf("--root");
  const value = at < 0 ? undefined : args[at + 1];
  return value ?? join(ROOT, "site");
}

async function main(args: readonly string[]): Promise<void> {
  const root = rootOf(args);
  const read = readDocsAcceptanceManifest(root);
  for (const problem of read.problems) console.error(`${problem.code} ${problem.path || "/"} ${problem.message}`);
  if (read.manifest === undefined) {
    if (read.problems.length > 0) process.exitCode = 1;
    else console.log("No docs-acceptance.json; nothing to check.");
    return;
  }
  const result = await runDocsAcceptance(root, read.manifest, { repoRoot: ROOT });
  for (const problem of result.problems) console.error(`${problem.code} ${problem.path || "/"} ${problem.message}`);
  if (result.report === undefined) {
    process.exitCode = 1;
    return;
  }
  let failed = result.problems.length > 0;
  for (const check of result.report.checks) {
    console.log(`${check.state.padEnd(7)} ${check.page}#${check.id} ${check.test}${check.detail === undefined ? "" : `  ${check.detail}`}`);
    if (check.state !== "passed") failed = true;
  }
  if (!args.includes("--check")) {
    const file = join(root, DOCS_ACCEPTANCE_REPORT_PATH);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, docsAcceptanceText(result.report));
    console.log(`wrote ${DOCS_ACCEPTANCE_REPORT_PATH}`);
  }
  if (failed) process.exitCode = 1;
}

await main(process.argv.slice(2));
