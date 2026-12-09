/**
 * The theme-root rule, moved out of `index.ts` into `theme-root.ts`: `--theme`, then `theme.name` as a path, then a
 * package name resolved from the site or the cwd, then the `lateen` checkout beside a developer's source tree — and
 * never one inside `node_modules`, which a packed CLI must not inherit.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveThemeRoot, siblingThemeRoot } from "../src/cli/theme-root.ts";

/** A site folder with a `mizzen.yml` and an optional `node_modules/<name>` for a package theme. */
function site(config: string, packages: readonly string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), "theme-root-"));
  writeFileSync(join(root, "mizzen.yml"), `title: Demo\n${config}`);
  for (const name of packages) {
    mkdirSync(join(root, "node_modules", name), { recursive: true });
    writeFileSync(join(root, "node_modules", name, "package.json"), JSON.stringify({ name }));
  }
  return root;
}

test("an explicit flag and a path config name their own folder", async () => {
  const root = site("theme:\n  name: ./theme\n");
  try {
    mkdirSync(join(root, "theme"));
    assert.equal(await resolveThemeRoot(root, undefined), join(root, "theme"));
    assert.equal(await resolveThemeRoot(root, "custom"), resolve("custom"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a bare name resolves a package from the site and a missing one gives undefined", async () => {
  const root = site("theme:\n  name: some-theme\n", ["some-theme"]);
  try {
    // The resolved path is the package's real folder; macOS resolves the temp link, so compare the tail.
    const resolved = await resolveThemeRoot(root, undefined);
    assert.ok(resolved?.endsWith(join("node_modules", "some-theme")), `expected the site's some-theme, got ${resolved}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const missing = site("theme:\n  name: no-such-theme-ever\n");
  try {
    assert.equal(await resolveThemeRoot(missing, undefined), undefined);
  } finally {
    rmSync(missing, { recursive: true, force: true });
  }
});

test("a site with no theme name falls through to the sibling checkout rule", async () => {
  const root = site("lang: en\n");
  try {
    // Whatever the developer has beside this package, the rule never throws and never names node_modules.
    const fallback = await resolveThemeRoot(root, undefined);
    if (fallback !== undefined) assert.equal(fallback.split("/").includes("node_modules"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("siblingThemeRoot refuses a checkout that resolves inside node_modules", () => {
  const source = fileURLToPath(new URL("../src/cli/theme-root.ts", import.meta.url));
  assert.equal(siblingThemeRoot(`file://${source}`), resolve(dirname(source), "../../../lateen"));
  assert.equal(siblingThemeRoot("file:///app/node_modules/@velella/mizzen/dist/cli/index.js"), undefined);
});
