/**
 * The Lazy Data Processing behavior (`0211-data-iterators`, #2137): `mizzen data transform --json` reports how each
 * collection's records were read and processed, and the report shows that a transformation step and an aggregation
 * process a record at a time. The aggregation test is the load-bearing one: a summary over a large source keeps one
 * accumulator per group, never the records it summarized, so its peak memory does not grow with the source's size.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config/load.ts";
import { loadCollections } from "../src/data/collections.ts";
import type { DataIteratorReport } from "../src/contracts/data-iterator.ts";

const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "data-iterators-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function run(args: readonly string[], cwd: string) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

async function reportOf(root: string): Promise<DataIteratorReport> {
  // An NDJSON or SQLite source is read from a locked extraction, so lock it before a load reads the site.
  const extracted = run(["data", "extract"], root);
  assert.equal(extracted.status, 0, extracted.stderr || extracted.stdout);
  const { config } = loadConfig(root);
  const result = await loadCollections({ root, config });
  const report = JSON.parse(run(["data", "transform", "--json"], root).stdout) as { iterators: { version: number; collections: DataIteratorReport["collections"] } };
  assert.equal(report.iterators.version, 1);
  // The in-process loader and the CLI report agree on the same collections.
  assert.deepEqual(report.iterators.collections.map((collection) => collection.name), result.iterators.map((entry) => entry.name));
  return { collections: report.iterators.collections };
}

test("a transformation step streams: every rule holds one record, even a filter and a dedupe", async () => {
  const root = tree({
    "mizzen.yml": [
      "collections:",
      "  items:",
      "    source: data/items.ndjson",
      "    id: slug",
      "    transform:",
      "      steps:",
      "        - id: only-live",
      "          op: filter",
      "          where: { live: true }",
      "        - id: first-per-name",
      "          op: dedupe",
      "          by: [name]",
      "        - id: cents",
      "          op: unit",
      "          field: price",
      "          factor: 100",
      "          round: 0",
      "",
    ].join("\n"),
    "data/items.ndjson": [
      '{"slug":"a","name":"Anvil","price":10,"live":true}',
      '{"slug":"b","name":"Anvil","price":12,"live":true}',
      '{"slug":"c","name":"Bell","price":7,"live":false}',
      "",
    ].join("\n"),
  });
  try {
    const report = await reportOf(root);
    const items = report.collections.find((collection) => collection.name === "items")!;
    assert.equal(items.read, "lines", "an NDJSON source is read line by line");
    assert.equal(items.records.read, 3);
    assert.equal(items.records.kept, 1, "the filter and the dedupe left one record");
    assert.deepEqual(items.operators.map((operator) => [operator.name, operator.kind, operator.mode]), [
      ["transform:only-live", "filter", "streaming"],
      ["transform:first-per-name", "dedupe", "streaming"],
      ["transform:cents", "transform", "streaming"],
    ]);
    for (const operator of items.operators) assert.equal(operator.buffered, 1, `${operator.name} holds one record`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an aggregation blocks on one accumulator per group, not on the records it summarized", async () => {
  // 2,000 records over 4 regions: the source is large, the summary is four records, and the accumulator holds four.
  const records: string[] = [];
  for (let index = 0; index < 2_000; index++) {
    records.push(`- id: s${index}\n  region: region-${index % 4}\n  amount: ${index}\n`);
  }
  const root = tree({
    "mizzen.yml": [
      "collections:",
      "  sales:",
      "    source: data/sales.yml",
      "  summary:",
      "    source: sales",
      "    aggregate:",
      "      by: [region]",
      "      metrics:",
      "        orders: { op: count }",
      "        total: { op: sum, field: amount }",
      "",
    ].join("\n"),
    "data/sales.yml": records.join(""),
  });
  try {
    const report = await reportOf(root);
    const summary = report.collections.find((collection) => collection.name === "summary")!;
    // The aggregate read every source record and kept four groups.
    assert.equal(summary.records.read, 2_000, "the source's records");
    assert.equal(summary.records.kept, 4, "four groups");
    const aggregate = summary.operators.find((operator) => operator.kind === "aggregate")!;
    assert.equal(aggregate.mode, "blocking");
    // The buffered count is the number of groups, not the 2,000 source records: one accumulator per group.
    assert.equal(aggregate.buffered, 4, "one accumulator per group, not one record per source row");
    assert.ok(aggregate.buffered < summary.records.read, "the aggregate does not hold the source records");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a join blocks on the source records it indexes, and a plain collection streams its whole file", async () => {
  const root = tree({
    "mizzen.yml": [
      "collections:",
      "  catalog:",
      "    source: data/catalog.yml",
      "    id: sku",
      "    join:",
      "      key: sku",
      "      sources:",
      "        - collection: inventory",
      "          fields: { stock: stock }",
      "  inventory:",
      "    source: data/inventory.yml",
      "    id: sku",
      "",
    ].join("\n"),
    "data/catalog.yml": "- sku: a\n  name: Anvil\n- sku: b\n  name: Bell\n",
    "data/inventory.yml": "- sku: a\n  stock: 5\n- sku: b\n  stock: 0\n- sku: c\n  stock: 9\n",
  });
  try {
    const report = await reportOf(root);
    const catalog = report.collections.find((collection) => collection.name === "catalog")!;
    assert.equal(catalog.read, "whole");
    const join = catalog.operators.find((operator) => operator.kind === "join")!;
    assert.equal(join.mode, "blocking");
    assert.equal(join.buffered, 3, "the join holds the three inventory records it indexed");
    // A plain collection with no rules reads its whole file and holds nothing beyond its own records.
    const inventory = report.collections.find((collection) => collection.name === "inventory")!;
    assert.deepEqual(inventory.operators, []);
    assert.equal(inventory.read, "whole");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the text preview names each collection's read kind, record counts, and blocking steps", () => {
  const root = tree({
    "mizzen.yml": "collections:\n  items:\n    source: data/items.yml\n    id: slug\n    transform:\n      steps:\n        - id: cents\n          op: unit\n          field: price\n          factor: 100\n",
    "data/items.yml": "- slug: a\n  price: 2\n",
  });
  try {
    const result = run(["data", "transform", "items"], root);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /items: read whole \(1 records, 1 kept\), 1 steps, 0 blocking/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the report names every collection, in config order, whether or not it declares rules", () => {
  const root = tree({
    "mizzen.yml": [
      "collections:",
      "  plain:",
      "    source: data/plain.yml",
      "  items:",
      "    source: data/items.yml",
      "    id: slug",
      "    transform:",
      "      steps:",
      "        - id: cents",
      "          op: unit",
      "          field: price",
      "          factor: 100",
      "",
    ].join("\n"),
    "data/plain.yml": "- id: p\n  name: Plain\n",
    "data/items.yml": "- slug: a\n  price: 2\n",
  });
  try {
    const report = JSON.parse(run(["data", "transform", "--json"], root).stdout) as { iterators: { collections: { name: string }[] } };
    assert.deepEqual(report.iterators.collections.map((collection) => collection.name), ["plain", "items"], "config order, every collection");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the same site writes the same report twice", () => {
  const files = {
    "mizzen.yml": "collections:\n  items:\n    source: data/items.yml\n    id: slug\n    transform:\n      steps:\n        - id: cents\n          op: unit\n          field: price\n          factor: 100\n",
    "data/items.yml": "- slug: a\n  price: 2\n- slug: b\n  price: 3\n",
  };
  const first = tree(files);
  const second = tree(files);
  try {
    const a = readFileSync(join(first, "data/items.yml"), "utf8");
    const b = readFileSync(join(second, "data/items.yml"), "utf8");
    assert.equal(a, b);
    assert.equal(run(["data", "transform", "--json"], first).stdout, run(["data", "transform", "--json"], second).stdout, "two runs write the same bytes");
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
  }
});
