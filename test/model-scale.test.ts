import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { write } from "../fixtures/data-large/generate.ts";
import { buildModel } from "../src/model/build.ts";

test("model time stays near-linear from 1000 to 2000 record pages", async () => {
  const roots = new Map<number, string>();
  try {
    for (const records of [100, 1000, 2000]) {
      const root = mkdtempSync(join(tmpdir(), `mizzen-model-scale-${records}-`));
      write(root, records);
      roots.set(records, root);
    }
    const measure = async (records: number): Promise<{ readonly ms: number; readonly pages: number }> => {
      const started = performance.now();
      const result = await buildModel(roots.get(records)!);
      const ms = performance.now() - started;
      assert.deepEqual(result.diagnostics.filter((finding) => finding.severity === "error"), []);
      return { ms, pages: result.site.pages.length };
    };
    // Warm the module and plugin loaders so the first measured build does not pay for them.
    await measure(100);
    const small: number[] = [];
    const large: number[] = [];
    let largePages = 0;
    for (let run = 0; run < 2; run++) {
      small.push((await measure(1000)).ms);
      const measured = await measure(2000);
      large.push(measured.ms);
      largePages = measured.pages;
    }
    const smallMs = Math.min(...small);
    const largeMs = Math.min(...large);
    assert.ok(smallMs > 0 && largeMs > 0);
    // Doubling the records should stay close to doubling the time; quadratic scaling would be about four times.
    assert.ok(largeMs <= smallMs * 3, `2000 records took ${largeMs.toFixed(0)} ms vs ${smallMs.toFixed(0)} ms for 1000`);
    assert.ok(largePages > 2000);
  } finally {
    for (const root of roots.values()) rmSync(root, { recursive: true, force: true });
  }
});
