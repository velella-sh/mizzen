/**
 * The production validation acceptance case (`acc-0212-production-proof`): from the installed binary, run the epic's
 * public entry point, `mizzen verify --validation <report>`, over a small set of pinned sites and workflows it writes
 * itself. The case writes a theme and three sites, records the report with `--out` (a first run against placeholder
 * cases), then runs the recorded report twice with identical output and proves a tampered report is refused with a
 * stable code. It reads no network and no checkout: the sites are small but real in shape — plain pages, a broken link
 * that is a recorded warning, a collection with a list page, and a context-pack topic.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CaseContext } from "./cases.ts";

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** Runs the CLI and returns its result, failing the case on a non-zero exit. */
function ok(ctx: CaseContext, args: readonly string[]): string {
  const result = ctx.mizzen(args, ctx.dir);
  assert.equal(result.status, 0, `${args.join(" ")} exited ${result.status}: ${result.stderr || result.stdout}`);
  return result.stdout;
}

/** The theme and three sites every run pins: a docs site with a recorded warning and a pack, a collection, a handbook. */
const FILES: Readonly<Record<string, string>> = {
  "theme/src/index.ts": 'export const theme = { name: "acceptance", folders: ["layouts"] };\n',
  "theme/layouts/doc.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
  "theme/layouts/list.ts":
    'export default (p: any) => `<html><body><ul>${p.list.records.map((r: any) => `<li>${r.title}</li>`).join("")}</ul></body></html>`;\n',
  "theme/layouts/record.ts": 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',

  "sites/docs/mizzen.yml": "title: Docs\nurl: https://example.org\ntheme:\n  name: ../../theme\ndefaults:\n  - path: ''\n    values:\n      layout: doc\n",
  "sites/docs/_data/context-packs.yml": "- topic: install\n  budget: 2000\n",
  "sites/docs/_data/reviewers.yml": 'pages:\n  "/":\n    date: 2026-01-12\n    author: Ada Lovelace\n  "/install/":\n    date: 2026-01-12\n    author: Ada Lovelace\n',
  "sites/docs/index.md": "---\ntitle: Home\n---\n# Home\n\nRead [install](./install/) or the [missing](./nope/) page.\n",
  "sites/docs/install/index.md": "---\ntitle: Install\n---\n# Install\n\n```bash\nnpm install example\n```\n",

  "sites/catalog/mizzen.yml":
    "title: Catalog\nurl: https://example.org\ntheme:\n  name: ../../theme\ncollections:\n  parts:\n    source: _data/parts.yml\n    template: _templates/part.md\n    permalink: /parts/{id}/\ndefaults:\n  - path: ''\n    values:\n      layout: doc\n",
  "sites/catalog/_data/parts.yml": "- id: a\n  name: Alpha\n- id: b\n  name: Beta\n",
  "sites/catalog/_data/reviewers.yml": 'pages:\n  "/":\n    date: 2026-01-12\n    author: Ada Lovelace\n  "/parts/":\n    date: 2026-01-12\n    author: Ada Lovelace\n  "/parts/a/":\n    date: 2026-01-12\n    author: Grace Hopper\n  "/parts/b/":\n    date: 2026-01-12\n    author: Grace Hopper\n',
  "sites/catalog/_templates/part.md": "---\ntitle: \"{name}\"\nlayout: record\n---\n# :field[name]\n",
  "sites/catalog/index.md": "---\ntitle: Home\n---\n# Home\n\nSee [parts](./parts/).\n",
  "sites/catalog/parts/index.md": "---\ntitle: Parts\nlist:\n  collection: parts\n---\n# Parts\n",

  "sites/handbook/mizzen.yml": "title: Handbook\nurl: https://example.org\ntheme:\n  name: ../../theme\ndefaults:\n  - path: ''\n    values:\n      layout: doc\n",
  "sites/handbook/_data/reviewers.yml": 'pages:\n  "/":\n    date: 2026-01-12\n    author: Ada Lovelace\n  "/runbook/":\n    date: 2026-01-12\n    author: Grace Hopper\n',
  "sites/handbook/index.md": "---\ntitle: Home\n---\n# Home\n\nOpen the [runbook](./runbook/).\n",
  "sites/handbook/runbook/index.md": "---\ntitle: Runbook\n---\n# Runbook\n\nSteps.\n",
};

/** A placeholder case: an all-zero hash the recording run replaces with what the runner observed. */
function placeholder(id: string, workflow: string, site: string): Record<string, unknown> {
  return {
    id,
    workflow,
    site,
    diagnostics: [],
    ...(workflow === "pack"
      ? { pack: { topic: "install", format: "markdown", digest: "0".repeat(64) } }
      : { build: "0".repeat(64), files: 0 }),
  };
}

export function acceptProductionProof(ctx: CaseContext): string {
  const root = join(ctx.dir, "production-proof");
  tree(root, FILES);

  // Record the report: placeholder cases at every workflow report `regressed`, and `--out` writes what the runner saw.
  const ids = ["catalog/build", "catalog/diff", "docs/build", "docs/pack", "docs/verify", "handbook/diff"];
  const cases = ids.map((id) => {
    const [site, workflow] = id.split("/") as [string, string];
    return placeholder(id, workflow, `sites/${site}`);
  });
  const placeholderReport = join(root, "placeholder.json");
  writeFileSync(placeholderReport, `${JSON.stringify({ version: 1, format: "mizzen-production-validation", cases }, null, 2)}\n`);
  const report = join(root, "report.json");
  const recorded = ctx.mizzen(["verify", "--validation", placeholderReport, "--out", report], ctx.dir);
  assert.equal(recorded.status, 1, "recording placeholder cases reports them as changed");

  const recordedText = readFileSync(report, "utf8");
  const parsed = JSON.parse(recordedText) as { cases: { id: string; workflow: string; build?: string; diagnostics: unknown[] }[] };
  assert.deepEqual(parsed.cases.map((entry) => entry.id).sort(), ids.slice().sort(), "every case was evaluated");
  assert.ok(parsed.cases.some((entry) => entry.diagnostics.length > 0), "the docs site records its broken link as a warning");

  // The recorded report passes, twice, with the same bytes.
  const first = ok(ctx, ["verify", "--validation", report]);
  const second = ok(ctx, ["verify", "--validation", report]);
  assert.equal(second, first, "two runs of --validation write the same report bytes");
  assert.match(first, /6 cases: 6 unchanged\./);

  // A report that claims a different build hash is a regression at that case, with a stable code.
  const tampered = join(root, "tampered.json");
  const worse = JSON.parse(recordedText) as { cases: { build?: string }[] };
  const target = worse.cases.find((entry) => entry.build !== undefined);
  assert.ok(target !== undefined, "the report records a build hash");
  target.build = "0".repeat(64);
  writeFileSync(tampered, `${JSON.stringify(worse, null, 2)}\n`);
  const regressed = ctx.mizzen(["verify", "--validation", tampered], ctx.dir);
  assert.equal(regressed.status, 1, "a regression exits 1");
  assert.match(regressed.stdout, /production-validation\.regressed/);

  // An unknown field is refused with its code and exit 2.
  const invalid = join(root, "invalid.json");
  const withExtra = JSON.parse(recordedText) as { cases: Record<string, unknown>[] };
  withExtra.cases[0]!.surprise = true;
  writeFileSync(invalid, `${JSON.stringify(withExtra, null, 2)}\n`);
  const refused = ctx.mizzen(["verify", "--validation", invalid], ctx.dir);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /production-validation\.unknown-key/);

  return `six cases reproduced twice from the installed binary, a tampered report exits 1, an unknown field exits 2`;
}
