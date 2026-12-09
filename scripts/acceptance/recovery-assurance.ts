/**
 * The `acc-0213-recovery-assurance` acceptance case (#2243): the public entry points `mizzen reproduce` and the
 * rollback receipt, run twice from the installed tarball. The case builds a site and records its report, plants the
 * state a dead process leaves (an abandoned cache lock, a corrupt cache entry, a build staging folder, and an
 * interrupted migration journal), then runs `mizzen reproduce` and proves it recovered every hazard without losing a
 * healthy file and reproduced the recorded bytes. A second fresh copy must write the same report and receipt, and
 * `mizzen reproduce --rollback` must put the quarantined bytes back. The scenario returns the line a verified-change
 * test matches; the test records the test identifier, commit, and tarball SHA-256.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { RecoveryReport } from "../../src/contracts/recovery.ts";
import type { CaseContext } from "./cases.ts";

const OLD = new Date(Date.now() - 10 * 60_000);
const KEY = "a".repeat(64);

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  for (const path of ["src/index.ts", "layouts/doc.ts"]) {
    mkdirSync(dirname(join(themeDir, path)), { recursive: true });
    writeFileSync(
      join(themeDir, path),
      path === "src/index.ts"
        ? 'export const theme = { name: "acceptance", folders: ["layouts"] };\n'
        : 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n',
    );
  }
  return themeDir;
}

/** Writes a two-page site into `dir/site` and returns its path. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Recovery\nurl: https://example.com\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n",
    "index.md": "# Home\n",
    "alpha.md": "# Alpha\n",
    "docs/keep.md": "# Keep\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** A PID that has exited, so a recorded lock owner is provably gone. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  return child.pid ?? 999_999_999;
}

/** Reads the recovery report this run wrote. */
function reportOf(site: string): { report: RecoveryReport; text: string } {
  const text = readFileSync(join(site, ".mizzen", "recovery.json"), "utf8");
  return { report: JSON.parse(text) as RecoveryReport, text };
}

/** The recorded build report's output hash, so a reproduction can be compared without parsing twice. */
function recordedHash(site: string): string {
  const report = JSON.parse(readFileSync(join(site, ".mizzen", "recorded.json"), "utf8")) as { outputs: { hash: string } };
  return report.outputs.hash;
}

export function acceptRecoveryAssurance({ dir, mizzen }: CaseContext): string {
  const theme = writeMinimalTheme(dir);

  // Each run starts in a fresh copy of the same project: a site, its recorded report, and the state a killed process
  // leaves behind. A second run must write the same report and receipt bytes.
  const run = (name: string): { site: string; report: RecoveryReport; text: string; receipt: string } => {
    const site = writeSite(join(dir, name));
    const out = join(site, "_site");
    const built = mizzen(["build", site, "--out", out, "--theme", theme, "--diagnose"], dir);
    assert.equal(built.status, 0, built.stderr || built.stdout);
    const recorded = join(site, ".mizzen", "recorded.json");
    writeFileSync(recorded, readFileSync(join(site, ".mizzen", "build-report.json")));

    const dead = deadPid();
    mkdirSync(join(site, ".mizzen", "cache", ".lock"), { recursive: true });
    writeFileSync(join(site, ".mizzen", "cache", ".lock", "owner"), `${dead}\ntoken\n`);
    utimesSync(join(site, ".mizzen", "cache", ".lock"), OLD, OLD);
    mkdirSync(join(site, ".mizzen", "cache", KEY), { recursive: true });
    writeFileSync(join(site, ".mizzen", "cache", KEY, "manifest.json"), "{not json");
    mkdirSync(join(site, "._site-build-old"));
    utimesSync(join(site, "._site-build-old"), OLD, OLD);
    mkdirSync(join(site, "docs"), { recursive: true });
    writeFileSync(join(site, "docs", "partial.md"), "# Partial\n");
    writeFileSync(
      join(site, ".mizzen", "import-journal.json"),
      `${JSON.stringify({ version: 1, pid: dead, files: ["docs/partial.md"] }, null, 2)}\n`,
    );

    const reproduced = mizzen(["reproduce", recorded, site, "--out", out, "--theme", theme, "--format", "json"], dir);
    assert.equal(reproduced.status, 0, reproduced.stderr || reproduced.stdout);
    const { report, text } = reportOf(site);
    assert.equal(report.outcome, "recovered", "every planted hazard was handled");
    assert.ok(existsSync(join(site, ".mizzen", "recovery.json")));
    const receipt = readFileSync(join(site, ".mizzen", "recovery-receipt.json"), "utf8");
    assert.ok(receipt.includes(".mizzen/cache/.lock"), "the receipt names the quarantined lock");
    assert.equal(existsSync(join(site, "docs", "partial.md")), false, "the interrupted migration page moved");
    assert.equal(readFileSync(join(site, "docs", "keep.md"), "utf8"), "# Keep\n", "an unlisted healthy file stayed");
    assert.equal(
      (JSON.parse(readFileSync(join(site, ".mizzen", "build-report.json"), "utf8")) as { outputs: { hash: string } }).outputs.hash,
      recordedHash(site),
      "the reproduction wrote the recorded bytes",
    );
    return { site, report, text, receipt };
  };

  const first = run("first");
  const second = run("second");
  assert.equal(first.text, second.text, "two runs write the same recovery report");
  assert.equal(first.receipt, second.receipt, "two runs write the same rollback receipt");
  assert.deepEqual(
    first.report.actions.map((action) => `${action.hazard}:${action.status}`),
    [
      "cache-lock:recovered",
      "cache-entry:recovered",
      "build-staging:recovered",
      "migration-journal:recovered",
    ],
  );

  // The receipt puts the quarantined bytes back. A later build made `_site` healthy, so rollback preserves it.
  const rolled = mizzen(["reproduce", "--rollback", join(first.site, ".mizzen", "recovery-receipt.json"), first.site], dir);
  assert.equal(rolled.status, 0, rolled.stderr || rolled.stdout);
  assert.ok(existsSync(join(first.site, ".mizzen", "cache", ".lock")), "the lock is back");
  assert.ok(existsSync(join(first.site, ".mizzen", "cache", KEY, "manifest.json")), "the corrupt entry is back for inspection");
  assert.ok(existsSync(join(first.site, "docs", "partial.md")), "the interrupted page is back");
  assert.ok(existsSync(join(first.site, ".mizzen", "import-journal.json")), "the journal is back");
  assert.ok(existsSync(join(first.site, "_site", "index.html")), "the healthy output was preserved");

  return `recovered ${first.report.actions.length} hazards (${first.report.actions.map((action) => action.hazard).join(", ")}) without losing healthy state, reproduced ${recordedHash(first.site).slice(0, 12)}, rollback restored the quarantine, and two runs write the same report and receipt`;
}
