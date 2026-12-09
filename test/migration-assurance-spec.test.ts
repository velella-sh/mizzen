/**
 * The Lossless Upgrades and Migrations contract (`0212-migration-assurance`, #2162, #2182), checked against the
 * fixtures the implementation and the installed case read. An identical pair of builds is lossless; a build that drops
 * a page and edits another loses its URL, its content, and its rollback; a migration that keeps every address is
 * lossless. The invalid fixture pins one positioned problem for every shape this version refuses, and the valid
 * fixtures are also validated against the published JSON schema, so the schema the package ships and the reader agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { MigrationAssurance } from "../src/contracts/migration-assurance.ts";
import { MIGRATION_ASSURANCE_VERSION } from "../src/contracts/version.ts";
import {
  ASSURANCE_CATEGORIES,
  assuranceOf,
  readMigrationAssurance,
  surfaceFingerprint,
  surfaceOf,
} from "../src/migration/assurance.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/migration-assurance/", import.meta.url));

/** The fixture ids the reader and the schema cover, in the order the checks read them. */
const VALID = ["diff-identical", "diff-lost", "import-kept"] as const;

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly problems: readonly { readonly id: string; readonly code: string; readonly path: string }[];
};

const INVALID = JSON.parse(readFileSync(join(DIR, "invalid.json"), "utf8")) as {
  readonly version: number;
  readonly cases: readonly { readonly id: string; readonly value: unknown }[];
};

/** Reads one checked-in record as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8"));
}

test("the fixture set pins the contract version and the four categories", () => {
  assert.equal(EXPECTED.version, MIGRATION_ASSURANCE_VERSION);
  assert.equal(INVALID.version, MIGRATION_ASSURANCE_VERSION);
  assert.deepEqual(ASSURANCE_CATEGORIES, ["urls", "content", "order", "rollback"]);
});

/** The reader rules JSON Schema cannot state: a hash keyed by an address the surface does not list, a fingerprint
 * that does not reproduce, and a `passed` that disagrees with the categories. */
const READER_ONLY = new Set(["path", "fingerprint", "inconsistent"]);

test("the published schema accepts the valid records and refuses every shape it can express", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/migration-assurance.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  for (const name of VALID) {
    assert.equal(validate(fixture(name)), true, `${name}: ${JSON.stringify(validate.errors)}`);
  }
  for (const entry of INVALID.cases) {
    if (READER_ONLY.has(entry.id)) continue;
    assert.equal(validate(entry.value), false, `the schema refuses the ${entry.id} shape`);
  }
});

test("each valid record reads back to exactly what the builder produced", () => {
  for (const name of VALID) {
    const parsed = readMigrationAssurance(fixture(name));
    assert.deepEqual(parsed.problems, [], `${name} parsed with problems`);
    const record = parsed.assurance as MigrationAssurance;
    assert.equal(record.version, MIGRATION_ASSURANCE_VERSION);
    assert.deepEqual(record.categories.map((category) => category.category), ASSURANCE_CATEGORIES);
    assert.equal(record.before.fingerprint, surfaceFingerprint(record.before), `${name}: the before fingerprint reproduces`);
    assert.equal(record.after.fingerprint, surfaceFingerprint(record.after), `${name}: the after fingerprint reproduces`);
    for (const finding of record.findings) assert.match(finding.code, /^assurance\.[a-z]+(?:-[a-z]+)*$/, `${name}: ${finding.code}`);
    for (const category of record.categories) {
      assert.ok(category.before >= 0 && category.after >= 0 && category.changed >= 0, `${name}: ${category.category} counts`);
      assert.equal(category.status === "lost", category.status === "lost" && category.changed > 0, `${name}: a loss is a change`);
    }
  }
});

test("an identical pair of builds is lossless in all four categories", () => {
  const record = readMigrationAssurance(fixture("diff-identical")).assurance as MigrationAssurance;
  assert.equal(record.source, "diff");
  assert.equal(record.passed, true);
  assert.deepEqual(record.findings, []);
  for (const category of record.categories) assert.equal(category.status, "preserved", category.category);
});

test("a dropped page loses its URL, its content, and its rollback, and an edited page changes its content", () => {
  const record = readMigrationAssurance(fixture("diff-lost")).assurance as MigrationAssurance;
  assert.equal(record.passed, false);
  const status = Object.fromEntries(record.categories.map((category) => [category.category, category.status]));
  assert.deepEqual(status, { urls: "lost", content: "lost", order: "preserved", rollback: "lost" });
  const codes = record.findings.map((finding) => finding.code);
  assert.ok(codes.includes("assurance.url-lost"));
  assert.ok(codes.includes("assurance.content-lost"));
  assert.ok(codes.includes("assurance.content-changed"));
  assert.ok(codes.includes("assurance.rollback-unreachable"));
  assert.ok(record.findings.some((finding) => finding.path === "/guide/b/"), "the dropped page is named");
});

