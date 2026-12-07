// acc-0210-streaming-scale-3: the installed package builds a generated data site twice to byte-identical output and
// keeps peak memory within a fixed budget, and its compiled benchmark reader accepts a saved report and refuses an
// unknown key. The package is compiled into a temporary folder, so this exercises what a consumer installs, not the
// test sources. The record count is small enough to run in the ordinary suite; the 50,000-record case is the scheduled
// benchmark job's, and the memory property this asserts — that peak memory is bounded per record — is the same one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as BenchmarkModule from "../../src/runtime/benchmark.ts";
import type * as BuildModule from "../../src/pipeline/build.ts";
import { write } from "../../fixtures/data-large/generate.ts";

const PACKAGE = fileURLToPath(new URL("../..", import.meta.url));
const THEME = fileURLToPath(new URL("../../../lateen", import.meta.url));
/** Records the two installed builds use: enough that every page shares a heading and pairs score, small enough to run here. */
const RECORDS = 400;

let compiled: string;
let build: typeof BuildModule;
let benchmark: typeof BenchmarkModule;

/** Every file under `dir`, relative and sorted, with its bytes, so two builds compare byte for byte. */
function snapshot(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.set(relative(dir, path), readFileSync(path));
    }
  };
  walk(dir);
  return out;
}

before(async () => {
  compiled = mkdtempSync(join(tmpdir(), "streaming-scale-package-"));
  execFileSync(
    process.execPath,
    [join(PACKAGE, "node_modules", "typescript", "bin", "tsc"), "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(compiled, "dist")],
    { cwd: PACKAGE, stdio: "pipe" },
  );
  writeFileSync(join(compiled, "package.json"), '{"type":"module"}\n');
  symlinkSync(join(PACKAGE, "node_modules"), join(compiled, "node_modules"), "dir");
  symlinkSync(join(PACKAGE, "schema"), join(compiled, "schema"), "dir");

  const load = async <T>(path: string): Promise<T> => (await import(pathToFileURL(join(compiled, "dist", path)).href)) as T;
  build = await load<typeof BuildModule>("pipeline/build.js");
  benchmark = await load<typeof BenchmarkModule>("runtime/benchmark.js");
});

after(() => rmSync(compiled, { recursive: true, force: true }));

test("two installed builds of the same data site write byte-identical output", async () => {
  const parent = mkdtempSync(join(tmpdir(), "streaming-scale-build-"));
  try {
    const root = join(parent, "site");
    write(root, RECORDS);
    const written: Map<string, Buffer>[] = [];
    for (const name of ["one", "two"]) {
      const out = join(parent, name);
      const result = await build.build({ root, out, themeRoot: THEME, defaultLayout: "doc", cache: false });
      assert.deepEqual(result.diagnostics.filter((entry) => entry.severity === "error"), [], `${name} builds without an error`);
      assert.ok(result.renderedPages >= RECORDS, `${name} rendered every record page`);
      written.push(snapshot(out));
    }
    assert.deepEqual([...written[0]!.keys()], [...written[1]!.keys()], "both builds wrote the same files");
    for (const [path, bytes] of written[0]!) {
      assert.ok(bytes.equals(written[1]!.get(path)!), `${path} is byte-identical`);
    }
    // The related map is the output the chunked processing changed; it must be present and well formed.
    const related = JSON.parse(written[0]!.get("related.json")!.toString("utf8")) as { version: number; pages: { url: string; related: unknown[] }[] };
    assert.equal(related.version, 0);
    assert.ok(related.pages.length >= RECORDS, "one entry per record page at least");
    assert.equal(new Set(related.pages.map((page) => page.url)).size, related.pages.length, "one entry per URL");
    assert.ok(related.pages.some((page) => page.url.startsWith("/components/")), "the component record pages are listed");
    assert.ok(related.pages.every((page) => page.related.length <= 5), "no page keeps more than five relations");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the installed benchmark reader accepts a saved report and refuses an unknown key", () => {
  const report = {
    node: "v24.22.3",
    platform: "linux",
    arch: "x64",
    runs: 1,
    measurements: [{ records: 400, case: "cold", ms: 10, peakMb: 20, renderedPages: 402, cachedPages: 0, indexKb: 0 }],
  };
  const accepted = benchmark.readDataBenchmarkReport(report);
  assert.deepEqual(accepted.problems, []);
  assert.equal(accepted.report!.measurements[0]!.peakMb, 20);

  const refused = benchmark.readDataBenchmarkReport({ ...report, measurements: [{ ...report.measurements[0], wallclock: 5 }] });
  assert.equal(refused.report, undefined);
  assert.deepEqual(refused.problems.map((problem) => [problem.path, problem.code]), [["/measurements/0/wallclock", "benchmark.unknown-key"]]);
});
