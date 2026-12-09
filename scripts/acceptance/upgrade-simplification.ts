/**
 * The `acc-0213-upgrade-simplification` acceptance case (#2251): the public entry point `mizzen doctor`, run twice from
 * the installed tarball against a site whose `package.json` pins an older Mizzen. The case proves an upgrade is
 * observable through `mizzen doctor` and the report in its JSON, that the result is deterministic, and that a site
 * which pins the running engine needs nothing. The scenario returns one line a verified-change test matches, and the
 * test records the test identifier, commit, and tarball SHA-256.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseContext } from "./cases.ts";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "upgrade-acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), "export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n");
  return theme;
}

/** Writes a one-page site whose `package.json` pins `range`, and returns the site root. */
function writeSite(dir: string, range: string): string {
  const site = join(dir, "site");
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, "mizzen.yml"), "title: Upgrade\nurl: https://example.test\n");
  writeFileSync(join(site, "index.md"), "# Home\n");
  writeFileSync(join(site, "package.json"), `{\n  "name": "upgrade-site",\n  "devDependencies": {\n    "@velella/mizzen": ${JSON.stringify(range)}\n  }\n}\n`);
  return site;
}

/** The release before `next`: enough to name a real version without reading a network or a registry. */
function previousVersion(next: string): string {
  const [major = 0, minor = 0, patch = 0] = next.split(".").map(Number);
  if (patch > 0) return `${major}.${minor}.${patch - 1}`;
  if (minor > 0) return `${major}.${minor - 1}.0`;
  return `${major - 1}.0.0`;
}

/** The installed package version, read from the CLI the case runs rather than from this checkout. */
function installedVersion(ctx: CaseContext): string {
  const result = ctx.mizzen(["agent", "schema", "cli"], ctx.dir);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const document = JSON.parse(result.stdout) as { package: string };
  assert.match(document.package, /^\d+\.\d+\.\d+$/, "the installed package names its version");
  return document.package;
}

/** One doctor JSON run: its exit status and the upgrade window it printed. */
function doctor(ctx: CaseContext, site: string, theme: string): { status: number; text: string; upgrade: Record<string, unknown> } {
  const result = ctx.mizzen(["doctor", site, "--theme", theme, "--format", "json"], site);
  const document = JSON.parse(result.stdout) as { upgrade?: Record<string, unknown>; diagnostics?: { id: string; pos?: { file?: string } }[] };
  assert.ok(document.upgrade, "the JSON report carries the upgrade window for a site that pins a version");
  return { status: result.status, text: result.stdout, upgrade: document.upgrade };
}

export function acceptUpgradeSimplification({ dir, mizzen }: CaseContext): string {
  const installed = installedVersion({ dir, mizzen });
  const older = previousVersion(installed);
  const theme = writeTheme(dir);

  // A site one release behind: doctor passes, names one warning at the dependency line, and writes the same bytes twice.
  const behind = writeSite(join(dir, "behind"), `^${older}`);
  const firstBehind = doctor({ dir, mizzen }, behind, theme);
  const secondBehind = doctor({ dir, mizzen }, behind, theme);
  assert.equal(firstBehind.status, 0, firstBehind.text);
  assert.equal(secondBehind.text, firstBehind.text, "two behind runs print the same bytes");
  assert.equal(firstBehind.upgrade["status"], "upgrade");
  const from = firstBehind.upgrade["from"] as { version: string; source: string; pos?: { file?: string } };
  assert.equal(from.version, older);
  assert.equal(from.source, "package.json");
  assert.equal(from.pos?.file, "package.json");
  assert.equal((firstBehind.upgrade["to"] as { version: string }).version, installed);
  const diagnostics = firstBehind.upgrade["diagnostics"] as { code: string; severity: string; pos?: { file?: string } }[];
  assert.deepEqual(diagnostics.map((finding) => finding.code), ["upgrade.package-behind"]);
  assert.equal(diagnostics[0]?.severity, "warning");
  assert.equal(diagnostics[0]?.pos?.file, "package.json");

  const steps = firstBehind.upgrade["steps"] as { scope: string; status: string }[];
  assert.deepEqual(steps.filter((step) => step.status === "required").map((step) => step.scope), ["package"]);
  assert.deepEqual(steps.map((step) => step.scope), ["package", "config", "content", "theme", "outputs", "contracts"]);

  // The text entry point says the same thing: the finding is at the line a reader edits.
  const text = mizzen(["doctor", behind, "--theme", theme], behind);
  assert.equal(text.status, 0, text.stderr || text.stdout);
  assert.match(text.stdout, /package\.json:\d+:\d+\s+upgrade\.package-behind/);

  // The site that pins the running engine needs nothing, twice.
  const current = writeSite(join(dir, "current"), installed);
  const firstCurrent = doctor({ dir, mizzen }, current, theme);
  const secondCurrent = doctor({ dir, mizzen }, current, theme);
  assert.equal(firstCurrent.status, 0, firstCurrent.text);
  assert.equal(secondCurrent.text, firstCurrent.text, "two current runs print the same bytes");
  assert.equal(firstCurrent.upgrade["status"], "current");
  assert.deepEqual(firstCurrent.upgrade["diagnostics"], []);
  assert.equal((firstCurrent.upgrade["steps"] as { status: string }[]).every((step) => step.status === "none"), true);

  // A version this release cannot read is an error at its own line, not a silent pass.
  const unknown = writeSite(join(dir, "unknown"), "workspace:*");
  const failed = doctor({ dir, mizzen }, unknown, theme);
  assert.equal(failed.status, 1, failed.text);
  assert.equal(failed.upgrade["status"], "unknown");

  return `low-touch upgrades: a site pinned at ${older} is told once at package.json and reports the same window twice, a site pinned at ${installed} needs nothing, and an unreadable pin fails at its line`;
}
