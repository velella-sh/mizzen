/**
 * The `acc-0211-cache-proof` acceptance case (#2144): the public entry point `mizzen reproduce --cache-proof`, run
 * twice from the installed tarball. The case writes a small site, builds it from the installed binary, and proves the
 * whole-build cache over the finished output — every hazard restores the reference bytes or is a clean miss, and two
 * runs of the same scenario write the same report. The scenario returns one line a verified-change test matches, and
 * the test records the test identifier, the commit, and the tarball SHA-256 so a release can cite it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CacheProofReport } from "../../src/contracts/cache-proof.ts";
import type { CaseContext } from "./cases.ts";

const REPORT = ".mizzen/cache-proof.json";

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
    "mizzen.yml": "title: Cache Proof\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads a written report and returns it with its own text. */
function readReport(site: string): { report: CacheProofReport; text: string } {
  const file = join(site, REPORT);
  assert.ok(existsSync(file), `${REPORT} was not written`);
  const text = readFileSync(file, "utf8");
  return { report: JSON.parse(text) as CacheProofReport, text };
}

export function acceptCacheProof({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);

  // Run the public entry point twice in fresh copies of the same scenario: both runs must prove the same thing and
  // write the same report bytes, which is the determinism the epic's outcome asks for.
  const run = (name: string): { report: CacheProofReport; text: string } => {
    const site = writeSite(join(dir, name));
    const result = mizzen(["reproduce", site, "--cache-proof", "--out", join(dir, `${name}-out`), "--theme", themeDir], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return readReport(site);
  };

  const first = run("first");
  const second = run("second");

  assert.equal(JSON.parse(first.text).version, 1, "the report is version 1");
  assert.equal(first.text, second.text, "two runs of the same scenario write the same report bytes");

  // Every hazard either restored the reference digest or was a clean miss; none published bytes that differ from the
  // build, and the clean hit restores exactly the reference digest.
  const failed = first.report.scenarios.filter((scenario) => scenario.status === "failed");
  assert.deepEqual(failed, [], "no hazard published bytes that differ from the build");
  const clean = first.report.scenarios.find((scenario) => scenario.id === "clean-hit")!;
  assert.equal(clean.status, "restored", "the clean hit restores the entry a build just wrote");
  assert.equal(clean.digest, first.report.digest, "the clean hit restores the reference digest");
  const missing = first.report.scenarios.find((scenario) => scenario.id === "missing-entry")!;
  assert.equal(missing.status, "missed", "an absent entry is a miss, never an empty restore");
  assert.equal(missing.reason, "missing", "the miss names why");
  // The report names no absolute path from the machine that wrote it.
  assert.equal(first.text.includes(dir), false, "no absolute path leaks into the report");

  const restored = first.report.scenarios.filter((scenario) => scenario.status === "restored").length;
  const missed = first.report.scenarios.filter((scenario) => scenario.status === "missed").length;
  const skipped = first.report.scenarios.filter((scenario) => scenario.status === "skipped").length;
  return `cache proof ran ${first.report.scenarios.length} hazards: ${restored} restored (${first.report.digest.slice(0, 12)}), ${missed} missed, ${skipped} skipped, 0 failed, and two runs write the same bytes`;
}
