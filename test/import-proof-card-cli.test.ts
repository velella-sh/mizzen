// `mizzen import <name> <dir> --proof-card <file>` writes the public migration proof card: the same card
// `migrationProofCardOf` builds from the import's own accuracy and coverage reports, so the command cannot disagree with
// the library. A preview still writes nothing else, `complete` follows the manual items, an existing file is never
// overwritten, and a card the builder refuses exits 1 and writes no file.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import { migrationProofCardJson, migrationProofCardOf } from "../src/import/proof-card.ts";
import { analyzeImport } from "../src/import/analyze.ts";
import { importerNamed } from "../src/cli/import.ts";

const SOURCE = fileURLToPath(new URL("./fixtures/verified-change/migration-proof-card/source/", import.meta.url));

/** A temporary source tree holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "proof-card-cli-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs the import command with a captured log and error stream. */
async function run(...args: string[]): Promise<{ status: number; logs: string; errors: string }> {
  const logs: string[] = [];
  const errors: string[] = [];
  const status = await main(["import", ...args], {
    log: (message: string) => logs.push(message),
    error: (message: string) => errors.push(message),
  });
  return { status, logs: logs.join("\n"), errors: errors.join("\n") };
}

test("--proof-card writes the same card the builder computes from the import's reports", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proof-card-out-"));
  const file = join(dir, "card.json");
  try {
    const result = await run("plain", SOURCE, "--proof-card", file);
    assert.equal(result.status, 0, result.errors);
    assert.ok(existsSync(file), "the card was written");

    const importer = importerNamed("plain")!;
    const analysis = await analyzeImport(importer, SOURCE);
    const built = migrationProofCardOf({ accuracy: analysis.accuracy, coverage: analysis.coverage, public: analysis.mappings.map((mapping) => mapping.source) });
    assert.ok(built.card !== undefined, JSON.stringify(built.diagnostics));
    assert.equal(readFileSync(file, "utf8"), migrationProofCardJson(built.card), "the command writes the builder's bytes");
    assert.equal(built.card.complete, false, "the fixture has a manual item");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a clean source writes a complete card, and a preview still writes nothing but the card", async () => {
  const root = tree({ "index.md": "# Home\n", "guide/intro.md": "# Intro\n" });
  const dir = mkdtempSync(join(tmpdir(), "proof-card-clean-"));
  const file = join(dir, "card.json");
  try {
    const result = await run("plain", root, "--proof-card", file);
    assert.equal(result.status, 0, result.errors);
    const card = JSON.parse(readFileSync(file, "utf8")) as { complete: boolean; files: { manual: number } };
    assert.equal(card.complete, true);
    assert.equal(card.files.manual, 0);
    assert.equal(existsSync(join(root, "card.json")), false, "nothing was written beside the source");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("an existing card file is refused rather than overwritten", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proof-card-exists-"));
  const file = join(dir, "card.json");
  writeFileSync(file, "existing\n");
  try {
    const result = await run("plain", SOURCE, "--proof-card", file);
    assert.equal(result.status, 2, "the write failure exits 2");
    assert.match(result.errors, /EEXIST|exists/u);
    assert.equal(readFileSync(file, "utf8"), "existing\n", "the existing file is untouched");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--proof-card and --out together write both the project and the card", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proof-card-both-"));
  const out = join(dir, "project");
  const card = join(dir, "card.json");
  try {
    const result = await run("plain", SOURCE, "--out", out, "--proof-card", card);
    assert.equal(result.status, 0, result.errors);
    assert.ok(existsSync(join(out, ".mizzen-import.json")), "the project was written");
    assert.ok(existsSync(card), "the card was written too");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