test("a migration that keeps every address and adds a redirect is lossless", () => {
  const record = readMigrationAssurance(fixture("import-kept")).assurance as MigrationAssurance;
  assert.equal(record.source, "import");
  assert.equal(record.passed, true);
  assert.deepEqual(record.after.redirects, ["/old/ /guide/ 301"]);
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  assert.equal(INVALID.cases.length, EXPECTED.problems.length, "every invalid case has an expected problem");
  for (const entry of INVALID.cases) {
    const expected = EXPECTED.problems.find((candidate) => candidate.id === entry.id);
    assert.ok(expected !== undefined, `${entry.id} has an expected problem`);
    const parsed = readMigrationAssurance(entry.value);
    assert.equal(parsed.assurance, undefined, `${entry.id} returns no record`);
    assert.equal(parsed.problems.length, 1, `${entry.id} reports one problem`);
    assert.equal(parsed.problems[0]!.code, expected.code, `${entry.id}: code`);
    assert.equal(parsed.problems[0]!.path, expected.path, `${entry.id}: path`);
    assert.notEqual(parsed.problems[0]!.message.trim(), "", `${entry.id} has a message`);
  }
});

test("a record with an unknown version is refused and names the version", () => {
  const parsed = readMigrationAssurance({ version: 2 });
  assert.deepEqual(parsed.problems.map((problem) => problem.code), ["assurance.version"]);
  assert.equal(parsed.problems[0]!.path, "/version");
});

test("an address that moved but a redirect covers is changed, not lost", () => {
  const before = surfaceOf({ label: "a", urls: ["/old/"], hashes: { "/old/": "a".repeat(64) }, redirects: [] });
  const after = surfaceOf({ label: "b", urls: ["/new/"], hashes: { "/new/": "a".repeat(64) }, redirects: ["/old/ /new/ 301"] });
  const record = assuranceOf({ source: "diff", before, after });
  const urls = record.categories.find((category) => category.category === "urls")!;
  assert.equal(urls.status, "changed");
  assert.deepEqual(record.findings.map((finding) => finding.code), ["assurance.url-redirected"]);
});

test("a page that moved under another address keeps its content when the move is recorded", () => {
  const before = surfaceOf({ label: "a", urls: ["/old/"], hashes: { "/old/": "a".repeat(64) }, redirects: [] });
  const after = surfaceOf({ label: "b", urls: ["/new/"], hashes: { "/new/": "a".repeat(64) }, redirects: [] });
  const record = assuranceOf({ source: "diff", before, after, moves: { "/old/": "/new/" } });
  const status = Object.fromEntries(record.categories.map((category) => [category.category, category.status]));
  assert.deepEqual(status, { urls: "changed", content: "preserved", order: "preserved", rollback: "preserved" });
  assert.deepEqual(record.findings.map((finding) => finding.code), ["assurance.url-moved"]);
});

test("a reordered pair of addresses changes the order category", () => {
  const before = surfaceOf({ label: "a", urls: ["/", "/a/", "/b/"], hashes: { "/": "a".repeat(64), "/a/": "b".repeat(64), "/b/": "c".repeat(64) }, redirects: [] });
  const after = surfaceOf({ label: "b", urls: ["/", "/b/", "/a/"], hashes: { "/": "a".repeat(64), "/a/": "b".repeat(64), "/b/": "c".repeat(64) }, redirects: [] });
  const record = assuranceOf({ source: "diff", before, after });
  assert.equal(record.categories.find((category) => category.category === "order")!.status, "changed");
  assert.equal(record.findings.filter((finding) => finding.category === "order").length, 2);
});

test("a before surface whose fingerprint no longer reproduces fails rollback", () => {
  const before = surfaceOf({ label: "a", urls: ["/"], hashes: { "/": "a".repeat(64) }, redirects: [] });
  const drifted = { ...before, hashes: { "/": "b".repeat(64) } };
  const after = surfaceOf({ label: "b", urls: ["/"], hashes: { "/": "b".repeat(64) }, redirects: [] });
  const record = assuranceOf({ source: "diff", before: drifted, after });
  assert.equal(record.categories.find((category) => category.category === "rollback")!.status, "lost");
  assert.ok(record.findings.some((finding) => finding.code === "assurance.rollback-drift"));
});

test("the fingerprint is canonical: hash order does not change it", () => {
  const one = surfaceOf({ label: "a", urls: ["/", "/b/"], hashes: { "/": "a".repeat(64), "/b/": "b".repeat(64) }, redirects: ["/x/ /y/ 301"] });
  const two = surfaceOf({ label: "a", urls: ["/", "/b/"], hashes: { "/b/": "b".repeat(64), "/": "a".repeat(64) }, redirects: ["/x/ /y/ 301"] });
  assert.equal(one.fingerprint, two.fingerprint);
});
