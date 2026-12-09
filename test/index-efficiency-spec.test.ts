// acc-0213-index-efficiency-1: the Index and Sync Efficiency report is a versioned, closed document. A valid report
// reads without a problem; an unknown key, a wrong version, a malformed digest, or a count that is not a non-negative
// integer is refused at its JSON Pointer. The stored provider-neutral index is read with the same rules, so a build can
// hand exactly what it wrote to the next sync.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { SEARCH_EFFICIENCY_VERSION } from "../src/contracts/version.ts";
import type { SearchDocument, SearchIndex } from "../src/contracts/index.ts";
import { indexOf } from "../src/outputs/search-index.ts";
import {
  readSearchEfficiencyReport,
  readSearchIndex,
  searchEfficiencyReport,
  serializeSearchEfficiencyReport,
  serializeSearchIndex,
} from "../src/search-efficiency/report.ts";

const FIXTURE = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/verified-change/index-efficiency/${name}`, import.meta.url)), "utf8"));
const expected = FIXTURE("expected.json") as {
  valid: string[];
  storedIndex: string;
  invalid: { file: string; problems: [string, string][] }[];
};

const read = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/verified-change/index-efficiency/${name}`, import.meta.url)), "utf8"));

/** One document the index holds; only the fields a diff reads differ between cases. */
function document(id: string, text: string): SearchDocument {
  return {
    id,
    url: `/${id}/`,
    block: null,
    lang: "en",
    version: null,
    visibility: "public",
    title: id,
    text,
    facets: {},
  };
}

/** An index from documents, with the digest the real builder writes. */
function index(documents: readonly SearchDocument[]): SearchIndex {
  return indexOf([], documents);
}

test("the efficiency report is version 1 and the fixtures pin the valid and invalid cases", () => {
  assert.equal(SEARCH_EFFICIENCY_VERSION, 1);
  assert.equal(expected.valid.length, 2);
  assert.equal(expected.invalid.length, 1);
});

test("a first report and an incremental report read without a problem and keep their values", () => {
  const first = readSearchEfficiencyReport(FIXTURE("report-first.json"));
  assert.deepEqual(first.problems, []);
  assert.equal(first.report?.index.documents, 2);
  assert.equal(first.report?.pagefind.mode, "records");
  assert.equal(first.report?.pagefind.reused, false);
  assert.equal(first.report?.previous, null);
  assert.equal(first.report?.change, null);

  const incremental = readSearchEfficiencyReport(FIXTURE("report-incremental.json"));
  assert.deepEqual(incremental.problems, []);
  assert.equal(incremental.report?.pagefind.reused, true);
  assert.equal(incremental.report?.previous?.documents, 2);
  assert.deepEqual(incremental.report?.change, { added: 1, updated: 0, deleted: 0, unchanged: 2 });
});

test("an invalid report is refused at every wrong value, sorted by path then code", () => {
  const result = readSearchEfficiencyReport(FIXTURE("report-invalid.json"));
  assert.equal(result.report, undefined);
  const problems = result.problems.map((entry) => [entry.path, entry.code]);
  assert.deepEqual(problems, expected.invalid[0]!.problems);
  for (const problem of result.problems) assert.notEqual(problem.message, "", `${problem.path} explains itself`);
});

test("a report that compares nothing, or compares without saying what it compared, is refused", () => {
  const first = FIXTURE("report-first.json") as Record<string, unknown>;
  const changed = { ...first, change: { added: 0, updated: 0, deleted: 0, unchanged: 0 } };
  assert.ok(
    readSearchEfficiencyReport(changed).problems.some(
      (problem) => problem.path === "/change" && problem.code === "search-efficiency.field",
    ),
    "change without a previous index is refused",
  );
  const previous = { ...first, previous: { digest: "a".repeat(64), documents: 2 } };
  assert.ok(
    readSearchEfficiencyReport(previous).problems.some(
      (problem) => problem.path === "/change" && problem.code === "search-efficiency.field",
    ),
    "a previous index without a change is refused",
  );
});

test("a value that is not an object is one problem, and an unknown top-level key names itself", () => {
  for (const value of [null, 7, "report", []]) {
    assert.equal(readSearchEfficiencyReport(value).report, undefined);
    assert.deepEqual(readSearchEfficiencyReport(value).problems.map((problem) => problem.code), ["search-efficiency.type"]);
  }
  const extra = { ...(FIXTURE("report-first.json") as Record<string, unknown>), future: true };
  assert.deepEqual(
    readSearchEfficiencyReport(extra).problems.map((problem) => [problem.path, problem.code]),
    [["/future", "search-efficiency.unknown-key"]],
  );
});

