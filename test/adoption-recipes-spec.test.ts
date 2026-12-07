/**
 * The Three Getting-Started Workflows contract, checked against the fixtures the implementation and the installed case
 * read. A valid `starter.json` is the version 1 document; an invalid one pins one positioned problem for every shape
 * this version refuses. The fixtures are validated against the published JSON schema as well as the reader, so the
 * schema the package ships and the reader `mizzen init --starter` calls agree. The three recipes in `docs/recipes/`
 * are the public entry point; this test proves they exist and name the command.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { parseStarter } from "../src/cli/init.ts";
import { STARTER_CONTRACT_VERSION } from "../src/contracts/version.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = join(ROOT, "test/fixtures/verified-change/adoption-recipes");
const CONTRACT = readFileSync(join(ROOT, "docs/verified-change/adoption-recipes.md"), "utf8");

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly valid: boolean;
  readonly title?: string;
  readonly optionalLanguages?: readonly string[];
  readonly codes?: readonly string[];
  readonly positions?: Readonly<Record<string, { readonly line: number; readonly column: number }>>;
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly cases: readonly ExpectedCase[];
};

function fixture(name: string): string {
  return readFileSync(join(DIR, name), "utf8");
}

test("the fixture set pins the version this release writes", () => {
  assert.equal(EXPECTED.version, STARTER_CONTRACT_VERSION);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["valid", "invalid"]);
});

test("the published schema accepts the valid starter and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(join(ROOT, "schema/starter.schema.json"), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  for (const entry of EXPECTED.cases) {
    const valid = validate(JSON.parse(fixture(entry.input)));
    assert.equal(valid, entry.valid, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
});

test("the reader accepts the valid starter and refuses the invalid one with the recorded codes and positions", () => {
  for (const entry of EXPECTED.cases) {
    const parsed = parseStarter(entry.id, fixture(entry.input));
    if (entry.valid) {
      assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
      assert.equal(parsed.starter.title, entry.title);
      assert.deepEqual(parsed.starter.optionalLanguages, entry.optionalLanguages);
      continue;
    }
    assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes, `${entry.input}: codes`);
    for (const problem of parsed.problems) {
      assert.equal(problem.pos?.file, `starters/${entry.id}/starter.json`, `${problem.code}: file`);
      assert.ok((problem.pos?.line ?? 0) >= 1, `${problem.code}: line`);
      assert.ok((problem.pos?.column ?? 0) >= 1, `${problem.code}: column`);
    }
    for (const [code, where] of Object.entries(entry.positions ?? {})) {
      const problem = parsed.problems.find((candidate) => candidate.code === code);
      assert.ok(problem, `${entry.input} has a ${code} problem`);
      assert.equal(problem.pos?.line, where.line, `${code}: line`);
      assert.equal(problem.pos?.column, where.column, `${code}: column`);
    }
  }
});

test("the contract note documents every starter code the command can report", () => {
  const source = readFileSync(join(ROOT, "src/cli/init.ts"), "utf8");
  const codes = [...new Set([...source.matchAll(/starter\.[a-z-]+/g)].map((match) => match[0]))].sort();
  assert.ok(codes.length >= 8, "the reader has a code for every refusal");
  for (const code of codes) assert.ok(CONTRACT.includes(`\`${code}\``), `the contract note documents ${code}`);
});

test("the three getting-started recipes exist and name mizzen init --starter", () => {
  const recipes = ["basic-site.md", "data-driven-site.md", "verified-change.md"];
  for (const recipe of recipes) {
    const text = readFileSync(join(ROOT, "docs/recipes", recipe), "utf8");
    assert.match(text, /mizzen init --starter/, `${recipe} names the public entry point`);
  }
});
