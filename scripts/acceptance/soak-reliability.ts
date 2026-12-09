/**
 * The `acc-0212-soak-reliability` acceptance case (#2175): the public entry point `mizzen soak`, run twice from the
 * installed tarball. The case writes a small site and a minimal theme, runs the command from the installed binary, and
 * proves the epic's outcome — repeated builds, a long-running watch session, concurrent gateway calls, and crash
 * recovery each reproduce the reference output and leak no state, process, or memory, and two runs write the same
 * report. The scenario returns one line a verified-change test matches, and the test records the test identifier, the
 * commit, and the tarball SHA-256 so a release can cite it.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SoakReport } from "../../src/contracts/soak.ts";
import type { CaseContext } from "./cases.ts";

const REPORT = ".mizzen/soak.json";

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
    "mizzen.yml": "title: Soak\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads the written report and returns it with its own text. */
function readReport(site: string): { report: SoakReport; text: string } {
  const text = readFileSync(join(site, REPORT), "utf8");
  return { report: JSON.parse(text) as SoakReport, text };
}

export function acceptSoakReliability({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);

  // Run the public entry point twice in fresh copies of the same scenario: both runs must prove the same thing and
  // write the same report bytes, which is the determinism the epic's outcome asks for.
  const run = (name: string): { report: SoakReport; text: string } => {
    const site = writeSite(join(dir, name));
    const result = mizzen(
      ["soak", site, "--out", join(dir, `${name}-out`), "--theme", themeDir, "--cycles", "1", "--concurrency", "4"],
      dir,
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return readReport(site);
  };

  const first = run("first");
  const second = run("second");

  assert.equal(JSON.parse(first.text).version, 1, "the report is version 1");
  assert.equal(first.text, second.text, "two runs of the same scenario write the same report bytes");

  // Every scenario reproduced the reference digest and named no leak.
  assert.deepEqual(
    first.report.scenarios.map((scenario) => scenario.status),
    ["passed", "passed", "passed", "passed"],
    "every long-running scenario passed",
  );
  for (const scenario of first.report.scenarios) {
    assert.equal(scenario.digest, first.report.digest, `${scenario.id} reproduces the reference digest`);
    assert.equal(scenario.leaks, undefined, `${scenario.id} leaks nothing`);
  }
  // The report names no absolute path from the machine that wrote it.
  assert.equal(first.text.includes(dir), false, "no absolute path leaks into the report");

  // The public trace the installed binary wrote replays read-only, from the same artifact.
  const replay = mizzen(["trace", "replay", join(dir, "first", "site", ".mizzen", "soak.trace.json"), "--json"], dir);
  assert.equal(replay.status, 0, replay.stderr || replay.stdout);
  const replayed = JSON.parse(replay.stdout) as { ok: boolean; events: number };
  assert.equal(replayed.ok, true, "the recorded trace replays");
  assert.equal(replayed.events, first.report.scenarios.length, "the trace records every scenario");

  const cycles = first.report.scenarios.reduce((sum, scenario) => sum + scenario.cycles, 0);
  return `soak ran ${first.report.scenarios.length} scenarios (${cycles} cycles total) that each reproduce ${first.report.digest.slice(0, 12)}, leaked nothing, replay from the trace, and two runs write the same bytes`;
}
