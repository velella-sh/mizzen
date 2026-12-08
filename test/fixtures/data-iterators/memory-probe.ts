/**
 * One memory measurement for `test/data-iterators-memory.test.ts`: it writes a source of `records` rows over eight
 * regions, loads the site with `--expose-gc`, forces a collection, and prints what the finished load still holds. The
 * aggregate collection is added only when the second argument is `agg`, so the difference between the two runs is the
 * aggregate's own retained cost.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../../src/config/load.ts";
import { loadCollections } from "../../../src/data/collections.ts";

const records = Number(process.argv[2]);
const aggregate = process.argv[3] === "agg";
const root = mkdtempSync(join(tmpdir(), "data-iterators-memory-"));
try {
  mkdirSync(join(root, "data"), { recursive: true });
  const rows: string[] = [];
  for (let index = 0; index < records; index++) rows.push(`- id: s${index}\n  region: r${index % 8}\n  amount: ${index}\n`);
  writeFileSync(join(root, "data/sales.yml"), rows.join(""));
  // The source is larger than the default limit, so it raises it exactly as a real site of this size would.
  const limits = `    limits:\n      records: ${records + 1}\n      bytes: ${rows.join("").length + 1024}\n`;
  const summary = aggregate
    ? "  summary:\n    source: sales\n    aggregate:\n      by: [region]\n      metrics:\n        orders: { op: count }\n        total: { op: sum, field: amount }\n"
    : "";
  writeFileSync(join(root, "mizzen.yml"), `collections:\n  sales:\n    source: data/sales.yml\n${limits}${summary}`);

  globalThis.gc?.();
  const { config } = loadConfig(root);
  const result = await loadCollections({ root, config });
  globalThis.gc?.();
  console.log(
    JSON.stringify({
      records,
      aggregate,
      summaryRecords: result.collections["summary"]?.records.length ?? 0,
      heldMb: Math.round((process.memoryUsage().heapUsed / 1048576) * 10) / 10,
    }),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
