/**
 * The Recovery Without State Loss runtime: one pass moves abandoned cache locks, staging folders, corrupt or
 * incompatible entries, half-finished build output, and an interrupted migration journal aside without deleting healthy
 * state. A live owner and a fresh staging folder are preserved; two equivalent runs write the same report; and the
 * rollback receipt puts the quarantined bytes back without overwriting a path that has since become healthy.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { RecoveryReport } from "../src/contracts/recovery.ts";
import { rollbackRecovery, RecoveryReceiptError } from "../src/recovery/rollback.ts";
import { parseRecoveryReport } from "../src/recovery/report.ts";
import { quarantinePath, RECOVERY_RECEIPT_PATH, RECOVERY_REPORT_PATH, runRecovery } from "../src/recovery/run.ts";

const OLD = new Date(Date.now() - 10 * 60_000);
const KEY = "a".repeat(64);
const IMPORT_JOURNAL = ".mizzen/import-journal.json";

/** A temporary folder holding `files`, with parent folders created. */
function tree(files: Readonly<Record<string, string>> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "recovery-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Makes a path look old enough that a live process cannot be assumed to own it. */
function age(path: string): void {
  utimesSync(path, OLD, OLD);
}

/** A PID that has exited and been reaped, so a recorded owner is provably gone. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  assert.equal(child.status, 0);
  return child.pid ?? 999_999;
}

/** Plants a cache lock owned by `pid`, with an old mtime. */
function plantLock(root: string, pid: number): void {
  const lock = join(root, ".mizzen", "cache", ".lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner"), `${pid}\n${"b".repeat(32)}\n`);
  age(lock);
}

/** Plants every hazard a report can name, plus one healthy file recovery must leave alone. */
function plantRecoverable(root: string, pid: number): void {
  mkdirSync(join(root, ".mizzen", "cache", "artifacts"), { recursive: true });
  plantLock(root, pid);
  mkdirSync(join(root, ".mizzen", "cache", ".tmp-entry"));
  age(join(root, ".mizzen", "cache", ".tmp-entry"));
  writeFileSync(join(root, ".mizzen", "cache", "artifacts", ".tmp-blob"), "partial");
  age(join(root, ".mizzen", "cache", "artifacts", ".tmp-blob"));
  mkdirSync(join(root, ".mizzen", "cache", KEY));
  writeFileSync(join(root, ".mizzen", "cache", KEY, "manifest.json"), "{not json");
  mkdirSync(join(root, ".mizzen", "cache", "b".repeat(64)));
  writeFileSync(join(root, ".mizzen", "cache", "b".repeat(64), "manifest.json"), '{"version":999}\n');

  mkdirSync(join(root, ".dist-build-abc"));
  age(join(root, ".dist-build-abc"));
  mkdirSync(join(root, ".dist-build-def-replaced"));
  writeFileSync(join(root, ".dist-build-def-replaced", "index.html"), "<h1>old</h1>\n");
  age(join(root, ".dist-build-def-replaced"));

  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "keep.md"), "# Keep\n");
  writeFileSync(join(root, "docs", "partial.md"), "# Partial\n");
  mkdirSync(join(root, ".mizzen"), { recursive: true });
  writeFileSync(
    join(root, ".mizzen", "import-journal.json"),
    `${JSON.stringify({ version: 1, pid, files: ["docs/partial.md"] }, null, 2)}\n`,
  );
}

/** Reads the report the pass wrote. */
function written(root: string): RecoveryReport {
  const parsed = parseRecoveryReport(JSON.parse(readFileSync(join(root, RECOVERY_REPORT_PATH), "utf8")));
  assert.deepEqual(parsed.problems, []);
  return parsed.report!;
}

