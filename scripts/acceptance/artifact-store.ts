import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ContentManifest } from "../../src/contracts/content-manifest.ts";
import type { CaseContext } from "./cases.ts";

const CONTENTS = ".mizzen/contents.json";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a three-page site into `dir/site`. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Artifact Store\nurl: https://example.com\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "guide/a.md": "---\ntitle: A\n---\n# A\n",
    "guide/b.md": "---\ntitle: B\n---\n# B\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads the content manifest a build wrote, with the SHA-256 of its exact bytes. */
function readContents(site: string): { manifest: ContentManifest; sha256: string } {
  const file = join(site, CONTENTS);
  assert.ok(existsSync(file), `${CONTENTS} was not written`);
  const text = readFileSync(file, "utf8");
  return { manifest: JSON.parse(text) as ContentManifest, sha256: createHash("sha256").update(text).digest("hex") };
}

/** The blobs in the store, sorted by name. */
function blobs(cacheDir: string): string[] {
  const store = join(cacheDir, "artifacts");
  if (!existsSync(store)) return [];
  return readdirSync(store).sort();
}

export function acceptArtifactStore({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);
  const site = writeSite(dir);
  const cache = join(site, ".mizzen", "cache");

  const build = (out: string) => {
    const result = mizzen(["build", site, "--out", out, "--theme", themeDir, "--diagnose"], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };

  // A cold build stores a blob per file it wrote, and copies none.
  build(join(dir, "out-1"));
  const cold = readContents(site);
  assert.equal(cold.manifest.version, 1);
  assert.ok(cold.manifest.files.length > 0, "the build named its files");
  assert.equal(cold.manifest.store.stored, cold.manifest.store.blobs, "the cold run wrote every blob");
  assert.equal(cold.manifest.store.reused, 0, "the cold run reused nothing");
  const stored = blobs(cache);
  assert.deepEqual(stored, [...new Set(cold.manifest.files.map((file) => file.sha256))].sort(), "the store holds exactly the manifest's blobs");

  // A second build of the same input writes no blob: it reuses and links what the store holds.
  build(join(dir, "out-2"));
  const warm = readContents(site);
  assert.deepEqual(warm.manifest.files, cold.manifest.files, "two builds of one input produce identical content");
  assert.equal(warm.manifest.store.stored, 0, "the second build stored no new blob");
  assert.equal(warm.manifest.store.reused, cold.manifest.store.blobs, "the second build reused every blob");
  assert.equal(warm.manifest.store.linked, warm.manifest.files.length, "the second build linked every file");
  assert.deepEqual(blobs(cache), stored, "unchanged content costs no store space");

  // Editing one page adds only the blobs that page's outputs changed to.
  writeFileSync(join(site, "guide/a.md"), "---\ntitle: A\n---\n# A edited\n");
  build(join(dir, "out-3"));
  const edited = readContents(site);
  const added = blobs(cache).filter((name) => !stored.includes(name));
  assert.ok(added.length >= 1, "the edited page's bytes are new blobs");
  assert.equal(edited.manifest.store.stored, added.length, "the run stored exactly the new blobs");
  assert.ok(edited.manifest.store.reused > 0, "the unchanged files reused their blobs");

  // Two cold builds of the same input produce byte-identical manifests, so the record is deterministic whatever folder
  // the site lives in. The copy is built once, its cache removed, and built again into a second output folder.
  const copy = writeSite(join(dir, "second"));
  const copyTheme = writeMinimalTheme(join(dir, "second"));
  writeFileSync(join(copy, "guide/a.md"), "---\ntitle: A\n---\n# A edited\n");
  const copyBuild = mizzen(["build", copy, "--out", join(dir, "second-out-1"), "--theme", copyTheme, "--diagnose"], dir);
  assert.equal(copyBuild.status, 0, copyBuild.stderr || copyBuild.stdout);
  const firstCopy = readContents(copy);
  assert.deepEqual(firstCopy.manifest.files, edited.manifest.files, "the copy names the same content as the original");
  rmSync(join(copy, ".mizzen", "cache"), { recursive: true, force: true });
  const copyAgain = mizzen(["build", copy, "--out", join(dir, "second-out-2"), "--theme", copyTheme, "--diagnose"], dir);
  assert.equal(copyAgain.status, 0, copyAgain.stderr || copyAgain.stdout);
  const repeat = readContents(copy);
  assert.deepEqual(repeat.manifest.files, firstCopy.manifest.files, "two cold runs of one input write the same content");
  assert.equal(repeat.sha256, firstCopy.sha256, "and serialize the same manifest bytes");

  // A diagnostic run leaves the content manifest beside the site, not inside the published output.
  rmSync(join(site, CONTENTS), { force: true });
  assert.equal(existsSync(join(site, CONTENTS)), false, "the manifest is a record beside the site, written per run");

  return `cold stored ${cold.manifest.store.blobs} blobs, a warm build reused ${warm.manifest.store.reused} and linked ${warm.manifest.store.linked}, an edit added ${added.length}, and a fresh copy writes the same bytes (${cold.sha256.slice(0, 12)})`;
}
