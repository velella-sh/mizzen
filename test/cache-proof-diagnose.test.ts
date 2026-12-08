/**
 * `mizzen reproduce <dir> --cache-proof` builds a site and proves the whole-build cache over its finished output. A
 * run restores the reference bytes on every hazard that can restore them and refuses the rest, so the report is the
 * same shape the published schema accepts and the reader parses. Two equivalent builds write byte-identical reports
 * (the run reads no clock and no unordered map), a `failed` scenario is never present, and the report names no absolute
 * path from the machine that wrote it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CACHE_PROOF_VERSION } from "../src/contracts/version.ts";
import type { CacheProofReport } from "../src/contracts/cache-proof.ts";
import { CACHE_PROOF_ORDER, cacheProofPasses, parseCacheProofReport } from "../src/pipeline/cache-proof.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));
const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const REPORT = ".mizzen/cache-proof.json";

/** A temporary two-page site, written under a fresh folder. */
function site(): string {
  const root = mkdtempSync(join(tmpdir(), "cache-proof-site-"));
  const files: Record<string, string> = {
    "mizzen.yml": "title: Cache Proof\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs `mizzen reproduce <site> --cache-proof` and returns the process result. */
function prove(root: string, out: string) {
  return spawnSync(process.execPath, [BIN, "reproduce", root, "--cache-proof", "--out", out, "--theme", THEME], {
    encoding: "utf8",
    cwd: REPO,
  });
}

/** Reads and parses the written report, failing when it is missing or malformed. */
function reportOf(root: string): { report: CacheProofReport; text: string } {
  const text = readFileSync(join(root, REPORT), "utf8");
  assert.equal(text.endsWith("\n"), true, "the report ends with one line feed");
  const parsed = parseCacheProofReport(JSON.parse(text));
  assert.deepEqual(parsed.problems, [], `the written report parses: ${JSON.stringify(parsed.problems)}`);
  assert.ok(parsed.report !== undefined);
  return { report: parsed.report, text };
}

test("a clean run proves every hazard on the built output and exits 0", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "cache-proof-out-"));
  try {
    const run = prove(root, join(parent, "dist"));
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const { report, text } = reportOf(root);
    assert.equal(JSON.parse(text).version, CACHE_PROOF_VERSION);
    assert.deepEqual(report.scenarios.map((scenario) => scenario.id), [...CACHE_PROOF_ORDER], "every hazard, in order");
    assert.equal(cacheProofPasses(report), true, "no hazard published bytes that differ from the build");
    // The hazards that must restore restore the build's own digest; the ones that must miss are refused for the reason
    // the reader already knows.
    const clean = report.scenarios.find((scenario) => scenario.id === "clean-hit")!;
    assert.equal(clean.status, "restored");
    assert.equal(clean.digest, report.digest, "the clean hit restores the reference digest");
    assert.equal(report.scenarios.find((scenario) => scenario.id === "missing-entry")!.status, "missed");
    assert.equal(report.scenarios.find((scenario) => scenario.id === "incompatible-format")!.status, "missed");
    // The report names no absolute path from this machine.
    assert.equal(text.includes(root), false, "the site path does not leak");
    assert.equal(text.includes(THEME), false, "the theme path does not leak");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("two equivalent builds write byte-identical cache proofs", () => {
  const first = site();
  const second = site();
  const outA = mkdtempSync(join(tmpdir(), "cache-proof-out-"));
  const outB = mkdtempSync(join(tmpdir(), "cache-proof-out-"));
  try {
    assert.equal(prove(first, join(outA, "dist")).status, 0);
    assert.equal(prove(second, join(outB, "dist")).status, 0);
    assert.equal(reportOf(first).text, reportOf(second).text, "two equivalent builds write the same report bytes");
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
    rmSync(outA, { recursive: true, force: true });
    rmSync(outB, { recursive: true, force: true });
  }
});

test("--format json prints the same report the file holds", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "cache-proof-out-"));
  try {
    const run = spawnSync(process.execPath, [BIN, "reproduce", root, "--cache-proof", "--format", "json", "--out", join(parent, "dist"), "--theme", THEME], {
      encoding: "utf8",
      cwd: REPO,
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const printed = parseCacheProofReport(JSON.parse(run.stdout));
    assert.deepEqual(printed.problems, []);
    assert.equal(run.stdout, reportOf(root).text, "the printed JSON is the file's own bytes");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a site with an error is refused before a proof is written, naming the finding", () => {
  const root = site();
  const parent = mkdtempSync(join(tmpdir(), "cache-proof-out-"));
  try {
    // A page that names a layout the theme does not ship is a build error: the proof stops instead of proving a
    // half-built site.
    writeFileSync(join(root, "broken.md"), "---\ntitle: Broken\nlayout: nope\n---\n# Broken\n");
    const run = prove(root, join(parent, "dist"));
    assert.equal(run.status, 1, "a build with an error exits 1");
    assert.match(run.stderr, /render\.unknown-layout/, "the finding is named");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});
