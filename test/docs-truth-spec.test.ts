/**
 * The Documentation and Release Consistency contract (#2092): the two tables this build generates, the reader that
 * refuses an unknown column or value, the checked-in valid and invalid fixtures, and the history the theme-contract
 * table is rendered from.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CLIENT_CONTRACT_VERSION } from "../src/clients/version.ts";
import type { DocsTruthTableId } from "../src/contracts/docs-truth.ts";
import { THEME_CONTRACT_MAJOR, THEME_CONTRACT_MINOR, TOOL_CONTRACT_VERSION } from "../src/contracts/version.ts";
import { docsTruthDiagnostics, synchronizeDocsTruth } from "../src/docs-truth/check.ts";
import { CURRENT_THEME_CONTRACT, THEME_CONTRACT_HISTORY } from "../src/docs-truth/history.ts";
import { parseDocsTruthTable, parseThemeContractTable, parseVersionTable } from "../src/docs-truth/table.ts";
import { docsTruthEnd, docsTruthStart, renderDocsTruthTable, themeContractRows, versionRows } from "../src/docs-truth/tables.ts";
import { version } from "../src/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = join(ROOT, "test/fixtures/docs-truth");

interface ExpectedCase {
  readonly id: string;
  readonly table: DocsTruthTableId;
  readonly file: string;
  readonly rows: number;
  readonly codes: readonly string[];
  readonly lines: readonly number[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly cases: readonly ExpectedCase[];
};

/** Parses one fixture with the reader its table names. */
function parseCase(entry: ExpectedCase) {
  const text = readFileSync(join(DIR, entry.file), "utf8");
  return entry.table === "version" ? parseVersionTable(text) : parseThemeContractTable(text);
}

test("the fixture set pins the table version this release reads", () => {
  assert.equal(EXPECTED.version, 1);
});

test("the history is contiguous and ends at the version this build ships", () => {
  assert.deepEqual(
    THEME_CONTRACT_HISTORY.map((entry) => entry.minor),
    THEME_CONTRACT_HISTORY.map((_, at) => at),
  );
  assert.ok(THEME_CONTRACT_HISTORY.every((entry) => entry.major === THEME_CONTRACT_MAJOR));
  const last = THEME_CONTRACT_HISTORY.at(-1);
  assert.ok(last);
  assert.equal(last.minor, THEME_CONTRACT_MINOR);
  assert.deepEqual(CURRENT_THEME_CONTRACT, { major: THEME_CONTRACT_MAJOR, minor: THEME_CONTRACT_MINOR });
  assert.ok(THEME_CONTRACT_HISTORY.every((entry) => entry.release !== "" && entry.adds !== ""));
});

test("the generated tables parse back to exactly the rows they render", () => {
  for (const id of ["version", "theme-contract"] as const) {
    const parsed = parseDocsTruthTable(id, renderDocsTruthTable(id));
    assert.deepEqual(parsed.problems, [], `${id} round-trips`);
    const expected = id === "version" ? versionRows() : themeContractRows();
    assert.deepEqual(parsed.rows, expected);
  }
});

test("the version table names the constants this build publishes", () => {
  assert.deepEqual(
    versionRows().map((row) => row.version),
    [`${THEME_CONTRACT_MAJOR}.${THEME_CONTRACT_MINOR}`, String(TOOL_CONTRACT_VERSION), String(CLIENT_CONTRACT_VERSION), version],
  );
});

for (const entry of EXPECTED.cases) {
  test(`fixture ${entry.id}: ${entry.codes.length === 0 ? "parses" : "reports its declared problems"}`, () => {
    const parsed = parseCase(entry);
    if (entry.codes.length === 0) {
      assert.deepEqual(parsed.problems, []);
      assert.equal(parsed.rows?.length, entry.rows);
      return;
    }
    assert.deepEqual(
      parsed.problems.map((problem) => problem.id),
      entry.codes,
    );
    assert.deepEqual(
      parsed.problems.map((problem) => problem.line),
      entry.lines,
    );
  });
}

test("the checked-in theme-contract page carries the tables this build generates", async () => {
  assert.deepEqual(await docsTruthDiagnostics(join(ROOT, "site")), [], "site/theme-contract.md is not stale");
});

