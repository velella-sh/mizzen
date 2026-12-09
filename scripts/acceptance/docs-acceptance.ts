/**
 * `acc-0212-docs-acceptance`: a first-time user's guide, run from the installed CLI, with its commands proved by
 * repository tests and surfaced through `mizzen check site`.
 *
 * The scenario writes a guide whose two `test` fences are the first-time user's recommended commands, an acceptance
 * manifest that proves each one with a passing test, and a report. It then runs `mizzen check site` twice: both runs must
 * report no error and the same bytes. A second copy of the site proves the two edges the epic promises — a report that
 * marks a block failed is an error at that block's own line, and a manifest with no report is `info` so the site still
 * builds — and each run must be byte-identical to its repeat. Its distinct test files are placeholders that the installed
 * package never runs here: the case proves the wiring from manifest to finding, not this repository's own guides.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CaseContext } from "./cases.ts";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return theme;
}

/** The guide's body; example-1 is the install fence at line 7, example-2 the build fence at line 13. */
const GUIDE = `---
title: Quickstart
---

# Quickstart

\`\`\`sh test
npm install --save-dev @velella/mizzen
\`\`\`

## Build

\`\`\`sh test
npx mizzen build . --out dist
\`\`\`
`;

/** The acceptance manifest proving both fences with one test. */
const MANIFEST = {
  version: 1,
  checks: [
    { page: "quickstart.md", id: "example-1", test: "test/quickstart/install.test.ts" },
    { page: "quickstart.md", id: "example-2", test: "test/quickstart/build.test.ts" },
  ],
};

/** Writes a site at `root` holding the guide and the manifest; returns its folder. */
function writeSite(root: string): string {
  const files: Record<string, string> = {
    // The guide's fences are proved by repository tests, not run by the build, so the examples report is off and the
    // acceptance findings are the site's only evidence.
    "mizzen.yml":
      'title: Quickstart\nurl: https://example.com\ndefaults:\n  - path: ""\n    values:\n      layout: doc\noutputs:\n  examples-report: false\n',
    "quickstart.md": GUIDE,
    "docs-acceptance.json": `${JSON.stringify(MANIFEST, null, 2)}\n`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** The passing report and a failing variant, written where `check site` reads it. */
function writeReport(root: string, failing: boolean): void {
  const checks = MANIFEST.checks.map((check) => ({
    ...check,
    state: failing && check.id === "example-2" ? "failed" : "passed",
    ...(failing && check.id === "example-2" ? { detail: "exit code 1: no mizzen command" } : {}),
  }));
  const report = { version: 1, checks };
  mkdirSync(join(root, ".mizzen"), { recursive: true });
  writeFileSync(join(root, ".mizzen", "docs-acceptance.json"), `${JSON.stringify(report, null, 2)}\n`);
}

export function acceptDocsAcceptance({ dir, mizzen }: CaseContext): string {
  const theme = writeTheme(dir);
  const site = writeSite(join(dir, "site"));
  const check = (root: string): { status: number; text: string } => {
    const result = mizzen(["check", root, "--theme", theme], dir);
    return { status: result.status, text: `${result.stdout}${result.stderr}` };
  };

  // A passing report: the guide's two commands are proved, so `check site` is clean, and a second run is byte-identical.
  writeReport(site, false);
  const clean = check(site);
  assert.equal(clean.status, 0, clean.text);
  assert.doesNotMatch(clean.text, /docs-acceptance/);
  const cleanAgain = check(site);
  assert.equal(cleanAgain.text, clean.text, "two runs of the clean site report the same bytes");

  // A failing report: example-2's build command failed, so it is an error at that fence's own line (13 of the guide).
  writeReport(site, true);
  const broken = check(site);
  assert.equal(broken.status, 1, "a failed check fails the site");
  assert.match(broken.text, /docs-acceptance\.failed/);
  assert.match(broken.text, /quickstart\.md:13:1/);
  const brokenAgain = check(site);
  assert.equal(brokenAgain.text, broken.text, "two runs of the broken site report the same finding");

  // No report: the manifest is declared but nothing ran, so the block is unverified (`info`) and the site still builds.
  const bare = writeSite(join(dir, "bare"));
  const unverified = check(bare);
  assert.equal(unverified.status, 0, "a manifest with no report still builds");
  assert.match(unverified.text, /docs-acceptance\.no-report/);

  return `clean check passes, a failed build block is an error at quickstart.md:13, and a manifest with no report is info`;
}
