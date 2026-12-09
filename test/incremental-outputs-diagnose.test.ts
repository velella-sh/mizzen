/**
 * `mizzen build --diagnose` writes `.mizzen/invalidation-plan.json`, the versioned plan of what the build rebuilt. A
 * warm build that reused everything but one page writes a narrow plan naming just that page's output and the shortest
 * chain to the changed input; a cold build writes a complete plan that names every output and the reason the whole site
 * ran. Both are the shape the published schema accepts and the reader in `invalidation.ts` parses, and two equivalent
 * builds write byte-identical plans.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { INVALIDATION_PLAN_VERSION } from "../src/contracts/version.ts";
import { parseInvalidationPlan } from "../src/pipeline/invalidation.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));
const PLAN = ".mizzen/invalidation-plan.json";

/** A temporary three-page site with one included snippet, written under `root`. */
function site(): string {
  const root = mkdtempSync(join(tmpdir(), "diagnose-plan-site-"));
  const files: Record<string, string> = {
    "mizzen.yml": "title: Plan\n",
    "_data/navigation.yml": "main:\n  - title: Home\n    url: /\n  - title: Alpha\n    url: /alpha/\n  - title: Beta\n    url: /beta/\n",
    "_snippets/shared.md": "Shared snippet.\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "alpha.md": "---\ntitle: Alpha\n---\n# Alpha\n\n::include[_snippets/shared.md]\n",
    "beta.md": "---\ntitle: Beta\n---\n# Beta\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A theme whose layout shows the page body plus the site title and every page title. */
function theme(): string {
  const root = mkdtempSync(join(tmpdir(), "diagnose-plan-theme-"));
  symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "layouts"), { recursive: true });
  writeFileSync(join(root, "src/index.ts"), 'export const theme = { name: "diagnose-plan", folders: ["layouts"] };\n');
  writeFileSync(
    join(root, "layouts/doc.ts"),
    `import { h } from "preact";
import type { Layout } from "@velella/mizzen/contracts";
const doc: Layout = (props) =>
  h("html", null, h("body", null,
    h("h1", { id: "site" }, props.site.config.title),
    h("ul", { id: "titles" }, props.site.pages.map((page) => h("li", { key: page.url }, page.title))),
    h("main", { dangerouslySetInnerHTML: { __html: props.page.html } })));
export default doc;
`,
  );
  return root;
}

/** Runs the installed CLI and returns its output. */
function build(root: string, themeRoot: string, out: string) {
  return spawnSync(process.execPath, [BIN, "build", root, "--out", out, "--theme", themeRoot, "--diagnose"], {
    encoding: "utf8",
  });
}

/** Reads and parses the plan the build wrote, failing the test when it is missing or malformed. */
function planOf(root: string) {
  const text = readFileSync(join(root, PLAN), "utf8");
  assert.equal(text.endsWith("\n"), true, "the plan file ends with one line feed");
  const parsed = parseInvalidationPlan(JSON.parse(text));
  assert.deepEqual(parsed.problems, [], `the written plan parses: ${JSON.stringify(parsed.problems)}`);
  assert.ok(parsed.plan !== undefined);
  return { plan: parsed.plan, text };
}

test("a cold build writes a complete plan, and a one-page edit writes a narrow plan naming just that output", () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "diagnose-plan-out-"));
  try {
    const cold = build(root, themeRoot, join(parent, "dist"));
    assert.equal(cold.status, 0, cold.stderr || cold.stdout);
    const first = planOf(root);
    assert.equal(first.plan!.complete, true, "a cold build names every output");
    assert.ok(first.plan!.reasons.length >= 1, "a complete plan says why");
    assert.ok(first.plan!.outputs.length >= 3, "every page output is listed");

    // One body edit re-renders one page; the plan names only its output and the chain to the edited file.
    writeFileSync(join(root, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nEdited.\n\n::include[_snippets/shared.md]\n");
    const warm = build(root, themeRoot, join(parent, "dist"));
    assert.equal(warm.status, 0, warm.stderr || warm.stdout);
    const second = planOf(root);
    assert.equal(second.plan!.complete, false, "a narrow plan is not complete");
    assert.deepEqual(second.plan!.reasons, [], "a narrow plan needs no full-build reason");
    assert.deepEqual(second.plan!.outputs.map((output) => output.url), ["/alpha/"], "only the edited page's output rebuilds");
    const cause = second.plan!.outputs[0]!.direct[0]!;
    assert.equal(cause.chain.at(-1)!.path, "alpha.md", "the chain ends at the edited file");
    // The additive blocks (#2220) are written by the real CLI, so `--diagnose` makes selective writes and precise
    // dependencies observable through the file: the warm build wrote one page and linked the rest, and re-analyzed the
    // edited page while replaying the unchanged ones.
    const json = JSON.parse(second.text) as { writes?: { written: number; reused: number; deleted: number }; dependencies?: { parsed: number; persisted: number; edges: number } };
    assert.ok(json.writes !== undefined, "the warm plan records what it wrote and reused");
    assert.ok(json.writes!.written >= 1 && json.writes!.reused >= 1, "the warm build wrote one file and linked the rest");
    if (json.dependencies !== undefined) {
      assert.ok(json.dependencies.parsed >= 1 && json.dependencies.edges > 0, "the dependency graph resolved with counts");
    }

    // The same edit, built again from an untouched copy, writes the same narrow plan byte for byte.
    const copy = site();
    try {
      const coldCopy = build(copy, themeRoot, join(parent, "copy-dist"));
      assert.equal(coldCopy.status, 0, coldCopy.stderr || coldCopy.stdout);
      writeFileSync(join(copy, "alpha.md"), "---\ntitle: Alpha\n---\n# Alpha\n\nEdited.\n\n::include[_snippets/shared.md]\n");
      const warmCopy = build(copy, themeRoot, join(parent, "copy-dist"));
      assert.equal(warmCopy.status, 0, warmCopy.stderr || warmCopy.stdout);
      assert.equal(planOf(copy).text, second.text, "two equivalent builds write the same plan bytes");
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the written plan carries the contract version and never leaks an absolute path", () => {
  const root = site();
  const themeRoot = theme();
  const parent = mkdtempSync(join(tmpdir(), "diagnose-plan-out-"));
  try {
    assert.equal(build(root, themeRoot, join(parent, "dist")).status, 0);
    const { plan, text } = planOf(root);
    assert.equal(JSON.parse(text).version, INVALIDATION_PLAN_VERSION);
    assert.equal(text.includes(root), false, "the site path does not leak into the plan");
    assert.equal(text.includes(themeRoot), false, "the theme path does not leak into the plan");
    for (const output of plan!.outputs) {
      for (const cause of [...output.direct, ...output.transitive]) {
        for (const step of cause.chain) assert.equal(step.path.startsWith("/"), step.kind === "output", "a source path is relative");
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});
