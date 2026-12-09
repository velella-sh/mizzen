/**
 * `mizzen reproduce` as the public recovery entry point: a normal reproduction recovers abandoned state before it
 * preflights, `--recover` cleans a project that has no build report yet, and `--rollback` puts the quarantined bytes
 * back without overwriting a path that has since become healthy. Every rejection is a usage error with a stable
 * message, never a silent no-op.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import { build } from "../src/pipeline/build.ts";
import { BUILD_REPORT_PATH, buildReportOf, buildReportText } from "../src/reproduce/manifest.ts";
import { RECOVERY_RECEIPT_PATH, RECOVERY_REPORT_PATH } from "../src/recovery/run.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const OLD = new Date(Date.now() - 10 * 60_000);

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "recovery-cli-"));
}

function capture(): {
  logs: string[];
  errors: string[];
  output: string[];
  io: { log: (m: string) => void; error: (m: string) => void; write: (m: string) => void };
} {
  const logs: string[] = [];
  const errors: string[] = [];
  const output: string[] = [];
  return {
    logs,
    errors,
    output,
    io: { log: (message) => logs.push(message), error: (message) => errors.push(message), write: (text) => output.push(text) },
  };
}

function site(root: string): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "mizzen.yml"), "title: Recovery\nurl: https://example.com\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n");
  writeFileSync(join(root, "index.md"), "# Home\n");
}

function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  return child.pid ?? 999_999;
}

test("mizzen reproduce recovers before it preflights and reports what it moved", async () => {
  const root = scratch();
  try {
    site(root);
    const out = join(root, "_site");
    const built = await build({ root, out, themeRoot: THEME, defaultLayout: "doc", cache: true });
    assert.deepEqual(built.diagnostics.filter((finding) => finding.severity === "error"), []);
    const report = await buildReportOf({ root, out, themeRoot: THEME });
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    const reportFile = join(root, ".mizzen", "recorded.json");
    writeFileSync(reportFile, buildReportText(report));

    // An abandoned cache lock, an old staging folder, and a migration journal that wrote one page.
    mkdirSync(join(root, ".mizzen", "cache", ".lock"), { recursive: true });
    writeFileSync(join(root, ".mizzen", "cache", ".lock", "owner"), `${deadPid()}\ntoken\n`);
    utimesSync(join(root, ".mizzen", "cache", ".lock"), OLD, OLD);
    mkdirSync(join(root, "._site-build-old"));
    utimesSync(join(root, "._site-build-old"), OLD, OLD);
    mkdirSync(join(root, ".mizzen", "cache", "a".repeat(64)), { recursive: true });
    writeFileSync(join(root, ".mizzen", "cache", "a".repeat(64), "manifest.json"), "{not json");
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "partial.md"), "# Partial\n");
    writeFileSync(
      join(root, ".mizzen", "import-journal.json"),
      `${JSON.stringify({ version: 1, pid: deadPid(), files: ["docs/partial.md"] }, null, 2)}\n`,
    );

    const run = capture();
    assert.equal(await main(["reproduce", reportFile, root, "--out", out, "--theme", THEME], run.io), 0, run.errors.join("\n"));
    assert.match(run.output.join(""), /recovery: 4 actions, 4 recovered, 0 preserved, 0 failed/);
    assert.match(run.output.join(""), /identical: every category matches/);
    const written = JSON.parse(readFileSync(join(root, RECOVERY_REPORT_PATH), "utf8")) as { outcome: string; receipt: string };
    assert.equal(written.outcome, "recovered");
    assert.equal(written.receipt, RECOVERY_RECEIPT_PATH);
    assert.equal(existsSync(join(root, "docs", "partial.md")), false, "the interrupted migration page moved aside");
    assert.equal(existsSync(join(root, ".mizzen", "import-journal.json")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen reproduce --recover cleans a project with no report and prints JSON on request", async () => {
  const root = scratch();
  try {
    site(root);
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "partial.md"), "# Partial\n");
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    writeFileSync(
      join(root, ".mizzen", "import-journal.json"),
      `${JSON.stringify({ version: 1, pid: deadPid(), files: ["docs/partial.md"] })}\n`,
    );
    const text = capture();
    assert.equal(await main(["reproduce", "--recover", root], text.io), 0, text.errors.join("\n"));
    assert.match(text.output.join(""), /recovery: 1 action, 1 recovered, 0 preserved, 0 failed/);

    writeFileSync(
      join(root, ".mizzen", "import-journal.json"),
      `${JSON.stringify({ version: 1, pid: deadPid(), files: ["docs/partial.md"] })}\n`,
    );
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "partial.md"), "# Partial\n");
    const json = capture();
    assert.equal(await main(["reproduce", root, "--recover", "--format", "json"], json.io), 0, json.errors.join("\n"));
    const report = JSON.parse(json.output.join("")) as { version: number; outcome: string; actions: { hazard: string }[] };
    assert.equal(report.version, 1);
    assert.equal(report.outcome, "recovered");
    assert.equal(report.actions[0]!.hazard, "migration-journal");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mizzen reproduce --rollback restores the quarantine and preserves a healthy path", async () => {
  const root = scratch();
  try {
    site(root);
    mkdirSync(join(root, "._site-build-one-replaced"));
    utimesSync(join(root, "._site-build-one-replaced"), OLD, OLD);
    const recover = capture();
    assert.equal(await main(["reproduce", "--recover", root, "--out", join(root, "_site")], recover.io), 0, recover.errors.join("\n"));

    // A later build made the original output healthy; rollback must keep it.
    mkdirSync(join(root, "_site"), { recursive: true });
    writeFileSync(join(root, "_site", "index.html"), "<h1>new</h1>\n");

    const rollback = capture();
    assert.equal(
      await main(["reproduce", "--rollback", join(root, RECOVERY_RECEIPT_PATH), root], rollback.io),
      0,
      rollback.errors.join("\n"),
    );
    assert.match(rollback.output.join(""), /recovery rollback: preserved \._site-build-one-replaced/);
    assert.equal(readFileSync(join(root, "_site", "index.html"), "utf8"), "<h1>new</h1>\n");

    const json = capture();
    assert.equal(
      await main(["reproduce", "--rollback", join(root, RECOVERY_RECEIPT_PATH), root, "--format", "json"], json.io),
      0,
      json.errors.join("\n"),
    );
    const result = JSON.parse(json.output.join("")) as { id: string; preserved: string[] };
    assert.match(result.id, /^[0-9a-f]{64}$/);
    assert.deepEqual(result.preserved, ["._site-build-one-replaced"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unreadable or malformed receipt exits 2 with the reason", async () => {
  const root = scratch();
  try {
    const missing = capture();
    assert.equal(await main(["reproduce", "--rollback", join(root, "absent.json"), root], missing.io), 2);
    assert.match(missing.errors.join("\n"), /cannot be read/);

    writeFileSync(join(root, "bad.json"), "{not json");
    const bad = capture();
    assert.equal(await main(["reproduce", "--rollback", join(root, "bad.json"), root], bad.io), 2);
    assert.match(bad.errors.join("\n"), /not valid JSON/);

    writeFileSync(join(root, "shape.json"), '{"version":2}\n');
    const shape = capture();
    assert.equal(await main(["reproduce", "--rollback", join(root, "shape.json"), root], shape.io), 2);
    assert.match(shape.errors.join("\n"), /not a recovery receipt/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("recovery flags reject combinations and extra positionals", async () => {
  const cases: readonly [readonly string[], RegExp][] = [
    [["reproduce", "--rollback", "r.json", "--recover"], /--rollback cannot be combined/],
    [["reproduce", "--rollback", "r.json", "--cache-proof"], /--rollback cannot be combined/],
    [["reproduce", "--recover", "--cache-proof"], /--recover cannot be combined/],
    [["reproduce", "--recover", "a", "b"], /unexpected argument: b/],
    [["reproduce", "--rollback", "r.json", "a", "b"], /unexpected argument: b/],
  ];
  for (const [args, message] of cases) {
    const run = capture();
    assert.equal(await main([...args], run.io), 2, args.join(" "));
    assert.match(run.errors.join("\n"), message, args.join(" "));
  }
});

test("a reproduction whose recovery fails still names the failure", async () => {
  const root = scratch();
  try {
    site(root);
    const out = join(root, "_site");
    const built = await build({ root, out, themeRoot: THEME, defaultLayout: "doc", cache: false });
    assert.deepEqual(built.diagnostics.filter((finding) => finding.severity === "error"), []);
    const report = await buildReportOf({ root, out, themeRoot: THEME });
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    const reportFile = join(root, ".mizzen", "recorded.json");
    writeFileSync(reportFile, buildReportText(report));

    // Two replaced outputs cannot be told apart, so recovery refuses to pick one.
    mkdirSync(join(root, "._site-build-one-replaced"));
    mkdirSync(join(root, "._site-build-two-replaced"));
    utimesSync(join(root, "._site-build-one-replaced"), OLD, OLD);
    utimesSync(join(root, "._site-build-two-replaced"), OLD, OLD);
    rmSync(out, { recursive: true, force: true });

    const run = capture();
    const code = await main(["reproduce", reportFile, root, "--out", out, "--theme", THEME], run.io);
    assert.equal(code, 1);
    assert.match(run.output.join(""), /recovery: .* 1 failed/);
    assert.match(run.output.join(""), /recovery\.build-ambiguous/);
    assert.equal(existsSync(join(root, "._site-build-one-replaced")), true);
    assert.equal(existsSync(join(root, "._site-build-two-replaced")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
