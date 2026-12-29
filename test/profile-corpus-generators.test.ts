/**
 * The profile-corpus generators and large-site script (#2686, #2701): their file/byte/write ceilings round-trip through
 * the corpus reader, and a missing `--corpus` file is a clean usage error with no build.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { aggregate, corpusOf } from "../scripts/profile-corpus.ts";
import { buildProfileReport, readProfileCorpus } from "../src/pipeline/profile.ts";
import { BUILD_STAGE_ORDER } from "../src/pipeline/stages.ts";

test("the corpus generator rounds-trips write, file, and per-output byte ceilings", () => {
  const report = buildProfileReport({
    cached: false,
    totalMs: 1_000,
    writeMs: 120,
    stageMs: Object.fromEntries(BUILD_STAGE_ORDER.map((id) => [id, id === "model" ? 200 : 10])) as Record<(typeof BUILD_STAGE_ORDER)[number], number>,
    substageMs: { "model-build": 100, drift: 20, trust: 20, tools: 10, "render-settings": 30, social: 10, other: 10 },
    outputMs: [
      { name: "search", ms: 50, files: 8, bytes: 1_000 },
      { name: "related", ms: 20, files: 2, bytes: 2_000 },
    ],
    pages: 7,
    renderedPages: 7,
    cachedPages: 0,
    files: 100,
    bytes: 50_000,
  });
  const aggregated = aggregate([report, report, report]);
  assert.equal(aggregated.writeMs, 120);
  assert.equal(aggregated.files, 100);
  assert.equal(aggregated.bytes, 50_000);
  assert.equal(aggregated.outputs.find((output) => output.name === "search")?.files, 8);

  const text = corpusOf("fixtures/example", aggregated, 2);
  const read = readProfileCorpus(text, "example.json");
  assert.deepEqual(read.problems, []);
  const budgets = read.corpus!.budgets;
  assert.equal(budgets.writeMs, 340, "writeMs uses the millisecond ceiling with slack");
  assert.equal(budgets.files, 200);
  assert.equal(budgets.bytes, 100_000);
  assert.equal(budgets.outputFiles?.["search"], 16);
  assert.equal(budgets.outputBytes?.["related"], 4_000);
});

test("profile-large-site --corpus reports a missing file with exit code 2 and no build", () => {
  const script = fileURLToPath(new URL("../scripts/profile-large-site.ts", import.meta.url));
  const parent = mkdtempSync(join(tmpdir(), "profile-large-missing-"));
  try {
    const run = spawnSync(process.execPath, [script, "--corpus", join(parent, "missing.json")], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /does not exist; record it with --write/);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
