/**
 * `node scripts/playbooks.ts`: checks the maintenance playbooks under `docs/recipes/playbooks/`.
 *
 * Every page's front matter is read as a closed version 1 document, its body must carry the four sections in order,
 * and every command in an `sh` fence must be one this repository has. Each problem prints as
 * `code path:line:column message` and the process exits 1, so a broken playbook fails before a maintainer copies it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cliCommandNames } from "../src/cli/registry.ts";
import { checkPlaybooks } from "../src/playbooks/check.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const scripts = Object.keys(
  (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {},
);
const result = checkPlaybooks({ root: join(ROOT, "docs", "recipes", "playbooks"), commands: cliCommandNames(), scripts, repoRoot: ROOT });
for (const problem of result.problems) console.error(`${problem.code} ${problem.path}:${problem.line}:${problem.column} ${problem.message}`);
console.log(`${result.pages.length} playbooks checked, ${result.problems.length} problems`);
if (result.problems.length > 0) process.exitCode = 1;
