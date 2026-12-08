import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { BuildStageReport } from "../../src/contracts/build-stage.ts";
import type { CaseContext } from "./cases.ts";

const STAGES = ".mizzen/build-stages.json";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a two-page site into `dir/site`. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Pipeline Boundaries\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads a written report and returns it with the SHA-256 of its exact bytes. */
function readReport(site: string): { report: BuildStageReport; sha256: string; text: string } {
  const file = join(site, STAGES);
  assert.ok(existsSync(file), `${STAGES} was not written`);
  const text = readFileSync(file, "utf8");
  return {
    report: JSON.parse(text) as BuildStageReport,
    sha256: createHash("sha256").update(text).digest("hex"),
    text,
  };
}

export function acceptPipelineBoundaries({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);
  const site = writeSite(dir);

  const build = (out: string) => {
    const result = mizzen(["build", site, "--out", out, "--theme", themeDir, "--diagnose"], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };

  // First build: cold, so all eight stages ran and each declares its own inputs and outputs with no code.
  build("out-1");
  const cold = readReport(site);
  assert.equal(JSON.parse(cold.text).version, 1);
  assert.deepEqual(
    cold.report.stages.map((stage) => stage.id),
    ["config", "discover", "front-matter", "markdown", "html", "model", "render", "outputs"],
    "all eight stages, in order",
  );
  assert.ok(cold.report.stages.every((stage) => stage.status === "ok"), "a clean build's stages are ok");
  assert.ok(cold.report.stages.every((stage) => stage.codes.length === 0), "a clean build reports no code");
  // The config stage produces the config every later stage reads, so the build read `mizzen.yml` once.
  assert.ok(cold.report.stages[0]!.outputs.some((port) => port.id === "config"), "the config stage produces the config");

  // Second build with the same source: a whole-build cache hit, so only the config stage ran.
  build("out-2");
  const warm = readReport(site);
  assert.equal(warm.report.stages[0]!.status, "ok", "the config stage always runs");
  assert.deepEqual(
    warm.report.stages.filter((stage) => stage.status === "skipped").map((stage) => stage.id),
    ["discover", "front-matter", "markdown", "html", "model", "render", "outputs"],
    "every later stage is skipped on a cache hit",
  );
  assert.equal(cold.sha256 === warm.sha256, false, "a cache hit ran fewer stages than the cold build");

  // Run the same scenario a second time in a fresh copy: the identical cold build must write a byte-identical report.
  const copy = writeSite(join(dir, "second"));
  const copyTheme = writeMinimalTheme(join(dir, "second"));
  const secondBuild = (out: string) => {
    const result = mizzen(["build", copy, "--out", out, "--theme", copyTheme, "--diagnose"], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };
  secondBuild("second-out-1");
  const repeat = readReport(copy);
  assert.equal(repeat.sha256, cold.sha256, "two runs of the same cold build write the same report bytes");

  // A third build names a layout the theme does not ship: the render stage reports the error and its position, and the
  // other stages keep the code they own.
  writeFileSync(join(site, "broken.md"), "---\ntitle: Broken\nlayout: nope\n---\n# Broken\n");
  const failing = mizzen(["build", site, "--out", join(dir, "out-3"), "--theme", themeDir, "--diagnose"], dir);
  assert.equal(failing.status, 1, "a build with an error exits 1");
  const broken = readReport(site);
  const render = broken.report.stages.find((stage) => stage.id === "render")!;
  assert.equal(render.status, "error", "the render stage reports the unknown layout");
  assert.ok(render.codes.includes("render.unknown-layout"), "the render code names the failure");

  return `cold report ran ${cold.report.stages.length} stages (${cold.sha256.slice(0, 12)}), a cache hit skipped ${warm.report.stages.filter((stage) => stage.status === "skipped").length}, a second run writes the same bytes, and a bad layout lands on render`;
}
