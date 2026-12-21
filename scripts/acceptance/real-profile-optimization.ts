/**
 * The `acc-0213-real-profile-optimization` acceptance case: from the installed binary, build a site twice with
 * `--diagnose`, prove the profile is the version 1 shape and the published bytes do not move between the runs, then
 * compare the measurement with a committed ceiling. A build within the corpus exits 0 and two runs print the same
 * bytes; one over a ceiling exits 1 and names the corpus line; an unknown field is refused by name. The case reads no
 * network and no checkout: it writes its own theme and site into the temporary folder.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CaseContext } from "./cases.ts";

/** The profile `--diagnose` writes, relative to the site root. */
const PROFILE = ".mizzen/build-profile.json";
const STAGES = ".mizzen/build-stages.json";

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A minimal theme with one layout, so the site builds without a checkout. */
function theme(dir: string): string {
  const root = join(dir, "theme");
  tree(root, {
    "src/index.ts": 'export const theme = { name: "acceptance", folders: ["layouts"] };\n',
    "layouts/doc.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
  });
  return root;
}

/** A two-page site whose pages share a heading, so `related` measures real work. */
function site(dir: string, name: string): string {
  const root = join(dir, name);
  tree(root, {
    "mizzen.yml": "title: Real Profile\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n# Overview\n\nSee [the guide](guide.md).\n",
    "guide.md": "---\ntitle: Guide\n---\n# Overview\n\nBack to [home](index.md).\n",
  });
  return root;
}

/** Every file under `root`, relative and sorted, with its bytes. */
function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const path of (readdirSync(root, { recursive: true }) as string[]).sort()) {
    if (path.endsWith(".mizzen") || path.includes(".mizzen/")) continue;
    try {
      files[path.split("\\").join("/")] = readFileSync(join(root, path), "utf8");
    } catch {
      // A folder entry is not a file.
    }
  }
  return files;
}

/** Reads one written profile, failing when it is missing or not JSON. */
function profileOf(root: string): Record<string, any> {
  return JSON.parse(readFileSync(join(root, PROFILE), "utf8")) as Record<string, any>;
}

/** The report without its measurements: the shape two runs of the same site must share. */
function shape(report: Record<string, any>): Record<string, unknown> {
  return {
    version: report["version"],
    cached: report["cached"],
    stages: (report["stages"] as { id: string }[]).map((stage) => stage.id),
    outputs: (report["outputs"] as { name: string }[]).map((output) => output.name),
    counts: report["counts"],
  };
}

/** A corpus every measurement of the two-page site fits, recorded as a ceiling on `related`. */
function corpus(pages: number, totalMs = 600_000): string {
  const stages = Object.fromEntries(
    ["config", "discover", "front-matter", "markdown", "html", "model", "render", "outputs"].map((id) => [id, 600_000]),
  );
  return `${JSON.stringify({ version: 1, format: "mizzen-profile-corpus", site: "acceptance", pages, budgets: { totalMs, stages, outputs: { related: 600_000 } } }, null, 2)}\n`;
}

/** Removes the site's build cache, so the next build is cold and measures its stages. */
function cold(root: string): void {
  rmSync(join(root, ".mizzen", "cache"), { recursive: true, force: true });
}

export function acceptRealProfileOptimization({ dir, mizzen }: CaseContext): string {
  const themeDir = theme(dir);
  const first = site(dir, "one");
  const second = site(dir, "two");
  const build = (root: string, out: string, extra: readonly string[] = []) =>
    mizzen(["build", root, "--out", out, "--theme", themeDir, "--diagnose", ...extra], dir);

  // Two cold builds of the same site: the published bytes and the stage report do not move, and the profile is the
  // same shape. The milliseconds are a measurement, so they are not compared.
  const one = build(first, join(dir, "out-one"));
  assert.equal(one.status, 0, one.stderr || one.stdout);
  const two = build(second, join(dir, "out-two"));
  assert.equal(two.status, 0, two.stderr || two.stdout);
  assert.deepEqual(snapshot(join(dir, "out-one")), snapshot(join(dir, "out-two")), "two runs publish the same bytes");
  assert.equal(
    readFileSync(join(first, STAGES), "utf8"),
    readFileSync(join(second, STAGES), "utf8"),
    "two runs write the same stage report",
  );

  const report = profileOf(first);
  assert.equal(report["version"], 1, "the profile is version 1");
  assert.equal(report["cached"], false);
  assert.deepEqual(
    (report["stages"] as { id: string }[]).map((stage) => stage.id),
    ["config", "discover", "front-matter", "markdown", "html", "model", "render", "outputs"],
    "all eight stages, in order",
  );
  assert.ok((report["outputs"] as { name: string }[]).some((output) => output.name === "related"), "related is measured");
  assert.equal(report["counts"]["pages"], 2, "two pages were assembled");
  assert.deepEqual(shape(report), shape(profileOf(second)), "two runs write the same profile shape");

  // A corpus every measurement fits: two cold runs pass and print the same bytes.
  const pass = join(dir, "corpus.json");
  writeFileSync(pass, corpus(2));
  const run = (name: string, file = pass) => {
    const root = site(dir, name);
    return build(root, join(dir, `out-${name}`), ["--profile-corpus", file]);
  };
  const passOne = run("pass-one");
  assert.equal(passOne.status, 0, passOne.stderr || passOne.stdout);
  const passTwo = run("pass-two");
  assert.equal(passTwo.status, 0, passTwo.stderr || passTwo.stdout);
  assert.equal(passTwo.stdout, passOne.stdout, "two runs within the corpus print the same bytes");

  // One ceiling the build cannot meet: exit 1 with the corpus line and a stable code.
  const tight = join(dir, "tight.json");
  writeFileSync(tight, corpus(2, 0));
  const broke = run("tight-one", tight);
  assert.equal(broke.status, 1, "a build over its ceiling exits 1");
  assert.match(broke.stdout, /profile\.regressed/);
  assert.ok(broke.stdout.includes(tight), "the finding names the corpus file");
  assert.match(broke.stdout, /:7:5\s+profile\.regressed/, "the finding points at the totalMs ceiling");

  // An unknown field is refused by name, not guessed or dropped.
  const unknown = join(dir, "unknown.json");
  writeFileSync(unknown, `${JSON.stringify({ ...JSON.parse(corpus(2)), extra: true }, null, 2)}\n`);
  const refused = build(site(dir, "unknown-one"), join(dir, "out-unknown"), ["--profile-corpus", unknown]);
  assert.equal(refused.status, 1, "an unknown corpus field exits 1");
  assert.match(refused.stdout, /profile-corpus\.unknown-key/);

  // A second build of the same site is a cache hit; it measured no stage, so a comparison says so instead of failing
  // every output.
  cold(first);
  assert.equal(build(first, join(dir, "out-warm-1"), ["--profile-corpus", pass]).status, 0, "a cold run passes");
  const warm = build(first, join(dir, "out-warm-1"), ["--profile-corpus", pass]);
  assert.equal(warm.status, 1, "a cache hit cannot be compared");
  assert.match(warm.stdout, /profile\.cached/);

  return `two cold runs publish identical bytes and the same ${(report["stages"] as unknown[]).length}-stage profile shape (${report["counts"]["pages"]} pages), two corpus runs print identical bytes, a tight ceiling is named at its line, and an unknown field is refused`;
}