test("a stored index round-trips through its reader and serializer byte for byte", () => {
  const stored = readSearchIndex(FIXTURE(expected.storedIndex));
  assert.deepEqual(stored.problems, []);
  assert.equal(stored.index?.documents.length, 2);
  assert.equal(stored.index?.documents[1]?.visibility instanceof Array, true);
  const text = serializeSearchIndex(stored.index!);
  assert.equal(text, `${JSON.stringify(stored.index, null, 2)}\n`);
  assert.deepEqual(readSearchIndex(JSON.parse(text)).index, stored.index);
});

test("a stored index with a wrong version, digest, or document is refused at its pointer", () => {
  const broken = structuredClone(FIXTURE(expected.storedIndex)) as {
    version: number;
    digest: string;
    documents: Record<string, unknown>[];
  };
  broken.version = 2;
  broken.digest = "short";
  delete broken.documents[0]!.url;
  broken.documents[1]!.future = true;
  const result = readSearchIndex(broken);
  assert.equal(result.index, undefined);
  assert.deepEqual(
    result.problems.map((problem) => [problem.path, problem.code]),
    [
      ["/digest", "search-efficiency.index-digest"],
      ["/documents/0/url", "search-efficiency.index-document"],
      ["/documents/1/future", "search-efficiency.unknown-key"],
      ["/version", "search-efficiency.index-version"],
    ],
  );
});

test("a stored document with no fields is refused once per field, and a non-object part names itself", () => {
  const empty = {
    version: 1,
    audience: [],
    digest: "a".repeat(64),
    documents: [{}],
  };
  const document = readSearchIndex(empty);
  assert.equal(document.index, undefined);
  assert.deepEqual(
    document.problems.map((problem) => problem.path),
    [
      "/documents/0/block",
      "/documents/0/facets",
      "/documents/0/id",
      "/documents/0/lang",
      "/documents/0/text",
      "/documents/0/title",
      "/documents/0/url",
      "/documents/0/version",
      "/documents/0/visibility",
    ],
  );
  for (const problem of document.problems) assert.equal(problem.code, "search-efficiency.index-document");

  const parts = readSearchEfficiencyReport({ version: 1, index: null, pagefind: null, previous: 0, change: 0 });
  assert.deepEqual(
    parts.problems.map((problem) => [problem.path, problem.code]),
    [
      ["/change", "search-efficiency.type"],
      ["/index", "search-efficiency.type"],
      ["/pagefind", "search-efficiency.type"],
      ["/previous", "search-efficiency.type"],
    ],
  );
});

test("the builder counts the same difference a sync sends, and a first build compares nothing", () => {
  const a = document("en:a.md", "A");
  const b = document("en:b.md", "B");
  const previous = index([a, b]);

  const first = searchEfficiencyReport({
    index: previous,
    previous: null,
    pagefind: { mode: "records", records: 2, reused: false },
  });
  assert.equal(first.previous, null);
  assert.equal(first.change, null);
  assert.equal(first.index.digest, previous.digest);
  assert.equal(first.index.documents, 2);

  const next = index([a, document("en:b.md", "B changed"), document("en:c.md", "C")]);
  const incremental = searchEfficiencyReport({
    index: next,
    previous,
    pagefind: { mode: "records", records: 3, reused: true },
  });
  assert.deepEqual(incremental.previous, { digest: previous.digest, documents: 2 });
  assert.deepEqual(incremental.change, { added: 1, updated: 1, deleted: 0, unchanged: 1 });

  const removed = searchEfficiencyReport({
    index: index([a]),
    previous,
    pagefind: { mode: "records", records: 1, reused: false },
  });
  assert.deepEqual(removed.change, { added: 0, updated: 0, deleted: 1, unchanged: 1 });
});

test("the report serializes deterministically, with one trailing LF", () => {
  const report = readSearchEfficiencyReport(FIXTURE("report-incremental.json")).report!;
  const text = serializeSearchEfficiencyReport(report);
  assert.equal(text, `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(readSearchEfficiencyReport(JSON.parse(text)).report, report);
});

test("the published schema accepts both valid reports and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(
    readFileSync(fileURLToPath(new URL("../schema/search-efficiency.schema.json", import.meta.url)), "utf8"),
  ) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  for (const name of expected.valid) assert.equal(validate(read(name)), true, `${name}: ${JSON.stringify(validate.errors)}`);
  assert.equal(validate(read("report-invalid.json")), false, "the invalid report is refused by the schema too");
});
