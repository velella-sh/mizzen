import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DataIteratorReport } from "../../src/contracts/data-iterator.ts";
import type { CaseContext } from "./cases.ts";

/** Writes a site whose `catalog` collection transforms, whose `events` reads NDJSON, and whose `summary` aggregates. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": [
      "title: Lazy Data",
      "collections:",
      "  catalog:",
      "    source: data/catalog.yml",
      "    id: sku",
      "    transform:",
      "      steps:",
      "        - id: cents",
      "          op: unit",
      "          field: price",
      "          factor: 100",
      "          round: 0",
      "  events:",
      "    source: data/events.ndjson",
      "    id: id",
      "    transform:",
      "      steps:",
      "        - id: only-live",
      "          op: filter",
      "          where: { live: true }",
      "        - id: first-per-kind",
      "          op: dedupe",
      "          by: [kind]",
      "  summary:",
      "    source: catalog",
      "    aggregate:",
      "      by: [kind]",
      "      metrics:",
      "        orders: { op: count }",
      "        total: { op: sum, field: price }",
      "",
    ].join("\n"),
    "data/catalog.yml": "- sku: a\n  kind: band\n  price: 10\n- sku: b\n  kind: band\n  price: 12\n- sku: c\n  kind: lens\n  price: 7\n",
    "data/events.ndjson": '{"id":"e1","kind":"open","live":true}\n{"id":"e2","kind":"open","live":false}\n{"id":"e3","kind":"close","live":true}\n',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads the `iterators` report `data transform --json` prints, with the exact bytes it printed. */
function readReport(site: string, ctx: CaseContext): { report: DataIteratorReport; text: string } {
  const result = ctx.mizzen(["data", "transform", "--json"], site);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const document = JSON.parse(result.stdout) as { iterators?: { version?: number; collections?: DataIteratorReport["collections"] } };
  assert.ok(document.iterators, "the preview carried no iterators report");
  assert.equal(document.iterators.version, 1, "the report is not version 1");
  return { report: { collections: document.iterators.collections ?? [] }, text: result.stdout };
}

export function acceptDataIterators({ dir, mizzen }: CaseContext): string {
  const site = writeSite(dir);
  // NDJSON is read from a locked extraction, so lock it before the preview reads the site.
  const extracted = mizzen(["data", "extract"], site);
  assert.equal(extracted.status, 0, extracted.stderr || extracted.stdout);

  const first = readReport(site, { dir, mizzen });
  assert.deepEqual(first.report.collections.map((collection) => collection.name), ["catalog", "events", "summary"], "every collection, in config order");

  const catalog = first.report.collections.find((collection) => collection.name === "catalog")!;
  assert.equal(catalog.read, "whole");
  assert.deepEqual(catalog.operators.map((operator) => [operator.name, operator.mode]), [["transform:cents", "streaming"]]);

  const events = first.report.collections.find((collection) => collection.name === "events")!;
  assert.equal(events.read, "lines", "NDJSON is read line by line");
  assert.equal(events.records.read, 3);
  assert.equal(events.records.kept, 2, "the filter and the dedupe left two events");
  assert.deepEqual(events.operators.map((operator) => [operator.kind, operator.mode]), [["filter", "streaming"], ["dedupe", "streaming"]]);

  const summary = first.report.collections.find((collection) => collection.name === "summary")!;
  const aggregate = summary.operators.find((operator) => operator.kind === "aggregate")!;
  assert.equal(aggregate.mode, "blocking", "the aggregate blocks, keeping one accumulator per group");
  assert.equal(aggregate.buffered, 2, "two groups, so two accumulators");
  assert.ok(aggregate.buffered < summary.records.read, "the aggregate does not hold the source records");

  // A second run of the same scenario writes the same report bytes.
  const second = readReport(site, { dir, mizzen });
  assert.equal(second.text, first.text, "two runs write the same report bytes");

  // Every operator that streams holds one record; the one that blocks holds what it indexed.
  for (const collection of first.report.collections) {
    for (const operator of collection.operators) {
      if (operator.mode === "streaming") assert.equal(operator.buffered, 1, `${collection.name}/${operator.name} is streaming`);
    }
  }

  return `three collections (catalog whole, events lines, summary blocking); a filter and a dedupe stream one record each; the aggregate holds ${aggregate.buffered} accumulators, not ${summary.records.read} records; two runs write the same bytes`;
}
