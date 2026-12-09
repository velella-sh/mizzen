/**
 * The Low-Touch Upgrades report through `mizzen doctor` (`0213-upgrade-simplification`, #2250): a site that pins an
 * older engine is told once, at the dependency's own line, and the JSON report carries the whole window; a site that
 * pins the running engine needs nothing and reports nothing; a site that pins an unreadable value fails its own check.
 * A site that pins nothing keeps the plain envelope and no finding, so an existing site sees nothing new.
 *
 * The report is also a public document: every JSON envelope in this file is read back through `parseUpgradeReport`, so a
 * doctor that writes a report its own reader refuses fails here.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { doctorReport } from "../src/cli/doctor.ts";
import { main } from "../src/cli/index.ts";
import type { UpgradeReport } from "../src/contracts/upgrade-report.ts";
import { version } from "../src/index.ts";
import { parseUpgradeReport } from "../src/upgrade/report.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));

/** A temporary folder holding `files`. */
function tree(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "upgrade-report-doctor-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function capture() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, io: { log: (m: string) => logs.push(m), error: (m: string) => errors.push(m) } };
}

/** A site with one page and the dependency range it pins. */
function site(range: string): Record<string, string> {
  return {
    "mizzen.yml": "title: Upgrade\nurl: https://example.test\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n",
    "index.md": "# Home\n",
    "package.json": `{\n  "name": "site",\n  "devDependencies": {\n    "@velella/mizzen": ${JSON.stringify(range)}\n  }\n}\n`,
  };
}

/** The upgrade window a doctor run found. */
function upgradeOf(logs: readonly string[]): UpgradeReport {
  const document = JSON.parse(logs.join("\n")) as { upgrade?: unknown };
  const parsed = parseUpgradeReport(document.upgrade);
  assert.deepEqual(parsed.problems, [], "doctor wrote a report its own reader accepts");
  return parsed.report as UpgradeReport;
}

test("a site that pins the running engine passes with a current report and no finding", async () => {
  const root = tree(site(version));
  try {
    const report = await doctorReport({ root, themeRoot: THEME, defaultLayout: "doc" });
    assert.equal(report.checks.find((check) => check.id === "upgrade")?.state, "passed");
    assert.deepEqual(report.diagnostics, []);
    assert.equal(report.upgrade?.status, "current");

    const json = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], json.io), 0, json.errors.join("\n"));
    const window = upgradeOf(json.logs);
    assert.equal(window.status, "current");
    assert.equal(window.from.version, version);
    assert.deepEqual(window.diagnostics, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a site one release behind passes with one warning at the dependency line", async () => {
  const root = tree(site("^0.2.11"));
  try {
    const report = await doctorReport({ root, themeRoot: THEME, defaultLayout: "doc" });
    assert.equal(report.checks.find((check) => check.id === "upgrade")?.state, "passed", "a warning never fails the check");
    const finding = report.diagnostics.find((found) => found.id === "upgrade.package-behind");
    assert.ok(finding, "the behind finding is reported");
    assert.equal(finding.severity, "warning");
    assert.equal(finding.pos?.file, "package.json");
    assert.equal(finding.pos?.line, 4);

    const text = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME], text.io), 0);
    assert.match(text.logs.join("\n"), /package\.json:\d+:\d+\s+upgrade\.package-behind/);

    const first = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], first.io), 0);
    const window = upgradeOf(first.logs);
    assert.equal(window.status, "upgrade");
    assert.equal(window.from.version, "0.2.11");
    assert.equal(window.to.version, version);
    assert.deepEqual(window.steps.filter((step) => step.status === "required").map((step) => step.scope), ["package"]);

    const second = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], second.io), 0);
    assert.equal(second.logs.join("\n"), first.logs.join("\n"), "two runs print the same bytes");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a declaration this release cannot read fails the upgrade check at its line", async () => {
  const root = tree(site("workspace:*"));
  try {
    const report = await doctorReport({ root, themeRoot: THEME, defaultLayout: "doc" });
    assert.equal(report.checks.find((check) => check.id === "upgrade")?.state, "failed");
    const finding = report.diagnostics.find((found) => found.id === "upgrade.package-unparseable");
    assert.ok(finding, "the unparseable finding is reported");
    assert.equal(finding.severity, "error");
    assert.equal(finding.pos?.file, "package.json");

    const json = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], json.io), 1);
    assert.equal(upgradeOf(json.logs).status, "unknown");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a site that pins nothing keeps the plain envelope, reports no finding, and stays untouched", async () => {
  const root = tree({ "mizzen.yml": "title: Upgrade\nurl: https://example.test\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n", "index.md": "# Home\n" });
  const before = readdirSync(root).sort();
  try {
    const json = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], json.io), 0);
    assert.deepEqual(JSON.parse(json.logs.join("\n")), { version: 1, diagnostics: [] });
    assert.deepEqual(readdirSync(root).sort(), before, "the site is untouched");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
