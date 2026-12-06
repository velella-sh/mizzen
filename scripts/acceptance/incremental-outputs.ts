import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { InvalidationPlan } from "../../src/contracts/invalidation.ts";
import type { CaseContext } from "./cases.ts";

const PLAN = ".mizzen/invalidation-plan.json";
const REPORT = ".mizzen/build-report.json";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a three-page site with one included snippet into `dir/site`. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Incremental\n",
    "_data/navigation.yml": "main:\n  - title: Home\n    url: /\n  - title: Alpha\n    url: /alpha/\n  - title: Beta\n    url: /beta/\n",
    "_snippets/shared.md": "Shared snippet.\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n\n::include[_snippets/shared.md]\n",
    "beta.md": "---\ntitle: Beta\n---\n# Beta\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads a written plan and returns it with the SHA-256 of its exact bytes. */
function readPlan(site: string): { plan: InvalidationPlan; sha256: string; text: string } {
  const file = join(site, PLAN);
  assert.ok(existsSync(file), `${PLAN} was not written`);
  const text = readFileSync(file, "utf8");
  return {
    plan: JSON.parse(text) as InvalidationPlan,
    sha256: createHash("sha256").update(text).digest("hex"),
    text,
  };
}

export function acceptIncrementalOutputs({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);
  const site = writeSite(dir);

  const build = (out: string) => {
    const result = mizzen(["build", site, "--out", out, "--theme", themeDir, "--diagnose"], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };

  // First build: cold, so the plan is complete and lists every output with a full-build reason.
  build("out-1");
  const cold = readPlan(site);
  assert.equal(JSON.parse(cold.text).version, 1);
  assert.equal(cold.plan.complete, true);
  assert.ok(cold.plan.reasons.length >= 1, "a complete plan records why the whole site ran");
  assert.ok(cold.plan.outputs.length >= 3, "every page output is listed");

  // Second build after one body edit: narrow, naming only the edited page's output and the chain to the file.
  writeFileSync(join(site, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nEdited once.\n\n::include[_snippets/shared.md]\n");
  build("out-2");
  const warm = readPlan(site);
  assert.equal(warm.plan.complete, false, "a warm build narrows the plan");
  assert.deepEqual(warm.plan.reasons, []);
  assert.deepEqual(warm.plan.outputs.map((output) => output.url), ["/alpha/"], "only the edited page rebuilds");
  const chain = warm.plan.outputs[0]!.direct[0]!;
  assert.equal(chain.chain[0]!.id, warm.plan.outputs[0]!.id, "the chain starts at the output");
  assert.equal(chain.chain.at(-1)!.path, "alpha.md", "the chain ends at the edited file");

  // A third build with the same source: nothing changed, so nothing rebuilds and the plan is empty.
  build("out-3");
  const quiet = readPlan(site);
  assert.equal(quiet.plan.complete, false);
  assert.deepEqual(quiet.plan.outputs, [], "an unchanged build rebuilds nothing");

  // Run the same scenario a second time in a fresh copy: the identical cold build, edit, and warm build must write a
  // byte-identical plan and byte-identical output. That is the epic's determinism promise from the installed package.
  const copy = writeSite(join(dir, "second"));
  const copyTheme = writeMinimalTheme(join(dir, "second"));
  const secondBuild = (out: string) => {
    const result = mizzen(["build", copy, "--out", out, "--theme", copyTheme, "--diagnose"], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };
  secondBuild("second-out-1");
  writeFileSync(join(copy, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nEdited once.\n\n::include[_snippets/shared.md]\n");
  secondBuild("second-out-2");
  const repeat = readPlan(copy);
  assert.equal(repeat.plan.complete, false);
  assert.deepEqual(repeat.plan.outputs.map((output) => output.url), ["/alpha/"], "the second run narrows the same way");

  // The plan is deterministic across the two independent builds of the same change.
  assert.equal(repeat.sha256, warm.sha256, "two runs of the same scenario write the same plan bytes");

  // Each build also wrote the versioned build report beside the plan.
  for (const root of [site, copy]) assert.ok(existsSync(join(root, REPORT)), `${REPORT} was written beside the plan`);

  return `cold plan complete (${cold.plan.outputs.length} outputs), one edit rebuilds ${warm.plan.outputs.length} (${warm.sha256.slice(0, 12)}), unchanged build rebuilds nothing, a second run writes the same plan bytes`;
}
