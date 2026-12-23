/**
 * The `acc-0214-maintenance-playbooks` acceptance case (#2279): the two public entry points the epic names, run twice
 * from the installed tarball. The five pages under `docs/recipes/playbooks/` pass their version 1 contract with the
 * commands and scripts this repository has; `CONTRIBUTING.md` links each one; and every `mizzen` command a page tells a
 * maintainer to run answers `--help` in the installed binary. The scenario returns one line a verified-change test
 * matches, and that test records the test identifier, the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cliCommandNames } from "../../src/cli/registry.ts";
import { PLAYBOOK_SCOPES } from "../../src/playbooks/frontmatter.ts";
import { checkPlaybooks } from "../../src/playbooks/check.ts";
import type { CaseContext } from "./cases.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const RECIPES = join(PACKAGE, "docs", "recipes", "playbooks");

/** The package's script names, so a playbook can only name one that exists. */
function scriptNames(): string[] {
  const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  return Object.keys(manifest.scripts ?? {});
}

/** Every `mizzen <command>` a page names, deduplicated and sorted: the first word after the command is enough. */
function mizzenCommands(): string[] {
  const found = new Set<string>();
  for (const scope of PLAYBOOK_SCOPES) {
    for (const line of readFileSync(join(RECIPES, `${scope}.md`), "utf8").split("\n")) {
      const match = /^(?:npx )?mizzen\s+([a-z][a-z0-9-]*)/.exec(line.trim());
      if (match !== null) found.add(match[1]!);
    }
  }
  return [...found].sort();
}

/** One full pass: the contract, the links, and each named command in the installed binary. */
function once(ctx: CaseContext): { readonly pages: number; readonly commands: readonly string[]; readonly help: readonly string[] } {
  const checked = checkPlaybooks({ root: RECIPES, commands: cliCommandNames(), scripts: scriptNames(), repoRoot: PACKAGE });
  const problems = checked.problems.map((found) => `${found.code} ${found.path}:${found.line}:${found.column} ${found.message}`).join("\n");
  assert.deepEqual(checked.problems, [], problems);
  const contributing = readFileSync(join(PACKAGE, "CONTRIBUTING.md"), "utf8");
  for (const scope of PLAYBOOK_SCOPES) assert.ok(contributing.includes(`docs/recipes/playbooks/${scope}.md`), `CONTRIBUTING links ${scope}.md`);
  const commands = mizzenCommands();
  const help = commands.map((command) => {
    const run = ctx.mizzen([command, "--help"]);
    assert.equal(run.status, 0, `mizzen ${command} --help: ${run.stderr}`);
    return run.stdout;
  });
  return { pages: checked.pages.length, commands, help };
}

export function acceptMaintenancePlaybooks(ctx: CaseContext): string {
  const first = once(ctx);
  const second = once(ctx);
  assert.equal(first.pages, PLAYBOOK_SCOPES.length, "one page per scope");
  assert.deepEqual(first, second, "two runs print the same bytes");
  return `maintenance playbooks: ${first.pages} pages checked, ${first.commands.length} mizzen commands resolve from the installed package, twice the same bytes`;
}
