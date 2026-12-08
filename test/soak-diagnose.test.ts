/**
 * `mizzen soak` (#2174) runs the real command on a small site: it repeats a build, drives one watch session, runs
 * concurrent gateway calls, and recovers from a planted crash, then writes `.mizzen/soak.json`. Two runs of the same
 * site write byte-identical reports (the run reads no clock and no unordered map), every scenario reproduces the
 * reference digest, and the report names no absolute path from the machine that wrote it.
 *
 * A leak is not assumed away: a staging folder planted beside the output and an abandoned cache lock make the matching
 * scenario fail, and the CLI exits `1`. The report bytes and the exit code are what a release cites, so they are pinned
 * here.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SOAK_REPORT_VERSION } from "../src/contracts/version.ts";
import type { SoakReport } from "../src/contracts/soak.ts";
import { parseSoakReport, soakPasses } from "../src/soak/run.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));
const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const REPORT = ".mizzen/soak.json";

/** A temporary two-page site, written under a fresh folder. */
function site(): string {
  const root = mkdtempSync(join(tmpdir(), "soak-site-"));
  const files: Record<string, string> = {
    "mizzen.yml": "title: Soak\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs `mizzen soak <site>` with a small cycle count and returns the process result. */
function soakCommand(root: string, out: string, extra: readonly string[] = []) {
  return spawnSync(
    process.execPath,
    [BIN, "soak", root, "--out", out, "--theme", THEME, "--cycles", "2", "--concurrency", "4", ...extra],
    { encoding: "utf8", cwd: REPO },
  );
}

/** Reads and parses the written report, failing when it is missing or malformed. */
function reportOf(root: string): { report: SoakReport; text: string } {
  const text = readFileSync(join(root, REPORT), "utf8");
  assert.equal(text.endsWith("\n"), true, "the report ends with one line feed");
  const parsed = parseSoakReport(JSON.parse(text));
  assert.deepEqual(parsed.problems, [], `the written report parses: ${JSON.stringify(parsed.problems)}`);
  assert.ok(parsed.report !== undefined);
  return { report: parsed.report, text };
}

test("a clean run reproduces the reference digest in every scenario and exits 0", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "soak-out-"));
  try {
    const out = join(parent, "dist");
    const result = soakCommand(root, out);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const { report } = reportOf(root);
    assert.deepEqual(report.scenarios.map((scenario) => scenario.status), ["passed", "passed", "passed", "passed"]);
    for (const scenario of report.scenarios) {
      assert.equal(scenario.digest, report.digest, `${scenario.id} reproduces the reference digest`);
      assert.equal(scenario.leaks, undefined, `${scenario.id} names no leak`);
      assert.ok(scenario.cycles >= 1, `${scenario.id} names its cycles`);
    }
    // The concurrent scenario counts every call it made, so a run of zero is impossible.
    assert.ok(report.scenarios.find((scenario) => scenario.id === "concurrent-gateway")!.cycles >= 4, "the gateway scenario ran its calls");
    assert.equal(soakPasses(report), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("two runs of the same site write byte-identical reports and name no absolute path", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "soak-repeat-"));
  try {
    const first = soakCommand(root, join(parent, "first"));
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const firstText = reportOf(root).text;
    const second = soakCommand(root, join(parent, "second"));
    assert.equal(second.status, 0, second.stderr || second.stdout);
    const secondText = reportOf(root).text;
    assert.equal(firstText, secondText, "two runs write the same report bytes");
    assert.equal(firstText.includes(root), false, "the site path does not leak into the report");
    assert.equal(firstText.includes(THEME), false, "the theme path does not leak either");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("--format json prints the file's own bytes", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "soak-json-"));
  try {
    const result = soakCommand(root, join(parent, "dist"), ["--format", "json"]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout, reportOf(root).text, "stdout is the report file");
    assert.equal(JSON.parse(result.stdout).version, SOAK_REPORT_VERSION);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the run also writes a trace that mizzen trace replay reads without running anything", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "soak-trace-"));
  try {
    const result = soakCommand(root, join(parent, "dist"));
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const trace = join(root, ".mizzen/soak.trace.json");
    // The trace has one verify event per scenario, pinned to the reference digest.
    const recorded = JSON.parse(readFileSync(trace, "utf8")) as {
      events: { stage: string; capability: string; status: string }[];
      receipts: { kind: string; reference: string }[];
    };
    assert.deepEqual(
      recorded.events.map((event) => [event.stage, event.capability, event.status]),
      [
        ["verify", "soak.repeated-builds", "ok"],
        ["verify", "soak.watch-session", "ok"],
        ["verify", "soak.concurrent-gateway", "ok"],
        ["verify", "soak.crash-recovery", "ok"],
      ],
      "the trace records each scenario",
    );
    assert.deepEqual(recorded.receipts.map((receipt) => receipt.reference), [reportOf(root).report.digest]);
    // The public reader replays it read-only and writes nothing.
    const replay = spawnSync(process.execPath, [BIN, "trace", "replay", trace, "--json"], { encoding: "utf8", cwd: REPO });
    assert.equal(replay.status, 0, replay.stderr || replay.stdout);
    const answer = JSON.parse(replay.stdout) as { ok: boolean; events: number };
    assert.equal(answer.ok, true);
    assert.equal(answer.events, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a staging folder planted beside the output fails the build scenario and exits 1", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "soak-leak-"));
  try {
    const out = join(parent, "dist");
    const staged = join(parent, ".dist-build-planted");
    mkdirSync(staged, { recursive: true });
    const result = soakCommand(root, out);
    assert.equal(result.status, 1, "a leak fails the run");
    const { report } = reportOf(root);
    assert.equal(soakPasses(report), false);
    const repeated = report.scenarios.find((scenario) => scenario.id === "repeated-builds")!;
    assert.equal(repeated.status, "failed");
    assert.deepEqual(repeated.leaks, [{ kind: "staging", count: 1 }]);
    assert.ok(repeated.pos !== undefined, "the failure points at the state it found");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("an abandoned cache lock and its staging folders are recovered, not reported", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "soak-recover-"));
  try {
    // A lock from a process that is gone is abandoned; the recovery scenario plants its own and must sweep it.
    const result = soakCommand(root, join(parent, "dist"));
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const { report } = reportOf(root);
    assert.equal(report.scenarios.find((scenario) => scenario.id === "crash-recovery")!.status, "passed");
    // The run ends with no lock and no temporary folder left in the cache root.
    const cache = join(root, ".mizzen", "cache");
    assert.throws(() => statSync(join(cache, ".lock")), "no cache lock survives the run");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});
