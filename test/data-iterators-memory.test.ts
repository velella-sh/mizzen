/**
 * The Lazy Data Processing memory property (`0211-data-iterators`, #2137): a summary keeps one accumulator per group,
 * not the records it summarized. The test loads the same source twice in a separate process, once with an aggregate
 * collection and once without, forces a garbage collection, and compares the heap each leaves behind. The aggregate
 * adds a few hundred kilobytes for eight accumulators where holding its 160,000 source records would add about fifty
 * megabytes, so the retained cost of aggregating does not grow with the source.
 *
 * Peak RSS would not show this: parsing the YAML source dominates it, so the test measures the memory a finished load
 * still holds, which is the accumulator and the summary records, never the source rows.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PROBE = fileURLToPath(new URL("./fixtures/data-iterators/memory-probe.ts", import.meta.url));

interface Probe {
  readonly records: number;
  readonly aggregate: boolean;
  readonly summaryRecords: number;
  readonly heldMb: number;
}

/** Loads `records` rows over eight regions, with an aggregate collection only when `aggregate` is set. */
function probe(records: number, aggregate: boolean): Probe {
  const result = spawnSync(process.execPath, ["--expose-gc", "--no-warnings", PROBE, String(records), aggregate ? "agg" : "plain"], {
    encoding: "utf8",
    timeout: 300_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split("\n").at(-1) as string) as Probe;
}

test("an aggregate keeps one accumulator per group, so its retained memory does not grow with the source", () => {
  const records = 160_000;
  const plain = probe(records, false);
  const aggregated = probe(records, true);

  // The summary is eight records, one per region, whatever the source's size.
  assert.equal(aggregated.summaryRecords, 8, "one summary record per region");
  assert.equal(plain.summaryRecords, 0);

  // Holding 160,000 records costs tens of megabytes; the eight accumulators cost a fraction of one. The bound leaves
  // room for the summary records and a slower or busier machine, and still fails if the aggregate keeps its source.
  const addedMb = aggregated.heldMb - plain.heldMb;
  const sourceMb = plain.heldMb;
  assert.ok(
    addedMb < sourceMb / 4,
    `the aggregate added ${addedMb.toFixed(1)} MB to the ${sourceMb.toFixed(1)} MB the source holds, which means it kept the source records`,
  );
  assert.ok(addedMb < 20, `the aggregate added ${addedMb.toFixed(1)} MB; eight accumulators should add far less`);
});
