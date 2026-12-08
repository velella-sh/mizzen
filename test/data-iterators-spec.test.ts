/**
 * The Lazy Data Processing contract, checked against the fixtures the implementation and the installed case read. A
 * streaming report names one source read whole and one read line by line, and every step emits a record as it reads
 * it; the blocking report names an aggregate and a join, each holding what it indexed; the invalid fixture pins one
 * positioned problem for every shape this version refuses. The valid fixtures are also validated against the
 * published JSON schema, so a schema the package ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { DATA_ITERATOR_VERSION } from "../src/contracts/version.ts";
import type { DataIteratorReport } from "../src/contracts/data-iterator.ts";
import {
  DATA_ITERATOR_OPERATOR_KINDS,
  DATA_ITERATOR_READS,
  dataIteratorReportOf,
  operatorKindOf,
  operatorModeOf,
  parseDataIteratorReport,
  readKindOf,
  serializeDataIteratorReport,
} from "../src/data/iterators.ts";

const DIR = new URL("./fixtures/verified-change/data-iterators/", import.meta.url);

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly report: boolean;
  readonly reads?: readonly string[];
  readonly blocking?: readonly { readonly collection: string; readonly mode: string; readonly buffered: number }[];
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(new URL("expected.json", DIR), "utf8")) as {
  readonly version: number;
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in report as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, DIR), "utf8"));
}

test("the fixture set pins the version this release writes", () => {
  assert.equal(EXPECTED.version, DATA_ITERATOR_VERSION);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["streaming", "blocking", "invalid"]);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/data-iterators.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const report = fixture(entry.input);
    assert.equal(validate(report), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("report-invalid.json")), false, "the schema refuses the invalid report");
});

test("each valid fixture parses to exactly the report it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.report)) {
    const parsed = parseDataIteratorReport(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const report = parsed.report as DataIteratorReport;
    assert.deepEqual(report.collections.map((collection) => collection.read), entry.reads, `${entry.input}: reads`);
    // A streaming step holds exactly the record it works on; a blocking step holds what it indexed.
    for (const collection of report.collections) {
      for (const operator of collection.operators) {
        if (operator.mode === "streaming") assert.equal(operator.buffered, 1, `${collection.name}/${operator.name}: a streaming step holds one record`);
        else assert.ok(operator.buffered >= 1, `${collection.name}/${operator.name}: a blocking step holds what it indexed`);
      }
    }
    const blocking = report.collections.flatMap((collection) =>
      collection.operators
        .filter((operator) => operator.mode === "blocking")
        .map((operator) => ({ collection: collection.name, mode: operator.mode, buffered: operator.buffered })),
    );
    assert.deepEqual(blocking, entry.blocking, `${entry.input}: blocking steps`);
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseDataIteratorReport(fixture("report-invalid.json"));
  assert.equal(parsed.report, undefined, "a shape problem stops the report");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

test("the reader refuses an unknown version, an unknown key, and a value that is not an object", () => {
  const base = fixture("report-streaming.json") as Record<string, unknown>;
  assert.deepEqual(parseDataIteratorReport({ ...base, version: 2 }).problems.map((problem) => problem.code), ["data-iterator.version"]);
  assert.deepEqual(parseDataIteratorReport(null).problems.map((problem) => problem.code), ["data-iterator.type"]);
  assert.equal(parseDataIteratorReport([]).problems[0]!.path, "");
  const notAList = { version: 1, collections: "nope" };
  const problems = parseDataIteratorReport(notAList).problems;
  assert.deepEqual(problems.map((problem) => problem.code), ["data-iterator.type"]);
  assert.equal(problems[0]!.path, "/collections");
});

test("an operator kind and a read kind name exactly what this version knows", () => {
  assert.deepEqual(DATA_ITERATOR_OPERATOR_KINDS, ["transform", "filter", "select", "remove", "dedupe", "join", "aggregate"]);
  assert.deepEqual(DATA_ITERATOR_READS, ["whole", "lines", "rows"]);
  assert.deepEqual(readKindOf("lines"), "lines");
  assert.deepEqual(readKindOf("rows"), "rows");
  assert.deepEqual(readKindOf("yaml"), "whole");
  assert.deepEqual(readKindOf("json"), "whole");
  assert.deepEqual(readKindOf("csv"), "whole");
  // Only a join and an aggregation must read ahead; every transformation step is record at a time.
  for (const kind of DATA_ITERATOR_OPERATOR_KINDS) {
    assert.equal(operatorModeOf(kind), kind === "join" || kind === "aggregate" ? "blocking" : "streaming", `${kind} mode`);
  }
  assert.equal(operatorKindOf("filter"), "filter");
  assert.equal(operatorKindOf("select"), "select");
  assert.equal(operatorKindOf("remove"), "remove");
  assert.equal(operatorKindOf("dedupe"), "dedupe");
  assert.equal(operatorKindOf("cast"), "transform");
  assert.equal(operatorKindOf("unit"), "transform");
});

test("the report is byte-identical for equal facts and holds collections in the order it was given", () => {
  const first = dataIteratorReportOf([
    {
      name: "a",
      source: "data/a.yml",
      read: "whole",
      records: { read: 2, kept: 1 },
      operators: [{ name: "transform:x", kind: "transform", mode: "streaming", buffered: 1 }],
    },
    {
      name: "b",
      source: "data/b.yml",
      read: "whole",
      records: { read: 0, kept: 0 },
      operators: [],
    },
  ]);
  // The facts order is the config order; the report keeps it, never sorting by name.
  assert.deepEqual(first.collections.map((collection) => collection.name), ["a", "b"]);
  const again = dataIteratorReportOf([
    {
      name: "a",
      source: "data/a.yml",
      read: "whole",
      records: { read: 2, kept: 1 },
      operators: [{ name: "transform:x", kind: "transform", mode: "streaming", buffered: 1 }],
    },
    {
      name: "b",
      source: "data/b.yml",
      read: "whole",
      records: { read: 0, kept: 0 },
      operators: [],
    },
  ]);
  assert.equal(serializeDataIteratorReport(first), serializeDataIteratorReport(again), "equal facts write the same bytes");
  assert.ok(serializeDataIteratorReport(first).endsWith("\n"), "the document ends with one LF");
});
