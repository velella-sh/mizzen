/**
 * The Operations and Maintenance Playbooks contract (`MAINTENANCE_PLAYBOOKS_VERSION`, version 1): the front matter of
 * one page under `docs/recipes/playbooks/`, the page shape, and the commands a reader may copy. The reader refuses an
 * unknown key, a wrong version, an unknown scope, a wrong type, a missing field, and malformed YAML, and it positions
 * each problem by line and column. The checked-in valid and invalid fixtures pin the outcome of each case, and the
 * published schema agrees with the reader.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { MAINTENANCE_PLAYBOOKS_VERSION } from "../src/contracts/version.ts";
import type { PlaybookProblem } from "../src/contracts/playbooks.ts";
import { PLAYBOOK_SCOPES, parsePlaybookFrontMatter } from "../src/playbooks/frontmatter.ts";
import { checkPlaybook, checkPlaybooks, type PlaybookCheckInput } from "../src/playbooks/check.ts";

const DIR = fileURLToPath(new URL("./fixtures/maintenance-playbooks/", import.meta.url));

interface Expected {
  readonly valid: readonly string[];
  readonly invalid: Readonly<Record<string, readonly { readonly code: string; readonly line: number; readonly column: number }[]>>;
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as Expected;

/** What a fixture page may name: two CLI commands, two scripts, and a folder with no `scripts/` to resolve against. */
const INPUT: PlaybookCheckInput = { root: join(DIR, "invalid"), commands: ["build", "check"], scripts: ["test", "typecheck"], repoRoot: DIR };

const fixture = (name: string): string => readFileSync(join(DIR, "invalid", name), "utf8");

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
const schema = JSON.parse(readFileSync(new URL("../schema/maintenance-playbooks.schema.json", import.meta.url), "utf8")) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema) as ValidateFunction;

/** The code, line, and column of each problem, in the order the checker reports them. */
function pins(problems: readonly PlaybookProblem[]): { code: string; line: number; column: number }[] {
  return problems.map((problem) => ({ code: problem.code, line: problem.line, column: problem.column }));
}

test("the contract version is 1, the scopes are the five maintenance scopes, and the schema is draft 2020-12", () => {
  assert.equal(MAINTENANCE_PLAYBOOKS_VERSION, 1);
  assert.deepEqual(PLAYBOOK_SCOPES, ["development", "regression", "performance", "incident", "release"]);
  assert.equal((schema as { $schema?: string }).$schema, "https://json-schema.org/draft/2020-12/schema");
});

test("the valid fixture parses, validates against the schema, and starts its body after the front matter", () => {
  const parsed = parsePlaybookFrontMatter(readFileSync(join(DIR, "valid", "development.md"), "utf8"), "development.md");
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.frontMatter, { version: 1, scope: "development", title: "Develop the engine" });
  assert.equal(parsed.bodyLine, 6, "the body starts after the closing ---");
  assert.equal(validate(parsed.frontMatter), true, JSON.stringify(validate.errors));
});

test("each invalid fixture reports exactly the pinned codes, lines, and columns", () => {
  for (const name of readdirSync(join(DIR, "invalid")).sort()) {
    const expected = EXPECTED.invalid[name];
    assert.ok(expected, `${name} is pinned in expected.json`);
    const problems = checkPlaybook(name, fixture(name), INPUT);
    assert.deepEqual(pins(problems), expected, name);
    for (const problem of problems) {
      assert.notEqual(problem.message.trim(), "", `${name}:${problem.line}:${problem.column} has a message`);
      assert.equal(problem.path, name);
    }
  }
});

test("the reader refuses a document that is not a mapping, a repeated key, and a version it does not read", () => {
  const list = parsePlaybookFrontMatter("---\n- development\n---\n# Title\n");
  assert.deepEqual(list.problems.map((problem) => problem.code), ["playbook.front-matter"]);
  const repeated = parsePlaybookFrontMatter("---\nversion: 1\nversion: 1\nscope: development\ntitle: T\n---\n");
  assert.deepEqual(repeated.problems.map((problem) => problem.code), ["playbook.front-matter"]);
  const version = parsePlaybookFrontMatter("---\nversion: 2\nscope: development\ntitle: T\n---\n");
  assert.deepEqual(version.problems.map((problem) => problem.code), ["playbook.version"]);
});

test("the published schema refuses a scope and a key version 1 does not name", () => {
  assert.equal(validate({ version: 1, scope: "development", title: "Develop the engine" }), true);
  assert.equal(validate({ version: 1, scope: "support", title: "Develop the engine" }), false, "an unknown scope");
  assert.equal(validate({ version: 1, scope: "development", title: "Develop the engine", owner: "docs" }), false, "an unknown key");
  assert.equal(validate({ version: 2, scope: "development", title: "Develop the engine" }), false, "an unknown version");
});

test("two checks of the same page report the same problems", () => {
  const text = fixture("command.md");
  assert.deepEqual(checkPlaybook("command.md", text, INPUT), checkPlaybook("command.md", text, INPUT));
});

test("a scope with no page and a scope with two pages are both reported", () => {
  const single = checkPlaybooks({ ...INPUT, root: join(DIR, "valid") });
  const missing = single.problems.filter((problem) => problem.code === "playbook.missing-scope");
  assert.equal(missing.length, PLAYBOOK_SCOPES.length - 1, "one page covers one scope");
  for (const scope of ["regression", "performance", "incident", "release"]) {
    assert.ok(missing.some((problem) => problem.message.includes(scope)), `the ${scope} scope is reported`);
  }

  const root = mkdtempSync(join(tmpdir(), "mizzen-playbooks-"));
  try {
    cpSync(join(DIR, "valid", "development.md"), join(root, "a.md"));
    cpSync(join(DIR, "valid", "development.md"), join(root, "b.md"));
    const duplicated = checkPlaybooks({ ...INPUT, root });
    const duplicates = duplicated.problems.filter((problem) => problem.code === "playbook.duplicate-scope");
    assert.equal(duplicates.length, 1);
    assert.equal(duplicates[0]?.path, "b.md", "the second page is reported");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
