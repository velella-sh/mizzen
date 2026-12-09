/**
 * `acc-0213-actionable-observability`: the two public entry points from the installed CLI answer the epic's three
 * questions — the bottleneck, the rebuild cause, and the fix — twice, byte for byte.
 *
 * A warm build is repeated on two identical copies of one site after the same edit, so each copy's `mizzen build
 * --report` must name the changed input, the widest rebuild, and the input to inspect, and the two reports must be
 * identical. A recorded trace is shown twice through `mizzen trace show`: the JSON names the slowest stage, the recorded
 * reason, the failed event with its source position, and the fix, and the text prints the same facts. A trace that
 * carries an unknown field is refused with its own code. The trace is generated here with the repository's recorder, so
 * the installed binary is the only thing under test.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TraceRecorder } from "../../src/trace/record.ts";
import { taskSnapshot } from "../../src/tasks/snapshot.ts";
import type { CaseContext } from "./cases.ts";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A two-page site: `guide/install.md` is edited between builds and `guide/other.md` stays reusable. */
function writeSite(root: string): string {
  tree(root, {
    "mizzen.yml": 'title: Actionable\nurl: https://example.com\ndefaults:\n  - path: ""\n    values:\n      layout: doc\n',
    "guide/install.md": "---\ntitle: Install\n---\n\n# Install\n\nInstall it.\n",
    "guide/other.md": "---\ntitle: Other\n---\n\n# Other\n\nUnchanged.\n",
  });
  return root;
}

/** Runs one warm build, edits the guide, and returns the actionable report of the second build. */
function rebuildReport(ctx: CaseContext, dir: string, name: string): { readonly status: number; readonly text: string } {
  const theme = writeTheme(join(dir, `${name}-theme`));
  const site = writeSite(join(dir, `${name}-site`));
  // The render settings key includes the output folder, so the warm and reported builds must write to the same one.
  const out = join(dir, `${name}-out`);
  const warm = ctx.mizzen(["build", site, "--out", out, "--theme", theme], dir);
  assert.equal(warm.status, 0, `${name}: the warm build failed\n${warm.stdout}${warm.stderr}`);
  writeFileSync(join(site, "guide/install.md"), "---\ntitle: Install\n---\n\n# Install\n\nInstall it with Node 24.\n");
  const result = ctx.mizzen(["build", site, "--out", out, "--theme", theme, "--report"], dir);
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
}

/** A deterministic trace: a context call, a recorded decision, and a failed verification at an exact span. */
function writeTrace(dir: string): string {
  const snapshot = taskSnapshot({
    content: "a".repeat(64),
    data: "b".repeat(64),
    config: "c".repeat(64),
    tooling: "d".repeat(64),
  });
  const recorder = new TraceRecorder({ task: { id: "e".repeat(64), goal: "Update the install guide" }, snapshot, now: () => "2026-03-01T10:00:00Z" });
  recorder.append({
    stage: "context",
    kind: "context",
    capability: "pack",
    status: "ok",
    input: { topic: "install" },
    result: "pack/install.json",
    durationMs: 10,
  });
  recorder.append({
    stage: "decision",
    kind: "decision",
    capability: "pack",
    status: "ok",
    input: { topic: "install" },
    reason: "The install page is the source of truth.",
    policy: "policy.context-source",
  });
  recorder.append({
    stage: "verify",
    kind: "verify",
    capability: "edit.verify",
    status: "failed",
    input: { proof: "install.proof.json" },
    result: "install.proof.json",
    file: "docs/install.md",
    links: { span: { line: 4, column: 1, endLine: 4, endColumn: 9 } },
    reason: "The doctor found one error.",
    durationMs: 40,
  });
  const file = join(dir, "trace.json");
  writeFileSync(file, `${JSON.stringify(recorder.document(), null, 2)}\n`);
  return file;
}

export function acceptActionableObservability({ dir, mizzen }: CaseContext): string {
  // Two identical sites, the same edit, the same report: the build entry point is deterministic.
  const first = rebuildReport({ dir, mizzen }, dir, "first");
  assert.equal(first.status, 0, first.text);
  for (const expected of [/actionable v1 \(build\)/, /bottleneck output \/guide\/install\//, /rebuild changed: guide\/install\.md \(changed\)/, /fix actionable\.inspect-input:/]) {
    assert.match(first.text, expected);
  }
  const second = rebuildReport({ dir, mizzen }, dir, "second");
  assert.equal(second.status, 0, second.text);
  assert.equal(second.text, first.text, "two warm rebuilds of the same edit report the same bytes");

  // The trace entry point: the slowest stage, the recorded reason, the failure with its position, and the fix.
  const trace = writeTrace(dir);
  const shown = mizzen(["trace", "show", trace, "--json"], dir);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  const again = mizzen(["trace", "show", trace, "--json"], dir);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, shown.stdout, "two reads of one trace report the same bytes");
  const summary = JSON.parse(shown.stdout) as {
    readonly events: number;
    readonly actionable: {
      readonly version: number;
      readonly source: string;
      readonly bottleneck: { readonly id: string; readonly measure: { readonly unit: string; readonly value: number } };
      readonly rebuild: readonly { readonly detail: string }[];
      readonly failures: readonly { readonly code: string; readonly sequence: number; readonly pos?: { readonly file: string; readonly line: number } }[];
      readonly fix: readonly { readonly code: string }[];
    };
  };
  assert.equal(summary.events, 3);
  assert.equal(summary.actionable.version, 1);
  assert.equal(summary.actionable.source, "trace");
  assert.equal(summary.actionable.bottleneck.id, "verify");
  assert.deepEqual(summary.actionable.bottleneck.measure, { unit: "ms", value: 40 });
  assert.ok(summary.actionable.rebuild.some((cause) => cause.detail === "The install page is the source of truth."));
  const failure = summary.actionable.failures.find((entry) => entry.sequence === 2);
  assert.equal(failure?.code, "actionable.failed");
  assert.equal(failure?.pos?.file, "docs/install.md");
  assert.equal(failure?.pos?.line, 4);
  assert.ok(summary.actionable.fix.some((entry) => entry.code === "actionable.rerun-failed"));

  const text = mizzen(["trace", "show", trace], dir);
  assert.equal(text.status, 0, text.stdout + text.stderr);
  for (const expected of [/actionable v1 \(trace\)/, /bottleneck stage verify/, /failure actionable\.failed: edit\.verify failed/, /fix actionable\.rerun-failed:/]) {
    assert.match(text.stdout, expected);
  }

  // An unknown field is refused with its own code instead of being dropped.
  const invalid = join(dir, "invalid.json");
  writeFileSync(invalid, `${JSON.stringify({ ...JSON.parse(readFileSync(trace, "utf8")), reasoning: "private" }, null, 2)}\n`);
  const refused = mizzen(["trace", "show", invalid], dir);
  assert.equal(refused.status, 2, "a trace with an unknown field is a usage error");
  assert.match(`${refused.stdout}${refused.stderr}`, /trace\.unknown-key/);

  return "two warm rebuilds report one actionable build report; two trace reads report one actionable trace report and refuse an unknown field";
}
