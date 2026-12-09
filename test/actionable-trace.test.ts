/**
 * `mizzen trace show` answers three questions from the trace alone: the slowest stage, why the work happened, and
 * which failure to fix first. The text and JSON both carry the actionable report, and the same trace renders the same
 * bytes twice.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { actionableTraceReport } from "../src/actionable/trace.ts";
import { formatActionableReport } from "../src/actionable/format.ts";
import { main } from "../src/cli/index.ts";
import { TraceRecorder } from "../src/trace/record.ts";
import { FIXTURE_SNAPSHOT, FIXTURE_TASK, traceFixture } from "./trace-fixture.ts";

/** Captures what a command prints. */
function capture(): { readonly io: { write: (text: string) => void; error: (text: string) => void }; readonly out: string[]; readonly err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { write: (text) => out.push(text), error: (text) => err.push(text) } };
}

test("a trace names its slowest stage, its reasons, its failures, and the next fixes", () => {
  const report = actionableTraceReport(traceFixture());
  assert.equal(report.version, 1);
  assert.equal(report.source, "trace");
  assert.equal(report.bottleneck.kind, "stage");
  assert.equal(report.bottleneck.id, "edit");
  assert.deepEqual(report.bottleneck.measure, { unit: "ms", value: 25 });

  assert.ok(report.rebuild.some((cause) => cause.detail === "The install page is the source of truth."), "the recorded decision is a rebuild cause");
  const failure = report.failures.find((entry) => entry.sequence === 3);
  assert.equal(failure?.code, "actionable.failed");
  assert.equal(failure?.pos?.file, "docs/install.md");
  assert.equal(failure?.pos?.line, 4);
  assert.equal(failure?.pos?.endColumn, 9);
  assert.ok(report.fix.some((fix) => fix.code === "actionable.rerun-failed"), "the failure has a fix");
  assert.ok(report.fix.some((fix) => fix.code === "actionable.slowest-stage"), "the slowest stage has a fix");

  assert.equal(formatActionableReport(report), formatActionableReport(actionableTraceReport(traceFixture())), "the same trace renders the same bytes");
});

test("a trace without durations ranks by events, and a refused event is a located failure", () => {
  const recorder = new TraceRecorder({ task: FIXTURE_TASK, snapshot: FIXTURE_SNAPSHOT });
  recorder.append({
    stage: "context",
    kind: "context",
    capability: "pack",
    status: "ok",
    input: { topic: "install" },
    result: "pack/install.json",
  });
  recorder.append({
    stage: "edit",
    kind: "edit",
    capability: "edit.apply",
    status: "refused",
    input: { file: "docs/install.md" },
    file: "docs/install.md",
    links: { span: { line: 2, column: 1, endLine: 2, endColumn: 5 } },
    reason: "The policy refused the write.",
  });
  const report = actionableTraceReport(recorder.document());
  assert.deepEqual(report.bottleneck.measure, { unit: "events", value: 1 });
  assert.equal(report.bottleneck.id, "context");
  assert.equal(report.failures[0]?.code, "actionable.refused");
  assert.equal(report.failures[0]?.pos?.line, 2);
  assert.ok(report.fix.some((fix) => fix.code === "actionable.rerun-failed"));
  assert.ok(!report.fix.some((fix) => fix.code === "actionable.slowest-stage"), "no stage recorded a duration");

  const empty = { ...traceFixture(), events: [] };
  const emptyReport = actionableTraceReport(empty);
  assert.equal(emptyReport.bottleneck.id, "none");
  assert.deepEqual(emptyReport.failures, []);
});

test("trace show prints the actionable sections in text and JSON", async () => {
  const folder = mkdtempSync(join(tmpdir(), "mizzen-actionable-trace-"));
  try {
    const trace = traceFixture();
    const file = join(folder, "trace.json");
    writeFileSync(file, `${JSON.stringify(trace, null, 2)}\n`, "utf8");

    const text = capture();
    assert.equal(await main(["trace", "show", file], text.io), 0, text.err.join("\n"));
    const printed = text.out.join("");
    assert.match(printed, /actionable v1 \(trace\)/);
    assert.match(printed, /bottleneck stage edit/);
    assert.match(printed, /failure actionable\.failed: edit\.verify failed/);
    assert.match(printed, /fix actionable\.rerun-failed:/);

    const json = capture();
    assert.equal(await main(["trace", "show", file, "--json"], json.io), 0);
    const summary = JSON.parse(json.out.join("")) as {
      readonly events: number;
      readonly actionable: { readonly version: number; readonly bottleneck: { readonly id: string }; readonly failures: readonly { readonly sequence: number }[] };
    };
    assert.equal(summary.events, 5);
    assert.equal(summary.actionable.version, 1);
    assert.equal(summary.actionable.bottleneck.id, "edit");
    assert.equal(summary.actionable.failures[0]?.sequence, 3);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("trace show refuses a trace that carries a field version 1 does not name", async () => {
  const folder = mkdtempSync(join(tmpdir(), "mizzen-actionable-trace-bad-"));
  try {
    const file = join(folder, "trace.json");
    writeFileSync(file, `${JSON.stringify({ ...traceFixture(), reasoning: "private" }, null, 2)}\n`, "utf8");
    const bad = capture();
    assert.equal(await main(["trace", "show", file], bad.io), 2);
    assert.match(bad.err.join(""), /trace\.unknown-key/);
    assert.match(bad.err.join(""), /reasoning/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