test("an empty table and a missing separator are refused", () => {
  assert.deepEqual(parseVersionTable("   \n").problems, [
    { id: "docs-truth.invalid-table", line: 1, message: "The version table is empty." },
  ]);
  const missing = parseVersionTable("| Contract | Constant | Version |\n| nope |");
  assert.deepEqual(
    missing.problems.map((problem) => problem.id),
    ["docs-truth.invalid-table"],
  );
  assert.deepEqual(
    missing.problems.map((problem) => problem.line),
    [2],
  );
});

test("a malformed marker set is refused at its line", async () => {
  const root = mkdtempSync(join(tmpdir(), "docs-truth-markers-"));
  try {
    writeFileSync(
      join(root, "nested.md"),
      [
        "---",
        "title: Nested",
        "---",
        docsTruthStart("version"),
        "| Contract | Constant | Version |",
        docsTruthStart("version"),
        "| Contract | Constant | Version |",
        docsTruthEnd("version"),
      ].join("\n"),
    );
    writeFileSync(
      join(root, "orphan.md"),
      [
        "---",
        "title: Orphan",
        "---",
        docsTruthEnd("version"),
        docsTruthStart("version"),
        "| Contract | Constant | Version |",
        docsTruthEnd("theme-contract"),
      ].join("\n"),
    );
    const found = (await docsTruthDiagnostics(root)).map((finding) => `${finding.pos?.file}:${finding.pos?.line}:${finding.id}`);
    assert.ok(found.includes("nested.md:4:docs-truth.unclosed-table"), found.join("\n"));
    assert.ok(found.includes("orphan.md:4:docs-truth.unknown-table"), found.join("\n"));
    assert.ok(found.includes("orphan.md:5:docs-truth.unclosed-table"), found.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a short row and a non-integer contract version are refused", () => {
  const short = parseVersionTable("| Contract | Constant | Version |\n| --- | --- | --- |\n| Only | 1 |");
  assert.deepEqual(
    short.problems.map((problem) => problem.id),
    ["docs-truth.invalid-table"],
  );
  const bad = parseThemeContractTable(
    "| Contract version | Mizzen release | What it adds |\n| --- | --- | --- |\n| one | 0.2.9 | Added. |",
  );
  assert.deepEqual(
    bad.problems.map((problem) => problem.id),
    ["docs-truth.invalid-value"],
  );
});

test("synchronizeDocsTruth reports an unknown marker and writes nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), "docs-truth-unknown-"));
  try {
    writeFileSync(
      join(root, "page.md"),
      ["---", "title: Page", "---", "<!-- docs-truth:other:start -->", "| x |", "<!-- docs-truth:other:end -->", ""].join("\n"),
    );
    const result = await synchronizeDocsTruth(root);
    assert.deepEqual(result.files, []);
    assert.deepEqual(
      result.diagnostics.map((finding) => finding.id),
      ["docs-truth.unknown-table"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("markers inside a code fence are an example, not a table", async () => {
  const root = mkdtempSync(join(tmpdir(), "docs-truth-fence-"));
  try {
    writeFileSync(
      join(root, "guide.md"),
      ["---", "title: Guide", "---", "```md", docsTruthStart("version"), "| x |", docsTruthEnd("version"), "```", ""].join("\n"),
    );
    assert.deepEqual(await docsTruthDiagnostics(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("synchronizeDocsTruth rewrites a stale page from code and is idempotent", async () => {
  const root = mkdtempSync(join(tmpdir(), "docs-truth-sync-"));
  try {
    writeFileSync(
      join(root, "page.md"),
      [
        "---",
        "title: Page",
        "---",
        docsTruthStart("theme-contract"),
        "| Contract version | Mizzen release | What it adds |",
        "| --- | --- | --- |",
        "| 1.0 | 0.2.7 | Stale. |",
        docsTruthEnd("theme-contract"),
        "",
      ].join("\n"),
    );
    const first = await synchronizeDocsTruth(root);
    assert.deepEqual(first.files, ["page.md"]);
    assert.deepEqual(first.diagnostics, []);
    assert.ok(readFileSync(join(root, "page.md"), "utf8").includes(renderDocsTruthTable("theme-contract")));
    assert.deepEqual(await docsTruthDiagnostics(root), []);
    const second = await synchronizeDocsTruth(root);
    assert.deepEqual(second.files, [], "a second write changes nothing");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
