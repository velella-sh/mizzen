/**
 * The `acc-0213-gateway-efficiency` acceptance case (#2227): the public entry point `mizzen mcp --benchmark`, run twice
 * from the installed tarball. The case writes a small site and a minimal theme, runs the benchmark from the installed
 * binary, and proves the epic's outcome through the report's deterministic half — MCP startup and a snapshot rebuild
 * each walk and build once, a long session walks once per call, and a concurrent batch coalesces to one walk — while two
 * runs over the same input agree on the output digest and every count. The scenario returns one line a verified-change
 * test matches; that test records the test identifier, the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SessionBenchmarkReport } from "../../src/contracts/session-benchmark.ts";
import type { CaseContext } from "./cases.ts";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a two-page site into `dir` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Session Benchmark\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "page-1.md": "---\ntitle: Page 1\n---\n# Page 1\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Runs the benchmark once against a fresh site and returns its report, text, and the site it measured. */
function runBenchmark(name: string, dir: string, themeDir: string, mizzen: CaseContext["mizzen"]): { report: SessionBenchmarkReport; text: string; site: string } {
  const site = writeSite(join(dir, name));
  const result = mizzen(["mcp", site, "--theme", themeDir, "--benchmark", "--runs", "1"], dir);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const text = result.stdout;
  return { report: JSON.parse(text) as SessionBenchmarkReport, text, site };
}

/** The measurement counts: the deterministic half every run must agree on. */
function counts(report: SessionBenchmarkReport): readonly (readonly [string, number, number, number])[] {
  return report.measurements.map((row) => [row.case, row.calls, row.fingerprints, row.rebuilds] as const);
}

export function acceptSessionBenchmark({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);

  const first = runBenchmark("first", dir, themeDir, mizzen);
  const second = runBenchmark("second", dir, themeDir, mizzen);

  assert.equal(first.report.version, 1, "the report is version 1");
  assert.deepEqual(first.report.measurements.map((row) => row.case), ["startup", "snapshot", "session", "concurrent"], "every case, in order");

  // The deterministic work counts, run after run.
  assert.deepEqual(counts(first.report), counts(second.report), "two runs agree on every call, walk, and build count");
  assert.deepEqual(counts(first.report), [
    ["startup", 1, 1, 1],
    ["snapshot", 1, 1, 1],
    ["session", 24, 24, 0],
    ["concurrent", 8, 1, 0],
  ]);

  // The measured output is deterministic for the same input, even when the two sites were written at different times.
  assert.match(first.report.digest, /^[0-9a-f]{64}$/, "the digest is a SHA-256");
  assert.equal(first.report.digest, second.report.digest, "two runs write the same output digest");

  // The report names no absolute path from the machine that wrote it, and the source site is never written to.
  assert.equal(first.text.includes(dir), false, "no absolute path leaks into the report");
  assert.equal(existsSync(join(first.site, "bench-0.md")), false, "the benchmark wrote no page into the source site");

  return `session benchmark ran 4 cases twice from the installed package: startup and snapshot each walk and build once, session walks once per call, concurrent calls coalesce to one walk, and both runs agree on ${first.report.digest.slice(0, 12)} and every count`;
}
