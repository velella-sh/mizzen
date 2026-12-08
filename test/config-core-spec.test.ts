/**
 * The site configuration contract (#2130): version 1 of `schema/config.schema.json`, the defaults it declares, the
 * stable diagnostic codes a resolution can report, and the checked-in valid and invalid fixtures.
 *
 * The fixtures are the contract in examples: a clean site resolves without a finding, an unknown key is an error at its
 * own line, and a key that contains a slash or a tilde is located instead of falling back to line 1.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { CONFIG_CONTRACT_VERSION } from "../src/contracts/version.ts";
import {
  CONFIG_DIAGNOSTIC_CODES,
  CONFIG_SCHEMA_ID,
  configContract,
  configDefaults,
  configSchema,
  validateConfig,
} from "../src/config/contract.ts";
import { loadConfigText } from "../src/config/load.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = join(ROOT, "test/fixtures/config-core");

interface ExpectedCase {
  readonly file: string;
  readonly codes: readonly string[];
  readonly lines: readonly number[];
  readonly columns: readonly number[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly schema: string;
  readonly valid: readonly string[];
  readonly invalid: readonly ExpectedCase[];
};

const text = (file: string): string => readFileSync(join(DIR, file), "utf8");
const sorted = (values: Iterable<string>): string[] => [...values].sort();

test("the fixture set pins the schema, its id, and the contract version this build ships", () => {
  assert.equal(EXPECTED.version, CONFIG_CONTRACT_VERSION);
  assert.equal(EXPECTED.schema, CONFIG_SCHEMA_ID);
  const schema = configSchema();
  assert.equal(schema.$id, CONFIG_SCHEMA_ID);
  assert.match(schema.$comment ?? "", new RegExp(`version ${CONFIG_CONTRACT_VERSION}\\b`));
  assert.deepEqual(configContract(), {
    version: CONFIG_CONTRACT_VERSION,
    schema: CONFIG_SCHEMA_ID,
    codes: CONFIG_DIAGNOSTIC_CODES,
  });
});

test("the contract names a stable, unique, lowercase set of config diagnostic codes", () => {
  assert.equal(new Set(CONFIG_DIAGNOSTIC_CODES).size, CONFIG_DIAGNOSTIC_CODES.length);
  assert.deepEqual(CONFIG_DIAGNOSTIC_CODES, sorted(CONFIG_DIAGNOSTIC_CODES));
  for (const code of CONFIG_DIAGNOSTIC_CODES) assert.match(code, /^config\.[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test("every config code the engine emits is in the contract, and every contract code is emitted", () => {
  const source = new Set<string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".ts")) {
        for (const match of readFileSync(path, "utf8").matchAll(/id: "(config\.[a-z0-9-]+)"/g)) source.add(match[1]!);
      }
    }
  };
  walk(join(ROOT, "src"));
  assert.deepEqual(sorted(source), sorted(CONFIG_DIAGNOSTIC_CODES));
});

test("the schema defaults are the defaults the loader applies", () => {
  const defaults = configDefaults();
  assert.ok(Object.keys(defaults).length > 0, "the schema declares defaults");
  const loaded = loadConfigText("", "mizzen.yml", "site").config as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(defaults)) assert.deepEqual(loaded[key], value, key);
  assert.deepEqual(
    sorted(Object.keys(defaults)),
    ["base", "calendars", "collections", "defaults", "exclude", "feeds", "include", "lang", "languages", "navigation", "outputs", "redirects", "search", "source"],
  );
});

test("a default is a fresh copy, so one resolved site cannot change the next", () => {
  const first = configDefaults();
  (first["include"] as string[]).push("added");
  assert.deepEqual(configDefaults()["include"], []);
});

test("a valid fixture passes the schema and resolves without a finding", () => {
  assert.ok(EXPECTED.valid.length > 0);
  for (const file of EXPECTED.valid) {
    const source = text(file);
    assert.equal(validateConfig(parse(source)), true, `${file}: ${JSON.stringify(validateConfig.errors)}`);
    assert.deepEqual(loadConfigText(source, file, "site").diagnostics, [], file);
  }
});

test("an invalid fixture reports its pinned codes and positions", () => {
  for (const entry of EXPECTED.invalid) {
    const { diagnostics } = loadConfigText(text(entry.file), entry.file, "site");
    assert.deepEqual(diagnostics.map((finding) => finding.id), entry.codes, entry.file);
    assert.deepEqual(diagnostics.map((finding) => finding.pos?.line), entry.lines, `${entry.file}: lines`);
    assert.deepEqual(diagnostics.map((finding) => finding.pos?.column), entry.columns, `${entry.file}: columns`);
    for (const finding of diagnostics) {
      assert.ok(CONFIG_DIAGNOSTIC_CODES.includes(finding.id as (typeof CONFIG_DIAGNOSTIC_CODES)[number]), finding.id);
      assert.equal(finding.severity, "error", `${entry.file}: ${finding.id} is an error`);
    }
  }
});

test("an unknown key is an error at the key, with help, at every closed level", () => {
  const top = loadConfigText(text("invalid/unknown-key.yml"), "mizzen.yml", "site").diagnostics[0];
  assert.equal(top?.id, "config.unknown-key");
  assert.equal(top?.severity, "error");
  assert.match(top?.message ?? "", /titel/);
  assert.equal(typeof top?.help, "string");

  const nested = loadConfigText(text("invalid/nested-unknown-key.yml"), "mizzen.yml", "site").diagnostics[0];
  assert.match(nested?.message ?? "", /theme\.color/);
  assert.deepEqual([nested?.pos?.line, nested?.pos?.column], [3, 3]);

  for (const config of [
    { titel: "Typo" },
    { theme: { color: "red" } },
    { collections: { components: { source: "x.yml", sources: [] } } },
    { api: { collections: { posts: { fields: ["title"], extra: true } } } },
  ]) {
    assert.equal(validateConfig(config), false, JSON.stringify(config));
  }
});

test("a key that contains a slash or a tilde keeps its own location", () => {
  const { diagnostics } = loadConfigText(text("invalid/redirect-url.yml"), "mizzen.yml", "site");
  assert.deepEqual(diagnostics.map((finding) => finding.pos?.line), [3, 4]);
  assert.match(diagnostics[0]?.message ?? "", /redirects\["\/old\/"\]/);
  assert.match(diagnostics[1]?.message ?? "", /redirects\["\/a~b\/"\]/);
  assert.ok(diagnostics.every((finding) => finding.pos?.line !== 1), "no finding falls back to the document");

  const key = loadConfigText(text("invalid/redirect-key.yml"), "mizzen.yml", "site").diagnostics[0];
  assert.equal(key?.id, "config.invalid");
  assert.match(key?.message ?? "", /redirects\.old/);
  assert.ok((key?.message ?? "").includes('"^/"'), "the finding names the key rule");
  assert.deepEqual([key?.pos?.line, key?.pos?.column], [3, 3]);
});

test("the schema leaves only the documented open mappings open", () => {
  assert.equal(validateConfig({ theme: { options: { anything: { goes: [1, 2] } } } }), true);
  assert.equal(validateConfig({ defaults: [{ path: "", values: { any: "front matter" } }] }), true);
  assert.equal(validateConfig({ theme: { anything: true } }), false);
});

test("resolving the same text twice gives the same config and findings", () => {
  for (const file of [...EXPECTED.valid, ...EXPECTED.invalid.map((entry) => entry.file)]) {
    const source = text(file);
    assert.deepEqual(loadConfigText(source, file, "site"), loadConfigText(source, file, "site"), file);
  }
});
