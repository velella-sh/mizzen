/**
 * `mizzen build --diagnose` writes `.mizzen/build-stages.json`, the versioned `BuildStageReport` naming each stage's
 * independent inputs and outputs. A build writes all eight stages; a whole-build cache hit ran only the config stage, so
 * every later stage is `skipped` and declares no port. A finding lands on the stage that owns its code, with the source
 * position of the first error, and two equivalent builds write byte-identical reports. A clean build writes no code.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUILD_STAGE_VERSION } from "../src/contracts/version.ts";
import { BUILD_STAGE_ORDER, parseBuildStageReport } from "../src/pipeline/stages.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));
const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const STAGES = ".mizzen/build-stages.json";

/** A temporary site with the given pages, written under a fresh folder. */
function site(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "stages-site-"));
  for (const [path, text] of Object.entries({ "mizzen.yml": "title: Stages\nurl: https://example.com\n", ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs `mizzen build --diagnose` on the source tree and returns the process result. The CLI caches under the site. */
function build(root: string, out: string) {
  return spawnSync(process.execPath, [BIN, "build", root, "--out", out, "--theme", THEME, "--diagnose"], {
    encoding: "utf8",
    cwd: REPO,
  });
}

/** Reads and parses the written report, failing when it is missing or malformed. */
function reportOf(root: string) {
  const text = readFileSync(join(root, STAGES), "utf8");
  assert.equal(text.endsWith("\n"), true, "the report ends with one line feed");
  const parsed = parseBuildStageReport(JSON.parse(text));
  assert.deepEqual(parsed.problems, [], `the written report parses: ${JSON.stringify(parsed.problems)}`);
  assert.ok(parsed.report !== undefined);
  return { report: parsed.report, text };
}

test("a clean build writes every stage, in order, with no code and relative paths", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n", "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n" });
  const parent = mkdtempSync(join(tmpdir(), "stages-out-"));
  try {
    const run = build(root, join(parent, "dist"));
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const { report, text } = reportOf(root);
    assert.equal(JSON.parse(text).version, BUILD_STAGE_VERSION);
    assert.deepEqual(report.stages.map((stage) => stage.id), [...BUILD_STAGE_ORDER], "all eight stages, in order");
    for (const stage of report.stages) {
      assert.equal(stage.status, "ok", `${stage.id} is ok`);
      assert.deepEqual(stage.codes, [], `${stage.id} reports no code when the build is clean`);
    }
    // The config is read once: the discover stage reads the config stage's output, not a second read of `mizzen.yml`.
    assert.ok(report.stages[0]!.outputs.some((port) => port.id === "config"), "the config stage produces the config");
    // No absolute path leaks into the report.
    assert.equal(text.includes(root), false, "the site path does not leak");
    assert.equal(text.includes(THEME), false, "the theme path does not leak");
    for (const stage of report.stages) for (const port of [...stage.inputs, ...stage.outputs]) assert.equal(port.path.startsWith("/"), false, `${stage.id}/${port.id} is relative`);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a warm cache hit ran only the config stage, so every later stage is skipped", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const parent = mkdtempSync(join(tmpdir(), "stages-out-"));
  try {
    const first = build(root, join(parent, "dist"));
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const cold = reportOf(root);
    assert.ok(cold.report.stages.every((stage) => stage.status === "ok"), "the first build ran every stage");

    const second = build(root, join(parent, "dist"));
    assert.equal(second.status, 0, second.stderr || second.stdout);
    const warm = reportOf(root);
    assert.equal(warm.report.stages[0]!.id, "config");
    assert.equal(warm.report.stages[0]!.status, "ok", "the config stage always runs");
    const skipped = warm.report.stages.filter((stage) => stage.status === "skipped").map((stage) => stage.id);
    assert.deepEqual(skipped, BUILD_STAGE_ORDER.slice(1), "every later stage is skipped on a cache hit");
    for (const stage of warm.report.stages.filter((candidate) => candidate.status === "skipped")) {
      assert.deepEqual(stage.inputs, [], `${stage.id} declares no input when skipped`);
      assert.deepEqual(stage.outputs, [], `${stage.id} declares no output when skipped`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a finding lands on the stage that owns its code, with the first error's source position", () => {
  // A page that names a layout the theme does not ship is a render error; no other stage may claim its code.
  const root = site({ "broken.md": "---\ntitle: Broken\nlayout: nope\n---\n# Broken\n" });
  const parent = mkdtempSync(join(tmpdir(), "stages-out-"));
  try {
    const run = build(root, join(parent, "dist"));
    assert.equal(run.status, 1, "a build with an error exits 1");
    const { report } = reportOf(root);
    const render = report.stages.find((stage) => stage.id === "render")!;
    assert.equal(render.status, "error", "the render stage reports the unknown layout");
    assert.ok(render.codes.includes("render.unknown-layout"), `render codes: ${render.codes.join(", ")}`);
    assert.ok(render.pos !== undefined, "the render error carries a source position");
    assert.equal(render.pos!.file, "broken.md", "the position names the page");
    // No other stage claims the render code.
    for (const stage of report.stages.filter((candidate) => candidate.id !== "render")) {
      assert.equal(stage.codes.includes("render.unknown-layout"), false, `${stage.id} does not own render.unknown-layout`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("two equivalent builds write byte-identical reports", () => {
  const make = () => site({ "index.md": "---\ntitle: Home\n---\n# Home\n", "guide/install.md": "---\ntitle: Install\n---\n# Install\n" });
  const first = make();
  const second = make();
  const outA = mkdtempSync(join(tmpdir(), "stages-out-"));
  const outB = mkdtempSync(join(tmpdir(), "stages-out-"));
  try {
    assert.equal(build(first, join(outA, "dist")).status, 0);
    assert.equal(build(second, join(outB, "dist")).status, 0);
    assert.equal(reportOf(first).text, reportOf(second).text, "two equivalent builds write the same report bytes");
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
    rmSync(outA, { recursive: true, force: true });
    rmSync(outB, { recursive: true, force: true });
  }
});
