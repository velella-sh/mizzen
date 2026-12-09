/**
 * `acc-0212-performance-ratchet-3` on the installed tarball (#2172): the package is compiled and packed in a scratch copy
 * — never the checkout's shared `dist` another test may be rebuilding (#2115) — the tarball's SHA-256 is recorded, and
 * its `dist` is extracted as a consumer receives it. The epic's public entry point is the ratchet check beside
 * `scripts/bench-data.ts --check` and the CI benchmark history; its engine is the compiled `runtime/benchmark.js`, which
 * ships in the tarball. This case runs that engine twice from the extracted artifact against the committed budget and
 * ratchet and against a loosened budget, and both runs must agree: the committed pair passes, the loosened budget is a
 * `benchmark.ratchet-loosened` finding at the exact key, and the results are byte-identical across the two runs. The
 * evidence the case records — the test identifier, the commit, and the tarball SHA-256 — is read from the run, so a
 * release can cite it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as BenchmarkModule from "../../src/runtime/benchmark.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");
/** The identity this acceptance case records in the evidence below. */
const CASE = "acc-0212-performance-ratchet-3";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** Runs a command and returns its stdout. */
function run(command: string, args: readonly string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: "pipe", shell: process.platform === "win32", timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
}

/** Extracts a tarball into `dir` and returns the package folder inside it. */
function extract(tarball: string, dir: string): string {
  mkdirSync(dir, { recursive: true });
  run("tar", ["-xzf", tarball, "-C", dir], dir);
  return join(dir, "package");
}

/** The committed budget and ratchet, read as a consumer reads them from the repository. */
function committed(name: string): unknown {
  return JSON.parse(readFileSync(join(PACKAGE, "bench", name), "utf8"));
}

/** The ratchet check the installed engine runs: read both documents, check, and report the stable findings. */
function checkInstalled(benchmark: typeof BenchmarkModule, budgetValue: unknown, ratchetValue: unknown): string {
  const budget = benchmark.readDataBenchmarkBudget(budgetValue);
  assert.deepEqual(budget.problems, [], JSON.stringify(budget.problems));
  const ratchet = benchmark.readDataBenchmarkRatchet(ratchetValue);
  assert.deepEqual(ratchet.problems, [], JSON.stringify(ratchet.problems));
  const check = benchmark.checkRatchet(budget.budget!, ratchet.ratchet!);
  return JSON.stringify({ findings: check.findings, tightened: check.tightened, next: check.next }, null, 2);
}

test(`${CASE}: the installed ratchet engine passes the committed budget and refuses a loosened one, deterministically`, async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-performance-ratchet-"));
  try {
    // Build and pack in a scratch copy, so this case never reads the checkout's shared `dist`.
    const scratch = join(workspace, "package");
    mkdirSync(scratch);
    execFileSync(process.execPath, [TSC, "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(scratch, "dist")], { cwd: PACKAGE, stdio: "pipe", timeout: 300_000 });
    for (const entry of ["package.json", "bin", "schema", "skills", "CHANGELOG.md"]) cpSync(join(PACKAGE, entry), join(scratch, entry), { recursive: true });
    const [packed] = JSON.parse(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", workspace], scratch)) as { filename: string }[];
    assert.ok(packed, "npm pack wrote one tarball");
    const tarball = join(workspace, packed!.filename);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
    assert.match(digest, /^[0-9a-f]{64}$/);

    // The extracted artifact a consumer installs, loaded from the tarball's own compiled `dist`, not the sources.
    const installed = extract(tarball, join(workspace, "install"));
    const benchmark = (await import(pathToFileURL(join(installed, "dist", "runtime", "benchmark.js")).href)) as typeof BenchmarkModule;

    // The committed pair: the budget is within its ratchet, and nothing tightened.
    const exported = benchmark.readDataBenchmarkRatchet(committed("ratchet.json")).ratchet!;
    assert.deepEqual(benchmark.ratchetOfBudget(benchmark.readDataBenchmarkBudget(committed("budget.json")).budget!).budgets, exported.budgets, "the installed ratchet is exactly the committed budget's numbers");

    // A loosened budget: one raised limit. The installed engine names it at the raised key with the stable code.
    const raised = structuredClone(committed("budget.json")) as { budgets: Record<string, Record<string, Record<string, number>>> };
    raised.budgets["10000"]!.cold!.cpuMs = 900000;
    const parent = join(workspace, "inputs");
    mkdirSync(parent, { recursive: true });
    writeFileSync(join(parent, "budget-raised.json"), JSON.stringify(raised, null, 2));

    // Two runs in the clean environment, each read from the installed artifact, must agree byte for byte.
    const runs: string[] = [];
    for (const name of ["one", "two"]) {
      const passed = checkInstalled(benchmark, committed("budget.json"), committed("ratchet.json"));
      assert.deepEqual(JSON.parse(passed).findings, [], `${name}: the committed budget passes`);
      const refused = checkInstalled(benchmark, raised, committed("ratchet.json"));
      const refusedParsed = JSON.parse(refused) as { findings: { code: string; path: string }[] };
      assert.deepEqual(refusedParsed.findings.map((finding) => [finding.code, finding.path]), [
        ["benchmark.ratchet-loosened", "/budgets/10000/cold/cpuMs"],
      ], `${name}: the raised budget is refused at its key`);
      runs.push(`${passed}\0${refused}`);
    }
    assert.equal(runs[0], runs[1], "two installed runs give byte-identical results");

    // A budget that lowered a limit tightens the next ratchet to that number, and the check still holds the lowered budget.
    const lowered = structuredClone(committed("budget.json")) as { budgets: Record<string, Record<string, Record<string, number>>> };
    lowered.budgets["1000"]!.cold!.cpuMs = 12000;
    const check = benchmark.checkRatchet(lowered as never, exported);
    assert.deepEqual(check.findings, []);
    assert.equal(check.tightened, 1);
    assert.equal(check.next!.budgets["1000"]!.cold!.cpuMs, 12000);

    // The evidence a release cites. It is read from the run, not printed by a tool.
    const evidence = { case: CASE, commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0212-performance-ratchet-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
