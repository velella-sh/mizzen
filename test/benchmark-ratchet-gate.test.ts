// acc-0212-performance-ratchet-2: the performance budget ratchet is enforced from the public entry point. A committed
// budget passes against its ratchet; a budget that raised a limit, or dropped a case the ratchet names, fails the gate
// with a stable `benchmark.ratchet-loosened` or `benchmark.ratchet-dropped` code, the exact line of the budget key, and
// exit 1, before a single build is measured. A change that lowered a budget writes the tightened ratchet back so the
// next checkout can only tighten further. The gate needs no build of the generated site; the cases that also measure use
// a tiny 30-record site scoped to exactly the measured case, so the measurement half does not report a missing row.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pointerPositions, ratchetGate, ratchetLine, ratchetTable } from "../scripts/bench-data.ts";

const script = fileURLToPath(new URL("../scripts/bench-data.ts", import.meta.url));
const BUDGET = fileURLToPath(new URL("../bench/budget.json", import.meta.url));
const RATCHET = fileURLToPath(new URL("../bench/ratchet.json", import.meta.url));

/** Runs the script against a budget and a ratchet for the 30-record cold case; `extra` may add `--write-ratchet`. */
function gate(budget: string, ratchet: string, extra: readonly string[] = []): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, ["--no-warnings", "--experimental-strip-types", script, "--records", "30", "--runs", "1", "--cases", "cold", "--check", budget, "--ratchet", ratchet, ...extra], {
    encoding: "utf8",
    timeout: 180_000,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A budget and a ratchet scoped to exactly the 30-record cold case, with generous limits so the measurement passes. */
function pair(root: string, budgetRow: Record<string, number>, ratchetRow: Record<string, number>): { budget: string; ratchet: string } {
  const budget = join(root, "budget.json");
  const ratchet = join(root, "ratchet.json");
  writeFileSync(budget, JSON.stringify({ budgets: { "30": { cold: budgetRow } } }, null, 2));
  writeFileSync(ratchet, JSON.stringify({ budgets: { "30": { cold: ratchetRow } } }, null, 2));
  return { budget, ratchet };
}

test("the committed budget passes the ratchet, and the gate alone reports no finding", () => {
  // The cheap gate is what blocks a release; it names no finding on the committed pair and needs no build.
  const result = ratchetGate(BUDGET, RATCHET);
  assert.deepEqual(result.findings, []);
  assert.equal(result.tightened, 0);
});

test("a budget within its ratchet passes the whole check, measurement included", () => {
  const root = mkdtempSync(join(tmpdir(), "ratchet-pass-"));
  try {
    const limits = { ms: 600000, cpuMs: 600000, peakMb: 5000 };
    const { budget, ratchet } = pair(root, limits, limits);
    const result = gate(budget, ratchet);
    assert.equal(result.status, 0, result.stderr);
    // The measurement did run (a JSON report was printed) and no ratchet finding was named.
    assert.doesNotMatch(result.stderr, /benchmark\.ratchet-/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a budget that raised one limit fails with benchmark.ratchet-loosened at the budget key's line, before measuring", () => {
  const root = mkdtempSync(join(tmpdir(), "ratchet-raise-"));
  try {
    const { budget, ratchet } = pair(root, { ms: 600000, cpuMs: 600000, peakMb: 5000 }, { ms: 600000, cpuMs: 300000, peakMb: 5000 });
    const result = gate(budget, ratchet);
    assert.equal(result.status, 1);
    assert.equal(result.stdout.trim(), "", "the gate blocks before the measurement runs");
    assert.match(result.stderr, /benchmark\.ratchet-loosened \/budgets\/30\/cold\/cpuMs/);
    const line = readFileSync(budget, "utf8").split("\n").findIndex((text) => text.includes('"cpuMs": 600000')) + 1;
    assert.match(result.stderr, new RegExp(`budget\\.json:${line}:\\d+ {2}benchmark\\.ratchet-loosened`));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a budget that dropped a case the ratchet names fails with benchmark.ratchet-dropped", () => {
  const root = mkdtempSync(join(tmpdir(), "ratchet-drop-"));
  try {
    const budget = join(root, "budget.json");
    writeFileSync(budget, JSON.stringify({ budgets: { "30": {} } }, null, 2));
    const ratchet = join(root, "ratchet.json");
    writeFileSync(ratchet, JSON.stringify({ budgets: { "30": { cold: { cpuMs: 600000, peakMb: 5000 } } } }, null, 2));
    const result = gate(budget, ratchet);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /benchmark\.ratchet-dropped \/budgets\/30\/cold/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a budget that lowered a limit writes the tightened ratchet back, and the next check is green", () => {
  const root = mkdtempSync(join(tmpdir(), "ratchet-tighten-"));
  try {
    const { budget, ratchet } = pair(root, { ms: 600000, cpuMs: 300000, peakMb: 5000 }, { ms: 600000, cpuMs: 600000, peakMb: 5000 });
    const nextFile = join(root, "next-ratchet.json");
    const first = gate(budget, ratchet, ["--write-ratchet", nextFile]);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stderr, /Ratchet tightened 1 ceiling/);
    const written = JSON.parse(readFileSync(nextFile, "utf8")) as { budgets: Record<string, Record<string, Record<string, number>>> };
    assert.equal(written.budgets["30"]!.cold!.cpuMs, 300000, "the lowered number is the next ceiling");
    assert.equal(written.budgets["30"]!.cold!.peakMb, 5000, "a row at its ceiling does not move");

    // The written ratchet now holds the lowered budget, so the same gate passes with nothing left to tighten.
    const second = gate(budget, nextFile);
    assert.equal(second.status, 0, second.stderr);
    assert.doesNotMatch(second.stderr, /Ratchet tightened/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a ratchet the contract refuses exits 2, because there is nothing to check", () => {
  const root = mkdtempSync(join(tmpdir(), "ratchet-refuse-"));
  try {
    const ratchet = join(root, "ratchet.json");
    writeFileSync(ratchet, JSON.stringify({ budgets: { "30": { cold: { wallclock: 1 } } } }));
    const budget = join(root, "budget.json");
    writeFileSync(budget, JSON.stringify({ budgets: { "30": { cold: { ms: 1, peakMb: 1 } } } }));
    const result = gate(budget, ratchet);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /wallclock/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--ratchet without --check is a usage error, because the ratchet gates a budget", () => {
  const run = spawnSync(process.execPath, ["--no-warnings", "--experimental-strip-types", script, "--records", "30", "--runs", "1", "--cases", "cold", "--ratchet", RATCHET], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /--ratchet gates the committed budget, so it needs --check/);
  assert.doesNotMatch(run.stdout, /"measurements"/, "it refuses before it measures");
});

test("the positions are read from the budget text, and a finding line names file, line, column, code and pointer", () => {
  const text = readFileSync(BUDGET, "utf8");
  const positions = pointerPositions(text, BUDGET);
  const at = positions.get("/budgets/10000/cold/cpuMs");
  assert.notEqual(at, undefined, "the committed budget names the cpuMs key");
  assert.equal(at!.file, BUDGET);
  assert.equal(text.split("\n")[at!.line - 1]!.includes("cpuMs"), true, "the line is the key's line");
  assert.equal(ratchetTable([]).trim(), ["| Records | Case | Metric | Code | Where |", "| ---: | --- | --- | --- | --- |"].join("\n"));

  const line = ratchetLine(
    { code: "benchmark.ratchet-loosened", path: "/budgets/1000/cold/cpuMs", message: "1000/cold cpuMs is 30000, above the ratchet's 24000; the budget may only tighten.", metric: "cpuMs", records: 1000, case: "cold" },
    new Map([["/budgets/1000/cold/cpuMs", { file: "bench/budget.json", line: 12, column: 25, endLine: 12, endColumn: 31 }]]),
  );
  assert.match(line, /^bench\/budget\.json:12:25 {2}benchmark\.ratchet-loosened \/budgets\/1000\/cold\/cpuMs: /);
});
