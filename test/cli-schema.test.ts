/**
 * `schema/cli.schema.json` is the published shape of `mizzen agent schema cli`. The document the binary prints
 * validates against it, and the closed schema refuses an unknown top-level key, an unknown command field, an empty
 * phrase, a malformed argument, and a non-flag option, so a consumer can rely on the shape rather than parsing help.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { cliSchemaDocument } from "../src/cli/registry.ts";

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
const schema = JSON.parse(readFileSync(new URL("../schema/cli.schema.json", import.meta.url), "utf8")) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema) as ValidateFunction;

/** The document the installed binary prints for version 0.2.9. */
function document(): Record<string, any> {
  return cliSchemaDocument("0.2.9");
}

test("the schema is draft 2020-12, closed, and validates the real surface document", () => {
  assert.equal((schema as { $schema?: string }).$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal((schema as { additionalProperties?: boolean }).additionalProperties, false);
  assert.equal(validate(document()), true, JSON.stringify(validate.errors));
});

test("an unknown top-level key, command field, or bad command is refused", () => {
  assert.equal(validate({ ...document(), extra: true }), false);

  const [first, ...rest] = document().commands as Record<string, unknown>[];
  const badField = { ...document(), commands: [{ ...first, extra: 1 }, ...rest] };
  assert.equal(validate(badField), false);

  const emptyPhrase = { ...document(), commands: [{ ...first, phrase: "" }, ...rest] };
  assert.equal(validate(emptyPhrase), false);

  const badArg = { ...document(), commands: [{ ...first, args: ["dir"] }, ...rest] };
  assert.equal(validate(badArg), false);
});

test("an option that is not a --flag is refused", () => {
  assert.equal(validate({ ...document(), options: ["out"] }), false);
  assert.equal(validate({ ...document(), version: 2 }), false);
});
