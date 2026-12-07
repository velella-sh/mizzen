/**
 * `acc-0210-adoption-recipes`: the three getting-started workflows, run from the installed CLI in one temporary folder.
 *
 * A basic site copies a starter (dropping its optional language), a data-driven site generates record pages from one
 * data file and adds a record, and a verified change hashes a build, reproduces it from the recorded report, and proves
 * the replay wrote the same manifest hash. The whole scenario runs twice and the two runs must write the same output
 * bytes, which is the epic's determinism promise.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { CaseContext } from "./cases.ts";

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A theme with one layout and the three starters the workflows copy. */
function writeTheme(dir: string): string {
  const root = join(dir, "theme");
  tree(root, {
    "src/index.ts": 'export const theme = { name: "acceptance", folders: ["layouts"] };\n',
    "layouts/doc.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
    "starters/basic/starter.json": `${JSON.stringify(
      {
        version: 1,
        title: "Basic",
        description: "A basic site.",
        languages: { default: "en", optional: [{ code: "fa", name: "فارسی", prefix: "/fa" }] },
      },
      null,
      2,
    )}\n`,
    "starters/basic/mizzen.yml": "title: Basic\n",
    "starters/basic/index.md": "---\ntitle: Home\nlayout: doc\n---\n# Home\n",
    "starters/basic/guide/page.md": "---\ntitle: Page\nlayout: doc\n---\n# Page\n",
    "starters/basic/fa/guide.md": "---\ntitle: راهنما\nlayout: doc\n---\n# راهنما\n",
    "starters/data/starter.json": `${JSON.stringify({ version: 1, title: "Data", description: "A data site." }, null, 2)}\n`,
    "starters/data/mizzen.yml":
      "title: Catalogue\ncollections:\n  kits:\n    source: _data/kits.yml\n    id: id\n    template: _templates/kit.md\n    permalink: /kits/{id}/\n",
    "starters/data/_data/kits.yml":
      "- id: alpha\n  title: Alpha\n  summary: The first kit.\n- id: beta\n  title: Beta\n  summary: The second kit.\n",
    "starters/data/_templates/kit.md": '---\ntitle: "{title}"\nlayout: doc\n---\n# :field[title]\n\n:field[summary]\n',
    "starters/data/index.md": "---\ntitle: Home\nlayout: doc\n---\n# Home\n",
    "starters/data/kits.md":
      '---\ntitle: Kits\nlayout: doc\n---\n# Kits\n\n::data-table{from=kits columns="title"}\n',
  });
  return root;
}

/** Every file under `root` except `.mizzen`, as path NUL content, hashed in path order. */
function digestOfTree(root: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name === ".mizzen") continue;
        walk(path);
      } else {
        hash.update(relative(root, path).split(sep).join("/")).update("\0").update(readFileSync(path)).update("\n");
      }
    }
  };
  walk(root);
  return hash.digest("hex");
}

function readManifestHash(out: string): string {
  const file = join(out, ".mizzen", "manifest.json");
  assert.ok(existsSync(file), `${file} was not written`);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as { build: { hash: string } };
  return manifest.build.hash;
}

/** Runs the three workflows under `base` and returns a digest of the bytes they wrote. */
function runOnce(base: string, ctx: CaseContext, themeRoot: string): string {
  mkdirSync(base, { recursive: true });
  const run = (args: readonly string[]): string => {
    const result = ctx.mizzen(args, base);
    assert.equal(result.status, 0, `${args.join(" ")} exited ${result.status}\n${result.stdout}${result.stderr}`);
    return result.stdout;
  };

  // The basic site: copy a starter, drop its optional language, check, and build.
  const basic = join(base, "site-basic");
  run(["init", basic, "--starter", "basic", "--theme", themeRoot, "--lang", ""]);
  assert.ok(existsSync(join(basic, "guide", "page.md")), "the starter's page was copied");
  assert.ok(!existsSync(join(basic, "starter.json")), "starter.json was copied");
  assert.ok(!existsSync(join(basic, "fa")), "the dropped optional language was copied");
  run(["check", basic, "--theme", themeRoot]);
  const basicOut = join(base, "dist-basic");
  run(["build", basic, "--out", basicOut, "--theme", themeRoot]);
  assert.ok(existsSync(join(basicOut, "index.html")), "the basic site did not build");

  // The data-driven site: copy a starter, build its records, add one record, and build again.
  const data = join(base, "site-data");
  run(["init", data, "--starter", "data", "--theme", themeRoot]);
  const dataOut = join(base, "dist-data");
  run(["build", data, "--out", dataOut, "--theme", themeRoot]);
  for (const id of ["alpha", "beta"]) assert.ok(existsSync(join(dataOut, "kits", id, "index.html")), `the ${id} record page was not generated`);
  writeFileSync(
    join(data, "_data", "kits.yml"),
    "- id: alpha\n  title: Alpha\n  summary: The first kit.\n- id: beta\n  title: Beta\n  summary: The second kit.\n- id: gamma\n  title: Gamma\n  summary: The third kit.\n",
  );
  const dataOut2 = join(base, "dist-data-2");
  run(["build", data, "--out", dataOut2, "--theme", themeRoot]);
  assert.ok(existsSync(join(dataOut2, "kits", "gamma", "index.html")), "the added record page was not generated");

  // The verified change: build with a report, verify the bytes, and reproduce the recorded build.
  const verifiedOut = join(base, "dist-verified");
  run(["build", basic, "--out", verifiedOut, "--theme", themeRoot, "--diagnose"]);
  run(["verify", verifiedOut]);
  const report = join(basic, ".mizzen", "build-report.json");
  assert.ok(existsSync(report), "the build wrote no report");
  const recorded = join(base, "build-1.json");
  writeFileSync(recorded, readFileSync(report));
  const replay = join(base, "dist-replay");
  run(["reproduce", recorded, basic, "--out", replay, "--theme", themeRoot]);
  assert.equal(readManifestHash(replay), readManifestHash(verifiedOut), "the replay wrote a different manifest hash");

  return digestOfTree(basicOut) + digestOfTree(dataOut2);
}

export function acceptAdoptionRecipes({ dir, mizzen }: CaseContext): string {
  const themeRoot = writeTheme(dir);
  const first = runOnce(join(dir, "run-1"), { dir, mizzen }, themeRoot);
  const second = runOnce(join(dir, "run-2"), { dir, mizzen }, themeRoot);
  assert.equal(second, first, "two runs of the three workflows wrote different bytes");
  return `basic site built, data site generated 3 record pages, verified change reproduced twice (${first.slice(0, 12)})`;
}
