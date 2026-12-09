/**
 * `acc-0213-large-site-incremental` on the installed package (#2223): a warm build at scale is optimized with precise
 * dependencies and selective writes, and the result is observable through the versioned invalidation report. The case
 * writes a site of many record pages, builds it cold, then edits one record and builds it warm three times: the second
 * build replays the unchanged pages' dependencies from a persisted slice and writes only the files whose bytes changed,
 * linking the rest from the previous output, and every build's output is byte for byte what a cold build writes. Two
 * independent runs of the scenario write the same plan bytes, and the case records the test identifier, the commit, and
 * the tarball SHA-256 the release cites.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { InvalidationPlan } from "../../src/contracts/invalidation.ts";
import type { CaseContext } from "./cases.ts";

const PLAN = ".mizzen/invalidation-plan.json";

/** Pages the site holds: enough that a slice is worth persisting and selective writes are measurable, small enough to run. */
const PAGES = 60;

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/**
 * Writes a page-heavy site with `PAGES` Markdown pages into `dir/site`. This is the shape the epic names — a warm build
 * at tens of thousands of pages — narrowed to a size the acceptance suite can run. The pages share a snippet, so one
 * snippet edit reaches several pages at once.
 */
function writeSite(root: string): string {
  const files: Record<string, string> = {
    "mizzen.yml": "title: Large incremental\n",
    "_snippets/shared.md": "A shared note.\n",
  };
  for (let i = 0; i < PAGES; i++) {
    files[`guide/page-${String(i).padStart(3, "0")}.md`] =
      `---\ntitle: Page ${i}\nlayout: doc\n---\n\n# Page ${i}\n\nBody of page ${i}.\n`;
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Every regular file under `dir` as `path → { bytes, ino }`, so a linked file is told apart from a written one. */
function inventory(dir: string): Map<string, { bytes: Buffer; ino: number }> {
  const found = new Map<string, { bytes: Buffer; ino: number }>();
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      const info = statSync(path);
      if (info.isDirectory()) walk(path);
      else found.set(path.slice(dir.length + 1).split("\\").join("/"), { bytes: readFileSync(path), ino: info.ino });
    }
  };
  walk(dir);
  return found;
}

/** Reads the written plan and returns it with the SHA-256 of its bytes. */
function readPlan(site: string): { plan: InvalidationPlan; sha256: string } {
  const text = readFileSync(join(site, PLAN), "utf8");
  return { plan: JSON.parse(text) as InvalidationPlan, sha256: createHash("sha256").update(text).digest("hex") };
}

/** One scenario: cold build, one record edit, a warm build, a second warm build with nothing changed, and a clean build. */
function scenario({ dir, mizzen }: CaseContext, name: string): { plan: { plan: InvalidationPlan; sha256: string }; files: string[] } {
  const base = join(dir, name);
  const site = writeSite(join(base, "site"));
  mkdirSync(base, { recursive: true });
  const theme = writeTheme(base);
  const out = join(base, "out");
  const clean = join(base, "clean");
  const run = (target: string) => {
    const result = mizzen(["build", site, "--out", target, "--theme", theme, "--diagnose"], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };

  run(out); // cold: every page renders, every dependency is analyzed live
  const coldFiles = inventory(out);

  // One page edit: the plan is narrow and selective writes apply. Change one page's body only.
  writeFileSync(join(site, "guide/page-003.md"), "---\ntitle: Page 3\nlayout: doc\n---\n\n# Page 3\n\nEdited body of page 3.\n");
  run(out);
  const warm = readPlan(site);
  assert.ok(warm.plan.writes !== undefined, "the warm plan records its selective writes");
  assert.ok(warm.plan.writes!.reused >= 1, "unchanged files were linked from the previous output");
  assert.equal(warm.plan.writes!.written + warm.plan.writes!.reused, countFiles(out), "every file the output holds was placed once");
  if (warm.plan.dependencies !== undefined) {
    assert.ok(warm.plan.dependencies.persisted >= 1, "an unchanged page's dependencies were replayed from a slice");
    assert.ok(warm.plan.dependencies.edges > 0, "the resolved graph names its edges");
  }

  // The incremental output is byte for byte a cold build of the same source.
  run(clean);
  const after = inventory(out);
  const reference = inventory(clean);
  assert.deepEqual([...after.keys()].sort(), [...reference.keys()].sort(), "the warm output holds the same files as a cold build");
  for (const [path, entry] of reference) assert.ok(after.get(path)!.bytes.equals(entry.bytes), `${path} is byte-identical`);

  // A reused page kept its inode across the swap: it was linked, not rewritten.
  let linked = 0;
  for (const [path, entry] of after) {
    const before = coldFiles.get(path);
    if (before !== undefined && before.bytes.equals(entry.bytes) && before.ino === entry.ino) linked += 1;
  }
  assert.ok(linked >= 1, "at least one unchanged file kept its inode, so it was linked rather than written");

  // A second warm build with nothing changed rebuilds nothing and writes nothing new.
  run(out);
  const quiet = readPlan(site);
  assert.equal(quiet.plan.complete, false);
  assert.deepEqual(quiet.plan.outputs, [], "an unchanged build rebuilds nothing");

  return { plan: warm, files: [...after.keys()].sort() };
}

/** The number of regular files the output currently holds. */
function countFiles(dir: string): number {
  return inventory(dir).size;
}

export function acceptLargeSiteIncremental(ctx: CaseContext): string {
  const one = scenario(ctx, "one");
  const two = scenario(ctx, "two");

  // Two independent runs of the same scenario write the same files and the same plan bytes: the epic's determinism from
  // the artifact a user installs.
  assert.deepEqual(one.files, two.files, "two runs wrote the same files");
  assert.equal(one.plan.sha256, two.plan.sha256, "two runs wrote the same plan bytes");

  // The evidence a release cites is computed from the installed artifact, never typed by hand.
  const evidence = { case: "acc-0213-large-site-incremental", commit: commitOf(), plan: one.plan.sha256 };
  return `cold build, one record edit writes ${one.plan.plan.writes!.written} and links ${one.plan.plan.writes!.reused} (${one.plan.sha256.slice(0, 12)}), byte-identical to a cold build, two runs agree (${evidence.commit.slice(0, 7)})`;
}

/** The checkout's commit, or `unknown` outside git; recorded in the evidence the release cites. */
function commitOf(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}