test("recovery moves every abandoned hazard aside and leaves healthy state alone", async () => {
  const root = tree();
  try {
    const pid = deadPid();
    plantRecoverable(root, pid);
    const run = await runRecovery({ root, out: join(root, "dist") });

    assert.equal(run.report.outcome, "recovered");
    assert.deepEqual(
      run.report.actions.map((action) => `${action.hazard}:${action.status}`),
      [
        "cache-lock:recovered",
        "cache-staging:recovered",
        "cache-staging:recovered",
        "cache-entry:recovered",
        "cache-entry:recovered",
        "build-staging:recovered",
        "build-replaced:recovered",
        "migration-journal:recovered",
      ],
    );
    assert.equal(run.report.receipt, RECOVERY_RECEIPT_PATH);
    assert.ok(existsSync(join(root, RECOVERY_RECEIPT_PATH)), "the receipt was written");

    // Nothing abandoned is deleted: every moved path still exists under the quarantine its action names.
    for (const action of run.report.actions) {
      if (action.status !== "recovered") continue;
      assert.ok(existsSync(join(root, action.path)) === false, `${action.path} left its old place`);
      assert.ok(existsSync(join(root, action.quarantine!)), `${action.path} is still on disk in quarantine`);
    }
    assert.equal(existsSync(join(root, ".mizzen", "cache", ".lock")), false);
    assert.equal(readdirSync(join(root, ".mizzen", "cache")).includes(KEY), false, "the corrupt entry moved");
    assert.equal(readFileSync(join(root, "dist", "index.html"), "utf8"), "<h1>old</h1>\n", "the replaced output came back");
    assert.equal(readFileSync(join(root, "docs", "keep.md"), "utf8"), "# Keep\n", "an unlisted healthy file stayed");
    assert.equal(existsSync(join(root, "docs", "partial.md")), false, "the journal's partial file moved");
    assert.equal(existsSync(join(root, ".mizzen", "import-journal.json")), false, "the journal moved");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("two equivalent passes write the same report and receipt", async () => {
  const one = tree();
  const two = tree();
  try {
    const pid = deadPid();
    plantRecoverable(one, pid);
    plantRecoverable(two, pid);
    await runRecovery({ root: one, out: join(one, "dist") });
    await runRecovery({ root: two, out: join(two, "dist") });
    assert.equal(readFileSync(join(two, RECOVERY_REPORT_PATH), "utf8"), readFileSync(join(one, RECOVERY_REPORT_PATH), "utf8"));
    assert.equal(readFileSync(join(two, RECOVERY_RECEIPT_PATH), "utf8"), readFileSync(join(one, RECOVERY_RECEIPT_PATH), "utf8"));
  } finally {
    rmSync(one, { recursive: true, force: true });
    rmSync(two, { recursive: true, force: true });
  }
});

test("a live lock and a fresh staging folder are preserved, not moved", async () => {
  const root = tree();
  try {
    plantLock(root, process.pid);
    mkdirSync(join(root, ".dist-build-live"));
    await runRecovery({ root, out: join(root, "dist") });

    const report = written(root);
    assert.equal(report.outcome, "clean", "preserved state is not a failure");
    assert.deepEqual(report.actions.map((action) => `${action.hazard}:${action.status}`), [
      "cache-lock:preserved",
      "build-staging:preserved",
    ]);
    assert.equal(report.receipt, undefined);
    assert.ok(existsSync(join(root, ".mizzen", "cache", ".lock")), "the live lock stayed");
    assert.ok(existsSync(join(root, ".dist-build-live")), "the fresh staging folder stayed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an abandoned break guard is quarantined like the lock it guarded", async () => {
  const root = tree();
  try {
    const guard = join(root, ".mizzen", "cache", ".lock.recover");
    mkdirSync(dirname(guard), { recursive: true });
    writeFileSync(guard, `${deadPid()}\ntoken\n`);
    age(guard);
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.actions[0]!.code, "recovery.cache-lock-guard-abandoned");
    assert.equal(existsSync(guard), false);
    assert.ok(existsSync(join(root, report.actions[0]!.quarantine!)), "the guard bytes are kept");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("two replaced outputs with no output folder are a failure, and both stay where they are", async () => {
  const root = tree();
  try {
    mkdirSync(join(root, ".dist-build-one-replaced"));
    mkdirSync(join(root, ".dist-build-two-replaced"));
    age(join(root, ".dist-build-one-replaced"));
    age(join(root, ".dist-build-two-replaced"));
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.outcome, "failed");
    assert.equal(report.actions[0]!.code, "recovery.build-ambiguous");
    assert.ok(existsSync(join(root, ".dist-build-one-replaced")));
    assert.ok(existsSync(join(root, ".dist-build-two-replaced")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an interrupted migration with no written target still recovers its journal", async () => {
  const root = tree({ ".mizzen/import-journal.json": `${JSON.stringify({ version: 1, pid: deadPid(), files: [] })}\n` });
  try {
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.outcome, "recovered");
    assert.equal(report.actions[0]!.code, "recovery.migration-interrupted");
    assert.equal(existsSync(join(root, ".mizzen", "import-journal.json")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an invalid migration journal is a positioned failure and is not moved", async () => {
  const root = tree({ ".mizzen/import-journal.json": "{not json\n" });
  try {
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.outcome, "failed");
    assert.equal(report.actions[0]!.code, "recovery.migration-invalid");
    assert.deepEqual(report.actions[0]!.pos, {
      file: ".mizzen/import-journal.json",
      line: 1,
      column: 1,
      endLine: 1,
      endColumn: 1,
    });
    assert.ok(existsSync(join(root, ".mizzen", "import-journal.json")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a live migration owner keeps its journal", async () => {
  const root = tree({ ".mizzen/import-journal.json": `${JSON.stringify({ version: 1, pid: process.pid, files: [] })}\n` });
  try {
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.actions[0]!.code, "recovery.migration-active");
    assert.equal(report.actions[0]!.status, "preserved");
    assert.ok(existsSync(join(root, ".mizzen", "import-journal.json")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a quarantine that cannot be created fails the action without deleting the entry", async () => {
  const root = tree();
  try {
    mkdirSync(join(root, ".mizzen", "cache", KEY), { recursive: true });
    writeFileSync(join(root, ".mizzen", "cache", KEY, "manifest.json"), "{not json");
    const parent = join(root, dirname(quarantinePath("cache-entry", `.mizzen/cache/${KEY}`)));
    mkdirSync(dirname(parent), { recursive: true });
    writeFileSync(parent, "a file blocks the folder");
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.outcome, "failed");
    assert.equal(report.actions[0]!.code, "recovery.cache-entry-unmovable");
    assert.ok(existsSync(join(root, ".mizzen", "cache", KEY, "manifest.json")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rollback restores quarantined bytes and preserves paths a later build made healthy", async () => {
  const root = tree();
  try {
    plantRecoverable(root, deadPid());
    const run = await runRecovery({ root, out: join(root, "dist") });
    const replaced = run.report.actions.find((action) => action.code === "recovery.build-restored")!;

    const result = await rollbackRecovery({ root, receipt: join(root, RECOVERY_RECEIPT_PATH) });
    assert.equal(result.id, run.receipt!.id);
    assert.ok(result.preserved.includes(replaced.path), "the restored output is not removed from dist");
    assert.equal(readFileSync(join(root, "dist", "index.html"), "utf8"), "<h1>old</h1>\n");
    assert.ok(result.restored.includes(".mizzen/cache/.lock"));
    assert.ok(result.restored.includes("docs/partial.md"));
    assert.ok(result.restored.includes(".mizzen/import-journal.json"));
    assert.equal(readFileSync(join(root, "docs", "partial.md"), "utf8"), "# Partial\n");
    assert.ok(existsSync(join(root, ".mizzen", "cache", KEY, "manifest.json")), "the corrupt entry is back for inspection");
    assert.equal(readFileSync(join(root, "docs", "keep.md"), "utf8"), "# Keep\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rollback preserves an original path that is occupied and a quarantine that is gone", async () => {
  const root = tree();
  try {
    const receipt = {
      version: 1 as const,
      id: "c".repeat(64),
      actions: ["cache-lock:.mizzen/cache/.lock"],
      moves: [
        { from: ".mizzen/cache/.lock", to: ".mizzen/recovery/x/.mizzen/cache/.lock", kind: "quarantine" as const },
        { from: "gone", to: "never-existed", kind: "quarantine" as const },
      ],
    };
    mkdirSync(join(root, ".mizzen", "cache", ".lock"), { recursive: true });
    writeFileSync(join(root, ".mizzen", "cache", ".lock", "owner"), "healthy\n");
    mkdirSync(join(root, ".mizzen", "recovery", "x", ".mizzen", "cache", ".lock"), { recursive: true });
    writeFileSync(join(root, ".mizzen", "recovery", "x", ".mizzen", "cache", ".lock", "owner"), "old\n");
    const result = await rollbackRecovery({ root, receipt });
    assert.deepEqual(result.restored, []);
    assert.deepEqual(result.preserved, [".mizzen/cache/.lock", "gone"]);
    assert.equal(readFileSync(join(root, ".mizzen", "cache", ".lock", "owner"), "utf8"), "healthy\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a receipt this version cannot read is a usage error", async () => {
  const root = tree();
  try {
    await assert.rejects(() => rollbackRecovery({ root, receipt: join(root, "missing.json") }), RecoveryReceiptError);
    writeFileSync(join(root, "bad.json"), "{not json");
    await assert.rejects(() => rollbackRecovery({ root, receipt: join(root, "bad.json") }), RecoveryReceiptError);
    writeFileSync(join(root, "shape.json"), '{"version":2}\n');
    await assert.rejects(() => rollbackRecovery({ root, receipt: join(root, "shape.json") }), /not a recovery receipt/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a leftover replaced output beside a live output is quarantined, never restored over it", async () => {
  const root = tree({ "dist/index.html": "<h1>live</h1>\n" });
  try {
    mkdirSync(join(root, ".dist-build-left-replaced"));
    age(join(root, ".dist-build-left-replaced"));
    await runRecovery({ root, out: join(root, "dist") });
    const report = written(root);
    assert.equal(report.actions[0]!.hazard, "build-replaced");
    assert.equal(report.actions[0]!.code, "recovery.build-leftover");
    assert.equal(readFileSync(join(root, "dist", "index.html"), "utf8"), "<h1>live</h1>\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a journal with an unknown version or an unsafe file is a positioned failure", async () => {
  const root = tree();
  try {
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    writeFileSync(join(root, IMPORT_JOURNAL), '{"version":2,"files":[]}\n');
    await runRecovery({ root, out: join(root, "dist") });
    assert.equal(written(root).actions[0]!.code, "recovery.migration-invalid");

    writeFileSync(join(root, IMPORT_JOURNAL), '{"version":1,"files":["../outside.md"]}\n');
    await runRecovery({ root, out: join(root, "dist") });
    assert.equal(written(root).actions[0]!.code, "recovery.migration-invalid");
    assert.ok(existsSync(join(root, IMPORT_JOURNAL)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a journal whose quarantine cannot be created is a failure and stays in place", async () => {
  const root = tree();
  try {
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    writeFileSync(join(root, IMPORT_JOURNAL), `${JSON.stringify({ version: 1, pid: deadPid(), files: [] })}\n`);
    const parent = join(root, dirname(quarantinePath("migration-journal", IMPORT_JOURNAL)));
    mkdirSync(dirname(parent), { recursive: true });
    writeFileSync(parent, "a file blocks the folder");
    await runRecovery({ root, out: join(root, "dist") });
    assert.equal(written(root).actions[0]!.code, "recovery.migration-unmovable");
    assert.ok(existsSync(join(root, IMPORT_JOURNAL)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rollback preserves a path whose parent is a file", async () => {
  const root = tree();
  try {
    const receipt = {
      version: 1 as const,
      id: "d".repeat(64),
      actions: ["blocked:blocked/child"],
      moves: [{ from: "blocked/child", to: ".mizzen/recovery/x/blocked/child", kind: "quarantine" as const }],
    };
    mkdirSync(join(root, ".mizzen", "recovery", "x", "blocked"), { recursive: true });
    writeFileSync(join(root, ".mizzen", "recovery", "x", "blocked", "child"), "bytes");
    writeFileSync(join(root, "blocked"), "a file, not a folder");
    const result = await rollbackRecovery({ root, receipt });
    assert.deepEqual(result.restored, []);
    assert.deepEqual(result.preserved, ["blocked/child"]);
    assert.equal(readFileSync(join(root, "blocked"), "utf8"), "a file, not a folder");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the report is written even when there is nothing to recover", async () => {
  const root = tree();
  try {
    await runRecovery({ root, out: join(root, "dist") });
    assert.deepEqual(written(root), { version: 1, outcome: "clean", actions: [] });
    assert.equal(readFileSync(join(root, RECOVERY_REPORT_PATH), "utf8"), '{\n  "version": 1,\n  "outcome": "clean",\n  "actions": []\n}\n');
    assert.ok(existsSync(join(root, ".mizzen")));
    assert.equal(statSync(join(root, RECOVERY_REPORT_PATH)).isFile(), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
