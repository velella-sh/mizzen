import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli/index.ts";
import { init } from "../src/cli/init.ts";

/** A theme folder with starters, written under a fresh temp folder. */
function theme(): string {
  const root = mkdtempSync(join(tmpdir(), "init-theme-"));
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put(
    "starters/docs/starter.json",
    JSON.stringify({
      version: 1,
      title: "Docs",
      description: "A small docs site.",
      languages: { default: "en", optional: [{ code: "fa", name: "فارسی", prefix: "/fa" }] },
    }),
  );
  put("starters/docs/mizzen.yml", "title: Docs\n");
  put("starters/docs/index.md", "# Home\n");
  put("starters/docs/index.fa.md", "# خانه\n");
  put("starters/docs/fa/guide.md", "# راهنما\n");
  put("starters/blank/mizzen.yml", "title: Blank\n");
  return root;
}

async function run(args: readonly string[]): Promise<{ code: number; out: string; errors: string }> {
  const out: string[] = [];
  const errors: string[] = [];
  const code = await main(args, { log: (m) => out.push(m), error: (m) => errors.push(m), write: (t) => out.push(t) });
  return { code, out: out.join("\n"), errors: errors.join("\n") };
}

function target(): string {
  return join(mkdtempSync(join(tmpdir(), "init-target-")), "site");
}

test("init --list prints each starter with its title and description", async () => {
  const themeRoot = theme();
  try {
    const result = await run(["init", "--list", "--theme", themeRoot]);
    assert.equal(result.code, 0);
    assert.equal(result.out, "blank\ndocs\tDocs\tA small docs site.");
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
  }
});

