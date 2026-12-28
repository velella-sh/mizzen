import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocument, type Node } from "yaml";
import type { DataRecord } from "../src/contracts/index.ts";
import { readText } from "../src/data/collections.ts";
import { fieldPositionsOf, keyPositionsOf, lineIndex, nodePos } from "../src/data/positions.ts";

test("JSON array records keep the parser's record, field, and key spans", () => {
  const text = [
    "[",
    '  {"id":"a 😀","title":"Line\\nBreak","nested":{"x":1},"list":[1,true],"none":null},',
    '  {"id":"b","title":"two"}',
    "]",
    "",
  ].join("\n");
  const diagnostics: Parameters<typeof readText>[5] = [];
  const records = readText("items", "_data/items.json", "_data/items.json", text, "id", diagnostics);
  assert.deepEqual(diagnostics, []);
  assert.equal(records?.length, 2);

  const document = parseDocument(text);
  const index = lineIndex(text);
  const expectedValues = JSON.parse(text) as Record<string, unknown>[];
  const items = (document.contents as { items: Node[] }).items;
  for (const [position, node] of items.entries()) {
    const record: DataRecord = records![position]!;
    assert.deepEqual(record.fields, expectedValues[position]);
    assert.deepEqual(record.position, nodePos(index, "_data/items.json", node));
    assert.deepEqual(record.fieldPositions, fieldPositionsOf(index, "_data/items.json", node));
    assert.deepEqual(record.keyPositions, keyPositionsOf(index, "_data/items.json", node));
  }
});

test("JSON mapping records keep their keyed record positions", () => {
  const text = '{\n  "a": {"title": "Alpha", "n": null},\n  "b": {"title": "Beta", "nested": [1, 2]}\n}\n';
  const diagnostics: Parameters<typeof readText>[5] = [];
  const records = readText("items", "_data/items.json", "_data/items.json", text, "id", diagnostics);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(records?.map((record) => record.id), ["a", "b"]);

  const document = parseDocument(text);
  const index = lineIndex(text);
  const pairs = (document.contents as { items: { key: Node; value: Node }[] }).items;
  for (const [position, pair] of pairs.entries()) {
    const record: DataRecord = records![position]!;
    assert.deepEqual(record.position, nodePos(index, "_data/items.json", pair.value));
    assert.deepEqual(record.fieldPositions, fieldPositionsOf(index, "_data/items.json", pair.value));
    assert.deepEqual(record.keyPositions, keyPositionsOf(index, "_data/items.json", pair.value));
  }
});

test("JSON record diagnostics keep their exact source spans", () => {
  const arrayText = '[1, {"id":"ok","n":null}]';
  const arrayDiagnostics: Parameters<typeof readText>[5] = [];
  const records = readText("items", "_data/items.json", "_data/items.json", arrayText, "id", arrayDiagnostics);
  assert.equal(records?.length, 1);
  assert.equal(arrayDiagnostics[0]?.id, "data.record-not-mapping");
  const arrayDoc = parseDocument(arrayText);
  const arrayIndex = lineIndex(arrayText);
  assert.deepEqual(
    arrayDiagnostics[0]?.pos,
    (() => {
      const span = nodePos(arrayIndex, "_data/items.json", (arrayDoc.contents as { items: Node[] }).items[0]!);
      return {
        file: span.file,
        line: span.startLine,
        column: span.startColumn,
        endLine: span.endLine,
        endColumn: span.endColumn,
      };
    })(),
  );

  const mappingText = '{\n  "bad": 1,\n  "good": {"title": "Good"}\n}\n';
  const mappingDiagnostics: Parameters<typeof readText>[5] = [];
  const mapped = readText("items", "_data/items.json", "_data/items.json", mappingText, "id", mappingDiagnostics);
  assert.deepEqual(mapped?.map((record) => record.id), ["good"]);
  assert.equal(mappingDiagnostics[0]?.id, "data.record-not-mapping");
  const mappingDoc = parseDocument(mappingText);
  const mappingIndex = lineIndex(mappingText);
  const badValue = (mappingDoc.contents as { items: { value: Node }[] }).items[0]!.value;
  assert.deepEqual(
    mappingDiagnostics[0]?.pos,
    (() => {
      const span = nodePos(mappingIndex, "_data/items.json", badValue);
      return {
        file: span.file,
        line: span.startLine,
        column: span.startColumn,
        endLine: span.endLine,
        endColumn: span.endColumn,
      };
    })(),
  );

  const scalarText = '"just a scalar"\n';
  const scalarDiagnostics: Parameters<typeof readText>[5] = [];
  assert.equal(readText("items", "_data/items.json", "_data/items.json", scalarText, "id", scalarDiagnostics), undefined);
  assert.equal(scalarDiagnostics[0]?.id, "data.collection-shape");
  const scalarDoc = parseDocument(scalarText);
  const scalarIndex = lineIndex(scalarText);
  assert.deepEqual(
    scalarDiagnostics[0]?.pos,
    (() => {
      const span = nodePos(scalarIndex, "_data/items.json", scalarDoc.contents as Node);
      return {
        file: span.file,
        line: span.startLine,
        column: span.startColumn,
        endLine: span.endLine,
        endColumn: span.endColumn,
      };
    })(),
  );
});

test("duplicate JSON object keys keep the invalid-json error instead of loading silently", () => {
  for (const text of ['[{"id":"a","x":1,"x":2}]', '{"a":{"x":1},"a":{"x":2}}']) {
    const diagnostics: Parameters<typeof readText>[5] = [];
    assert.equal(readText("items", "_data/items.json", "_data/items.json", text, "id", diagnostics), undefined, text);
    assert.equal(diagnostics[0]?.id, "data.invalid-json", text);
  }
});
