// acc-0210-real-world-corpus-1: the baseline contract is version 1 and reads cleanly, the checked-in baseline is the
// document the reader accepts, and each invalid baseline is refused whole with exactly the recorded code and JSON Pointer.
// The published schema accepts the valid baseline and rejects every invalid one, so the document format a consumer reads
// and the reader an engine runs cannot drift.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class, ValidateFunction } from "ajv/dist/2020.js";
import { REAL_WORLD_CORPUS_VERSION } from "../src/contracts/index.ts";
import { REAL_WORLD_CORPUS_FORMAT, readRealWorldCorpus } from "../src/import/corpus.ts";

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;

const DIR = fileURLToPath(new URL("./fixtures/verified-change/real-world-corpus/", import.meta.url));
const SCHEMA = JSON.parse(readFileSync(new URL("../schema/real-world-corpus.schema.json", import.meta.url), "utf8")) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(SCHEMA) as ValidateFunction;

interface Expected {
  readonly version: number;
  readonly baseline: string;
  readonly cases: readonly {
    readonly id: string;
    readonly fixture: string;
    readonly codes: readonly string[];
    readonly paths: readonly string[];
    /** Whether the published schema accepts the file; JSON Schema cannot express sort order, so `unsorted` passes it. */
    readonly schema: boolean;
  }[];
}

/** Reads one checked-in fixture as decoded JSON. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

test("the baseline contract is version 1 and the checked-in baseline is the document the reader accepts", () => {
  const expected = fixture<Expected>("expected.json");
  assert.equal(expected.version, REAL_WORLD_CORPUS_VERSION);
  assert.equal(REAL_WORLD_CORPUS_VERSION, 1);

  const text = readFileSync(join(DIR, expected.baseline), "utf8");
  const parsed = JSON.parse(text) as { format?: string };
  assert.equal(parsed.format, REAL_WORLD_CORPUS_FORMAT);
  const built = readRealWorldCorpus(parsed);
  assert.deepEqual(built.problems, []);
  assert.ok(built.corpus !== undefined);
  assert.equal(validate(parsed), true, JSON.stringify(validate.errors));
});

test("each invalid baseline is refused whole with exactly the recorded code and pointer", () => {
  const expected = fixture<Expected>("expected.json");
  for (const entry of expected.cases) {
    const value = fixture<unknown>(entry.fixture);
    const built = readRealWorldCorpus(value);
    assert.equal(built.corpus, undefined, `${entry.id} is refused whole`);
    assert.deepEqual(built.problems.map((problem) => problem.code), entry.codes, entry.id);
    assert.deepEqual(built.problems.map((problem) => problem.path), entry.paths, entry.id);
    for (const problem of built.problems) assert.notEqual(problem.message.trim(), "", `${entry.id} names what is wrong`);
    assert.equal(validate(value), entry.schema, `${entry.id} matches the published schema's verdict`);
  }
});

test("an invalid baseline differs from the accepted one by exactly what its id says", () => {
  const expected = fixture<Expected>("expected.json");
  const baseline = fixture<Record<string, unknown>>(expected.baseline);

  const unknown = fixture<{ cases: Record<string, unknown>[] }>("baseline.unknown-key.json");
  const { surprise: _extra, ...first } = unknown.cases[0]!;
  assert.deepEqual({ ...unknown, cases: [first, ...unknown.cases.slice(1)] }, baseline, "unknown-key adds only `surprise`");

  const version = fixture<Record<string, unknown>>("baseline.version.json");
  assert.deepEqual({ ...version, version: baseline.version }, baseline, "version changes only `version`");

  const unsorted = fixture<{ cases: unknown[] }>("baseline.unsorted.json");
  assert.deepEqual({ ...unsorted, cases: [unsorted.cases[1], unsorted.cases[0], ...unsorted.cases.slice(2)] }, baseline, "unsorted swaps only the first two cases");
});

test("a document that is not a baseline object is refused with its own code", () => {
  for (const value of [null, [], "baseline", 7]) {
    const built = readRealWorldCorpus(value);
    assert.equal(built.corpus, undefined);
    assert.deepEqual(built.problems.map((problem) => problem.code), ["real-world-corpus.invalid"]);
  }
});