test("init copies the starter, leaves out starter.json, and keeps every language by default", async () => {
  const themeRoot = theme();
  const dir = target();
  try {
    const result = await run(["init", "--starter", "docs", dir, "--theme", themeRoot]);
    assert.equal(result.code, 0, result.errors);
    assert.deepEqual(readdirSync(dir).sort(), ["fa", "index.fa.md", "index.md", "mizzen.yml"]);
    assert.equal(readFileSync(join(dir, "index.md"), "utf8"), "# Home\n");
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test("--lang keeps only the named optional languages", async () => {
  const themeRoot = theme();
  const dir = target();
  try {
    const result = await run(["init", "--starter", "docs", dir, "--theme", themeRoot, "--lang", "en"]);
    assert.equal(result.code, 1, "en is not an optional language of the starter");
    const kept = await run(["init", "--starter", "docs", dir, "--theme", themeRoot, "--lang", ""]);
    assert.equal(kept.code, 0, kept.errors);
    assert.deepEqual(readdirSync(dir).sort(), ["index.md", "mizzen.yml"]);
    assert.ok(!existsSync(join(dir, "fa")));
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test("a target folder that is not empty is refused and left alone", async () => {
  const themeRoot = theme();
  const dir = target();
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "keep.md"), "mine\n");
    const result = await run(["init", "--starter", "docs", dir, "--theme", themeRoot]);
    assert.equal(result.code, 1);
    assert.match(result.errors, /not empty/);
    assert.deepEqual(readdirSync(dir), ["keep.md"]);
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test("a missing starter or theme is named in the error", async () => {
  const themeRoot = theme();
  const dir = target();
  try {
    const starter = await run(["init", "--starter", "nope", dir, "--theme", themeRoot]);
    assert.equal(starter.code, 1);
    assert.match(starter.errors, /starter "nope" not found/);
    assert.match(starter.errors, /blank, docs/);
    const missing = await run(["init", "--starter", "docs", dir, "--theme", join(themeRoot, "absent")]);
    assert.equal(missing.code, 1);
    assert.match(missing.errors, /starter "docs" not found in the theme at .*absent/);
    assert.ok(!existsSync(dir), "nothing is created on failure");
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test("a starter.json this version does not understand is refused with a stable code and position", async () => {
  const themeRoot = theme();
  const dir = target();
  try {
    writeFileSync(
      join(themeRoot, "starters/docs/starter.json"),
      `${JSON.stringify({ version: 2, title: "Docs", descrption: "A misspelled description." }, null, 2)}\n`,
    );
    const result = await run(["init", "--starter", "docs", dir, "--theme", themeRoot]);
    assert.equal(result.code, 1);
    assert.match(result.errors, /starter\.version: starters\/docs\/starter\.json:2:3 version must be 1/);
    assert.match(result.errors, /starter\.unknown-key: .*unknown key "descrption"/);
    assert.match(result.errors, /starter\.required: .*"description" is required/);
    assert.ok(!existsSync(dir), "nothing is created on failure");
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test("a malformed optional language is refused with starter.language", async () => {
  const themeRoot = theme();
  const dir = target();
  try {
    writeFileSync(
      join(themeRoot, "starters/docs/starter.json"),
      JSON.stringify({ title: "Docs", description: "A small docs site.", languages: { optional: [{ code: "fa" }] } }),
    );
    const result = await run(["init", "--starter", "docs", dir, "--theme", themeRoot]);
    assert.equal(result.code, 1);
    assert.match(result.errors, /starter\.language: .*needs "name"/);
    assert.match(result.errors, /starter\.language: .*needs "prefix"/);
    assert.ok(!existsSync(dir));
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
    rmSync(dirname(dir), { recursive: true, force: true });
  }
});

test("malformed member values are refused with their stable code", async () => {
  const themeRoot = theme();
  const cases: readonly [string, string, RegExp][] = [
    ["not JSON", "{", /starter\.document: starters\/docs\/starter\.json:1:1 is not valid JSON/],
    ["not an object", "[]", /starter\.document: .*must be a JSON object/],
    ["languages not an object", JSON.stringify({ title: "T", description: "D", languages: [] }), /starter\.type: .*"languages" must be an object/],
    ["optional not a list", JSON.stringify({ title: "T", description: "D", languages: { optional: {} } }), /starter\.type: .*"languages\.optional" must be a list/],
    ["default not a string", JSON.stringify({ title: "T", description: "D", languages: { default: 1 } }), /starter\.type: .*"languages\.default" must be a non-empty string/],
    ["title not a string", JSON.stringify({ title: 1, description: "D" }), /starter\.type: .*"title" must be a string/],
    ["empty description", JSON.stringify({ title: "T", description: "" }), /starter\.required: .*"description" must not be empty/],
    ["unknown languages key", JSON.stringify({ title: "T", description: "D", languages: { extra: 1 } }), /starter\.unknown-key: .*languages\.extra/],
    ["optional entry not an object", JSON.stringify({ title: "T", description: "D", languages: { optional: ["fa"] } }), /starter\.language: .*must be an object/],
    ["empty language code", JSON.stringify({ title: "T", description: "D", languages: { optional: [{ code: "", name: "F", prefix: "/f" }] } }), /starter\.language: .*"code" must not be empty/],
    ["prefix not a string", JSON.stringify({ title: "T", description: "D", languages: { optional: [{ code: "fa", name: "F", prefix: 1 }] } }), /starter\.language: .*"prefix" must be a string/],
    [
      "duplicate language code",
      JSON.stringify({ title: "T", description: "D", languages: { optional: [{ code: "fa", name: "F", prefix: "/fa" }, { code: "fa", name: "F2", prefix: "/fa" }] } }),
      /starter\.language: .*optional language "fa" is declared twice/,
    ],
    [
      "unknown optional key",
      JSON.stringify({ title: "T", description: "D", languages: { optional: [{ code: "fa", name: "F", prefix: "/fa", extra: 1 }] } }),
      /starter\.unknown-key: .*languages\.optional\.extra/,
    ],
  ];
  try {
    for (const [label, document, expected] of cases) {
      writeFileSync(join(themeRoot, "starters/docs/starter.json"), document);
      const dir = target();
      const result = await run(["init", "--starter", "docs", dir, "--theme", themeRoot]);
      assert.equal(result.code, 1, label);
      assert.match(result.errors, expected, label);
      assert.ok(!existsSync(dir), `${label}: nothing is created`);
    }
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
  }
});

test("a target that is a file and a missing theme are refused with their code", async () => {
  const themeRoot = theme();
  try {
    const file = join(mkdtempSync(join(tmpdir(), "init-file-")), "site");
    writeFileSync(file, "keep\n");
    const target = await run(["init", "--starter", "docs", file, "--theme", themeRoot]);
    assert.equal(target.code, 1);
    assert.match(target.errors, /starter\.target-file: .* exists and is not a folder/);
    rmSync(dirname(file), { recursive: true, force: true });

    const result = await init({ themeRoot: undefined, starter: "docs", target: join(tmpdir(), "never"), list: false });
    assert.equal(result.code, 1);
    assert.match(result.errors.join("\n"), /starter\.no-theme: no theme found/);
  } finally {
    rmSync(themeRoot, { recursive: true, force: true });
  }
});

test("init without --starter or --list is a usage error", async () => {
  const result = await run(["init"]);
  assert.equal(result.code, 2);
  assert.match(result.errors, /init needs --starter/);
});
