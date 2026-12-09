/**
 * `mizzen mcp --benchmark` (`0213-gateway-efficiency`, #2226): the runner measures all four cost cases, a concurrent
 * refresh batch walks the tree once, and the CLI prints the versioned report.
 *
 * The counts are the deterministic half of the report: startup and a snapshot rebuild each walk once and build once, a
 * read-only session walks once per call, and a concurrent batch walks once for the whole batch. The benchmark runs on a
 * scratch copy, so the site it measures is never written to.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main, parseArgs } from "../src/cli/index.ts";
import { runSessionBenchmark } from "../src/mcp/benchmark.ts";
import { SiteState } from "../src/mcp/site.ts";
import {
  readSessionBenchmarkReport,
  serializeSessionBenchmarkReport,
  SESSION_BENCHMARK_CASES,
} from "../src/runtime/session-benchmark.ts";

/** The tool modules the benchmark serves. */
const TOOLS = fileURLToPath(new URL("../src/mcp/tools/", import.meta.url));

/** A minimal theme, so the benchmark needs no checkout beside this one. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "bench", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** A two-page site with a stable config. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, "mizzen.yml"), "title: Bench\nurl: https://example.test\n");
  writeFileSync(join(site, "index.md"), "---\ntitle: Home\n---\n# Home\n");
  writeFileSync(join(site, "page-1.md"), "---\ntitle: Page 1\n---\n# Page 1\n");
  return site;
}

test("the benchmark measures the four cases and proves the coalesced work", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-benchmark-"));
  try {
    const theme = writeTheme(dir);
    const site = writeSite(dir);
    const report = await runSessionBenchmark({ root: site, themeRoot: theme, toolsDir: TOOLS, runs: 1, calls: 4, concurrency: 4 });

    // The report is a document a consumer may read: it round-trips through the contract.
    const parsed = readSessionBenchmarkReport(JSON.parse(serializeSessionBenchmarkReport(report)));
    assert.deepEqual(parsed.problems, []);
    assert.match(report.digest, /^[0-9a-f]{64}$/);
    assert.deepEqual(report.measurements.map((row) => row.case), [...SESSION_BENCHMARK_CASES]);

    const byCase = new Map(report.measurements.map((row) => [row.case, row] as const));
    // One open: one walk and one build.
    assert.deepEqual([byCase.get("startup")!.calls, byCase.get("startup")!.fingerprints, byCase.get("startup")!.rebuilds], [1, 1, 1]);
    // One changed rebuild: the refresh's walk is reused, so one walk and one build.
    assert.deepEqual([byCase.get("snapshot")!.calls, byCase.get("snapshot")!.fingerprints, byCase.get("snapshot")!.rebuilds], [1, 1, 1]);
    // Four sequential calls: one walk each, no build.
    assert.deepEqual([byCase.get("session")!.calls, byCase.get("session")!.fingerprints, byCase.get("session")!.rebuilds], [4, 4, 0]);
    // Four concurrent calls: one shared walk for the batch, no build.
    assert.deepEqual([byCase.get("concurrent")!.calls, byCase.get("concurrent")!.fingerprints, byCase.get("concurrent")!.rebuilds], [4, 1, 0]);

    // The benchmark copied the site: its bench pages and output never land in the source folder.
    assert.equal(existsSync(join(site, "bench-0.md")), false);
    assert.deepEqual(readdirSync(site).sort(), ["index.md", "mizzen.yml", "page-1.md"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrent refreshes share one walk and one rebuild", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-refresh-"));
  try {
    const theme = writeTheme(dir);
    const site = writeSite(dir);
    const state = await SiteState.open({ root: site, themeRoot: theme, defaultLayout: "doc" });
    try {
      assert.deepEqual(state.stats, { fingerprints: 1, rebuilds: 1 }, "open walks once and builds once");
      // Three callers that arrive together share one walk, and an unchanged site needs no build.
      assert.deepEqual(await Promise.all([state.refresh(), state.refresh(), state.refresh()]), [false, false, false]);
      assert.deepEqual(state.stats, { fingerprints: 2, rebuilds: 1 }, "the batch walked once");
      // After a change, the same coalescing gives one walk and one build for the whole batch.
      writeFileSync(join(site, "page-2.md"), "---\ntitle: Page 2\n---\n# Page 2\n");
      assert.deepEqual(await Promise.all([state.refresh(), state.refresh()]), [true, true]);
      assert.deepEqual(state.stats, { fingerprints: 3, rebuilds: 2 }, "the changed batch walked and built once");
    } finally {
      await state.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the mcp parser takes the benchmark flags and refuses bad input", () => {
  assert.deepEqual(parseArgs(["mcp", "--benchmark", "--runs", "1"]), {
    options: { command: "mcp", root: ".", allowEdits: false, benchmark: true, runs: 1 },
  });
  assert.deepEqual(parseArgs(["mcp", "--runs", "0", "--benchmark"]), { error: "--runs must be a whole number of at least 1, not 0" });
  assert.deepEqual(parseArgs(["mcp", "--runs", "2"]), { error: "--runs needs --benchmark" });
  assert.deepEqual(parseArgs(["mcp", "--runs"]), { error: "--runs needs a value" });
  assert.deepEqual(parseArgs(["mcp", "--benchmark", "--nope"]), { error: "unknown option for mcp: --nope" });
});

test("mizzen mcp --benchmark prints a valid versioned report and exits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-cli-benchmark-"));
  try {
    const theme = writeTheme(dir);
    const site = writeSite(dir);
    const writes: string[] = [];
    const errors: string[] = [];
    const code = await main(["mcp", site, "--theme", theme, "--benchmark", "--runs", "1"], {
      write: (text) => writes.push(text),
      error: (message) => errors.push(message),
      log: () => {},
    });
    assert.equal(code, 0, errors.join("\n"));
    const parsed = readSessionBenchmarkReport(JSON.parse(writes.join("")));
    assert.deepEqual(parsed.problems, []);
    assert.equal(parsed.report!.version, 1);
    assert.deepEqual(parsed.report!.measurements.map((row) => row.case), [...SESSION_BENCHMARK_CASES]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
