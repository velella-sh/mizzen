import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateScope, type Scope } from "../../scripts/acceptance.ts";
import { CASES } from "../../scripts/acceptance/cases.ts";
import { readGraphql } from "../../src/api-reference/graphql.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const id = "acc-030-graphql-reference";

test(`${id} runs through the compiled package and records its result in the release gate`, () => {
  const dir = mkdtempSync(join(tmpdir(), "mizzen-graphql-package-"));
  try {
    execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", join(root, "tsconfig.build.json"), "--outDir", join(dir, "dist")]);
    for (const path of ["package.json", "bin", "schema"]) cpSync(join(root, path), join(dir, path), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const observed = JSON.parse(execFileSync(process.execPath, [
      join(root, "scripts/acceptance.ts"), "--case", id, "--mizzen", join(dir, "bin/mizzen.js"), "--json",
    ], { encoding: "utf8" }));
    assert.deepEqual(observed.problems, []);
    assert.equal(observed.cases.length, 1);
    assert.equal(observed.cases[0].id, id);
    assert.equal(observed.cases[0].ok, true);
    assert.match(observed.cases[0].detail, /field diff.*source\/v2\/schema\.graphql:13:3.*graphql\.syntax at source\/invalid\.graphql:2:10/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the release scope requires a registered graphql case", () => {
  const scope = JSON.parse(readFileSync(join(root, "release/scope.json"), "utf8")) as Scope;
  const cases = CASES.map((entry) => entry.id);
  const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  assert.ok(validateScope(scope, cases.filter((entry) => entry !== id), changelog).includes(`graphql-reference: unknown case ${id}`));
  assert.ok(validateScope({ ...scope, features: scope.features.filter((entry) => entry.case !== id) }, cases, changelog).includes(`case ${id}: no shipped feature runs it`));
});

test("graphql reader handles rich SDL, warnings, and atomic error diagnostics", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mizzen-graphql-input-"));
  try {
    writeFileSync(join(dir, "rich.graphql"), [
      '"""API root"""',
      "schema { query: RootQuery mutation: RootMutation }",
      "directive @auth on FIELD_DEFINITION",
      "scalar DateTime",
      "interface Node { id: ID! }",
      "enum Role { ADMIN MEMBER @deprecated }",
      "input Filter { limit: Int = 10 }",
      "union SearchResult = RootQuery | MissingUnion",
      "type RootQuery implements Node {",
      "  id: ID!",
      "  search(filter: Filter): [SearchResult!]! @auth",
      "  broken: UnknownType",
      "}",
      "type RootMutation { ping: DateTime! }",
      "extend type RootQuery { extra: String }",
    ].join("\n"));
    const rich = await readGraphql(dir, "rich.graphql");
    assert.ok(rich.snapshot !== undefined);
    assert.ok(rich.snapshot.items.some((item) => item.id === "symbol:graphql:mutation:ping"));
    assert.ok(rich.snapshot.items.some((item) => item.id === "symbol:graphql:enum-value:Role.MEMBER" && item.deprecated));
    assert.ok(rich.diagnostics.some((d) => d.id === "graphql.unsupported" && d.severity === "warning" && d.pos?.line === 3));
    assert.ok(rich.diagnostics.some((d) => d.id === "graphql.unsupported" && d.severity === "warning" && d.pos?.line === 15));
    assert.ok(rich.diagnostics.some((d) => d.id === "graphql.link" && d.severity === "warning" && d.message.includes("MissingUnion")));
    assert.ok(rich.diagnostics.some((d) => d.id === "graphql.link" && d.severity === "warning" && d.message.includes("UnknownType")));

    const errorCases: [string, string][] = [
      ["", "graphql.input"],
      ["type A { x: String }\ntype A { y: Int }", "graphql.duplicate"],
      ["type A { x: String\n x: Int }", "graphql.duplicate"],
      ["schema { query: Missing }", "graphql.schema"],
      ['type A { x: "unterminated }', "graphql.syntax"],
    ];
    for (const [text, code] of errorCases) {
      writeFileSync(join(dir, "bad.graphql"), text);
      const result = await readGraphql(dir, "bad.graphql");
      assert.equal(result.snapshot, undefined);
      assert.equal(result.diagnostics.find((d) => d.id === code)?.pos?.file, "bad.graphql");
    }

    const missing = await readGraphql(dir, "missing.graphql");
    assert.equal(missing.diagnostics[0]?.id, "graphql.input");
    const outside = await readGraphql(dir, "../outside.graphql");
    assert.equal(outside.diagnostics[0]?.id, "graphql.input");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
