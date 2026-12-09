/**
 * The migration journal: a generation writes it before its first file and removes it only after the last one, so a
 * crash leaves a record recovery can use. A successful generation leaves no journal and no `.mizzen` folder; a journal
 * that cannot be written stops the generation before it writes a target; and recovery moves exactly the journal's files
 * aside while a file the journal never named stays where it is.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { generateProject, IMPORT_JOURNAL_PATH } from "../src/import/generate.ts";
import { readImportSource } from "../src/import/source.ts";
import { runRecovery } from "../src/recovery/run.ts";

function scratch(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A source folder with one page. */
function source(): string {
  const root = scratch("import-journal-source-");
  writeFileSync(join(root, "index.md"), "# Home\n");
  return root;
}

/** A generation request that writes one page and its config into `destination`. */
function request(destination: string): Parameters<typeof generateProject>[0] {
  const root = source();
  return {
    source: readImportSource(root),
    destination,
    mappings: [{ source: "index.md", kind: "content", destination: "index.md" }],
    pages: [{ source: "index.md", destination: "index.md", contents: "# Home\n", blocks: [] }],
    assets: [],
    config: { contents: "title: Import\n" },
  };
}

test("a completed generation removes its journal and the empty folder it made", () => {
  const destination = scratch("import-journal-destination-");
  try {
    const result = generateProject(request(destination));
    assert.deepEqual(result.diagnostics.filter((finding) => finding.severity === "error"), []);
    assert.equal(existsSync(join(destination, IMPORT_JOURNAL_PATH)), false);
    assert.equal(existsSync(join(destination, ".mizzen")), false);
    assert.equal(readFileSync(join(destination, "index.md"), "utf8"), "# Home\n");
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});

test("a journal that cannot be written stops generation before any target", { skip: process.platform === "win32" ? "chmod does not deny folder writes on Windows" : false }, () => {
  const destination = scratch("import-journal-readonly-");
  try {
    chmodSync(destination, 0o500);
    const result = generateProject(request(destination));
    assert.equal(result.files.length, 0);
    assert.equal(existsSync(join(destination, "index.md")), false);
    assert.ok(result.diagnostics.some((finding) => finding.id === "import.journal-failed"));
  } finally {
    chmodSync(destination, 0o700);
    rmSync(destination, { recursive: true, force: true });
  }
});

test("recovery moves the journal's files and leaves a file it never named", async () => {
  const root = scratch("import-journal-recovery-");
  try {
    writeFileSync(join(root, "index.md"), "# Partial\n");
    writeFileSync(join(root, "keep.md"), "# Keep\n");
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    writeFileSync(
      join(root, IMPORT_JOURNAL_PATH),
      `${JSON.stringify({ version: 1, pid: 999_999_999, files: ["index.md"] }, null, 2)}\n`,
    );
    const run = await runRecovery({ root, out: join(root, "_site") });
    assert.equal(run.report.outcome, "recovered");
    assert.equal(existsSync(join(root, "index.md")), false, "the named partial file moved");
    assert.equal(readFileSync(join(root, "keep.md"), "utf8"), "# Keep\n", "the unnamed healthy file stayed");
    assert.equal(existsSync(join(root, IMPORT_JOURNAL_PATH)), false);
    assert.ok(existsSync(join(root, run.report.actions[0]!.quarantine!)), "the journal is kept in quarantine");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
