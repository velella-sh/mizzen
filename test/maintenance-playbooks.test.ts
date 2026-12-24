/**
 * The five maintenance playbooks under `docs/recipes/playbooks/`, checked with the commands and scripts this
 * repository really has, and the CONTRIBUTING section that lists them. Every page passes the version 1 contract, each
 * scope has exactly one page, and every page is linked from CONTRIBUTING.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cliCommandNames } from "../src/cli/registry.ts";
import { PLAYBOOK_SCOPES } from "../src/playbooks/frontmatter.ts";
import { checkPlaybooks } from "../src/playbooks/check.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const RECIPES = join(ROOT, "docs", "recipes", "playbooks");

const SCRIPTS = Object.keys((JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {});

test("the five playbooks pass the contract with the repository's own commands", () => {
  const result = checkPlaybooks({ root: RECIPES, commands: cliCommandNames(), scripts: SCRIPTS, repoRoot: ROOT });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.pages.map((page) => page.scope).sort(), [...PLAYBOOK_SCOPES].sort());
  assert.equal(result.pages.length, PLAYBOOK_SCOPES.length, "exactly one page per scope");
});

test("every playbook has a command a reader copies in its Steps section", () => {
  for (const scope of PLAYBOOK_SCOPES) {
    const text = readFileSync(join(RECIPES, `${scope}.md`), "utf8");
    const steps = text.slice(text.indexOf("## Steps"), text.indexOf("## Diagnostics"));
    assert.match(steps, /```sh\n[\s\S]*?\n```/, `${scope}.md names a command`);
  }
});

test("CONTRIBUTING links every playbook", () => {
  const contributing = readFileSync(join(ROOT, "CONTRIBUTING.md"), "utf8");
  for (const scope of PLAYBOOK_SCOPES) assert.ok(contributing.includes(`docs/recipes/playbooks/${scope}.md`), `CONTRIBUTING links ${scope}.md`);
});
