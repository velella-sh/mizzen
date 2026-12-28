/**
 * `mizzen build --diagnose` writes `.mizzen/build-profile.json`, the versioned report naming each stage's measured wall
 * time, each output's measured wall time, and the three largest costs. Two equivalent builds write the same structure
 * (the milliseconds are a measurement), a whole-build cache hit ran only the config stage, and `--profile-corpus`
 * compares the measurement with a committed ceiling: a build within it exits 0, one over it names the corpus line, an
 * unknown field is refused, and comparing a cache hit says so instead of reporting every output missing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUILD_PROFILE_VERSION } from "../src/contracts/version.ts";
import type { BuildProfileReport } from "../src/contracts/build-profile.ts";
import { BUILD_STAGE_ORDER } from "../src/pipeline/stages.ts";
import { parseBuildProfileReport } from "../src/pipeline/profile.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));
const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const PROFILE = ".mizzen/build-profile.json";

/** A temporary site with the given pages, written under a fresh folder. */
function site(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "profile-site-"));
  for (const [path, text] of Object.entries({ "mizzen.yml": "title: Profile\nurl: https://example.com\n", ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs `mizzen build --diagnose` with extra flags and returns the process result. */
function build(root: string, out: string, extra: readonly string[] = []) {
  return spawnSync(process.execPath, [BIN, "build", root, "--out", out, "--theme", THEME, "--diagnose", ...extra], {
    encoding: "utf8",
    cwd: REPO,
  });
}

/** Reads and parses the written profile, failing when it is missing or malformed. */
function reportOf(root: string): { report: BuildProfileReport; text: string } {
  const text = readFileSync(join(root, PROFILE), "utf8");
  assert.equal(text.endsWith("\n"), true, "the profile ends with one line feed");
  const parsed = parseBuildProfileReport(JSON.parse(text));
  assert.deepEqual(parsed.problems, [], `the written profile parses: ${JSON.stringify(parsed.problems)}`);
  assert.ok(parsed.report !== undefined);
  return { report: parsed.report, text };
}

/** Removes the site's build cache, so the next build is cold and actually measures its stages. */
function cold(root: string): void {
  rmSync(join(root, ".mizzen", "cache"), { recursive: true, force: true });
}

/** A corpus whose ceilings every measurement of a tiny site fits, recorded as a bottleneck on `related`. */
function corpus(pages: number, totalMs = 600_000): string {
  const stages = Object.fromEntries(BUILD_STAGE_ORDER.map((id) => [id, 600_000]));
  return `${JSON.stringify({ version: 1, format: "mizzen-profile-corpus", site: "test", pages, budgets: { totalMs, stages, outputs: { related: 600_000 } } }, null, 2)}\n`;
}

test("a diagnose build writes a version 1 profile naming every stage, the outputs, and the largest costs", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n", "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n" });
  const out = mkdtempSync(join(tmpdir(), "profile-out-"));
  try {
    const run = build(root, join(out, "dist"));
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const { report, text } = reportOf(root);
    assert.equal(JSON.parse(text).version, BUILD_PROFILE_VERSION);
    assert.equal(report.cached, false);
    assert.deepEqual(report.stages.map((stage) => stage.id), [...BUILD_STAGE_ORDER], "all eight stages, in order");
    assert.ok(report.stages.every((stage) => stage.ms >= 0), "every stage measured a whole, non-negative time");
    assert.ok(report.outputs.some((output) => output.name === "related"), "the outputs name what ran");
    assert.deepEqual(report.outputs.map((output) => output.name), [...report.outputs.map((output) => output.name)].sort(), "outputs ascend by name");
    assert.ok(report.bottlenecks.length > 0 && report.bottlenecks.length <= 3, "at most three bottlenecks");
    const sizes = report.bottlenecks.map((entry) => entry.ms);
    assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a), "bottlenecks descend");
    assert.equal(report.counts.pages, 2, "the two source pages were assembled");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("a diagnose build with workers records the pool's spawn, transfer, init, and render-wait timings", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n", "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n" });
  const out = mkdtempSync(join(tmpdir(), "profile-out-"));
  try {
    const run = build(root, join(out, "dist"), ["--workers", "2"]);
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const { report } = reportOf(root);
    assert.ok(report.workers !== undefined, "a worker build records its pool timings");
    assert.equal(report.workers.count, 2);
    for (const ms of [report.workers.spawnMs, report.workers.transferMs, report.workers.initMs, report.workers.renderWaitMs]) {
      assert.ok(Number.isInteger(ms) && ms >= 0, "worker timings are whole milliseconds");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("--profile-corpus without --diagnose is a usage error, not a silent no-op", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const out = mkdtempSync(join(tmpdir(), "profile-out-"));
  try {
    const run = spawnSync(process.execPath, [BIN, "build", root, "--out", join(out, "dist"), "--theme", THEME, "--profile-corpus", join(out, "corpus.json")], { encoding: "utf8", cwd: REPO });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /--profile-corpus needs --diagnose/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("two equivalent builds write the same profile structure, and a cache hit measured only the config stage", () => {
  const make = () => site({ "index.md": "---\ntitle: Home\n---\n# Home\n", "guide/install.md": "---\ntitle: Install\n---\n# Install\n" });
  const first = make();
  const second = make();
  const outA = mkdtempSync(join(tmpdir(), "profile-out-"));
  const outB = mkdtempSync(join(tmpdir(), "profile-out-"));
  try {
    assert.equal(build(first, join(outA, "dist")).status, 0);
    assert.equal(build(second, join(outB, "dist")).status, 0);
    /** The report without its measurements: the shape a second run must reproduce. */
    const shape = (report: BuildProfileReport) => ({
      version: report.version,
      cached: report.cached,
      stages: report.stages.map((stage) => stage.id),
      outputs: report.outputs.map((output) => output.name),
      counts: report.counts,
    });
    assert.deepEqual(shape(reportOf(first).report), shape(reportOf(second).report), "two equivalent builds have the same shape");

    const warmOut = mkdtempSync(join(tmpdir(), "profile-out-"));
    const warm = build(first, join(warmOut, "dist"));
    assert.equal(warm.status, 0, warm.stderr || warm.stdout);
    const profile = reportOf(first).report;
    assert.equal(profile.cached, true, "the second build was a whole-build cache hit");
    assert.equal(profile.stages[0]!.id, "config");
    assert.ok(profile.stages.slice(1).every((stage) => stage.ms === 0), "every later stage measured 0");
    assert.deepEqual(profile.outputs, [], "a cache hit ran no output");
    assert.equal(profile.counts.pages, 0, "a cache hit assembled no page");
  } finally {
    for (const path of [first, second, outA, outB]) rmSync(path, { recursive: true, force: true });
  }
});

test("a corpus comparison passes within its ceilings and names the line of one over budget", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n", "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n" });
  const outA = mkdtempSync(join(tmpdir(), "profile-out-"));
  const outB = mkdtempSync(join(tmpdir(), "profile-out-"));
  const pass = join(outA, "corpus.json");
  const tight = join(outB, "corpus.json");
  try {
    writeFileSync(pass, corpus(2));
    cold(root);
    const clean = build(root, join(outA, "dist"), ["--profile-corpus", pass]);
    assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
    assert.equal(clean.stdout.includes("profile."), false, "a build within every ceiling reports no profile finding");

    writeFileSync(tight, corpus(2, 0));
    cold(root);
    const over = build(root, join(outB, "dist"), ["--profile-corpus", tight]);
    assert.equal(over.status, 1, "a build over its ceiling exits 1");
    assert.match(over.stdout, /profile\.regressed/);
    assert.ok(over.stdout.includes(tight), "the finding names the corpus file");
    assert.match(over.stdout, /:7:5\s+profile\.regressed/, "the finding points at the totalMs ceiling");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outA, { recursive: true, force: true });
    rmSync(outB, { recursive: true, force: true });
  }
});

test("an unknown corpus field is refused with its position, and comparing a cache hit says so", () => {
  const root = site({ "index.md": "---\ntitle: Home\n---\n# Home\n" });
  const out = mkdtempSync(join(tmpdir(), "profile-out-"));
  try {
    const unknown = join(out, "unknown.json");
    writeFileSync(unknown, `${JSON.stringify({ ...JSON.parse(corpus(1)), extra: true }, null, 2)}\n`);
    const refused = build(root, join(out, "dist-1"), ["--profile-corpus", unknown]);
    assert.equal(refused.status, 1, "an unknown field is an error");
    assert.match(refused.stdout, /profile-corpus\.unknown-key/);
    assert.ok(refused.stdout.includes(unknown), "the finding names the corpus file");

    // The corpus matches the first build's structure, so a second build is a cache hit and is refused as such.
    const matching = join(out, "matching.json");
    writeFileSync(matching, corpus(1));
    cold(root);
    assert.equal(build(root, join(out, "dist-2"), ["--profile-corpus", matching]).status, 0);
    const cached = build(root, join(out, "dist-2"), ["--profile-corpus", matching]);
    assert.equal(cached.status, 1, "a cache hit cannot be compared");
    assert.match(cached.stdout, /profile\.cached/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});
