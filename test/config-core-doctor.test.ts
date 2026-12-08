/**
 * The implementation half of the site configuration contract (#2131): `mizzen doctor` reads the same schema and
 * resolution as a build, so every config error leaves the CLI once, with its stable code and its own line and column.
 *
 * The text and JSON reports are checked against a site whose config has an unknown key and a redirect value that is not
 * a site path or an https URL. Two runs must report identical bytes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));

/** A temporary folder holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "config-core-doctor-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function capture() {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    errors,
    io: {
      log: (message: string) => {
        logs.push(message);
      },
      error: (message: string) => {
        errors.push(message);
      },
    },
  };
}

const VALID: Record<string, string> = {
  "mizzen.yml": "title: Demo\nurl: https://example.com\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n",
  "index.md": "# Hello\n",
};

const INVALID: Record<string, string> = {
  ...VALID,
  "mizzen.yml": [
    "title: Demo",
    "url: https://example.com",
    "titel: Typo",
    "redirects:",
    '  "/old/": "new/"',
    "defaults:",
    '  - path: ""',
    "    values:",
    "      layout: doc",
    "",
  ].join("\n"),
};

test("doctor reports a clean site without a config finding", async () => {
  const root = tree(VALID);
  try {
    const first = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME], first.io), 0);
    assert.deepEqual(first.errors, []);
    assert.equal(first.logs.join("\n"), "0 errors, 0 warnings");
    assert.equal(first.logs.join("\n").includes("config."), false);

    const again = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME], again.io), 0);
    assert.deepEqual(again.logs, first.logs, "two runs report the same bytes");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("doctor names each config error once, with its code and its own position", async () => {
  const root = tree(INVALID);
  try {
    const first = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME], first.io), 1);
    assert.deepEqual(first.errors, []);
    const text = first.logs.join("\n");
    assert.match(text, /mizzen\.yml:3:1\s+config\.unknown-key\s+Unknown key `titel`\./, "the unknown key is at its line");
    assert.match(text, /mizzen\.yml:5:12\s+config\.invalid\s+`redirects\["\/old\/"\]`/, "the redirect value is at its line");
    assert.equal(text.match(/config\.unknown-key/g)?.length, 1, "the unknown key is reported once");
    assert.equal(text.match(/redirects\["\/old\/"\]/g)?.length, 1, "the redirect value is reported once");
    assert.ok(text.includes("help:"), "every config finding is actionable");

    const again = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME], again.io), 1);
    assert.deepEqual(again.logs, first.logs, "two runs report the same bytes");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("doctor's JSON carries the same code, file, line, and column", async () => {
  const root = tree(INVALID);
  try {
    const result = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], result.io), 1);
    const report = JSON.parse(result.logs.join("\n")) as {
      version: number;
      diagnostics: {
        id: string;
        severity: string;
        message: string;
        help?: string;
        pos?: { file: string; line: number; column: number };
      }[];
    };
    assert.equal(report.version, 1);
    const unknown = report.diagnostics.find((finding) => finding.id === "config.unknown-key");
    assert.equal(unknown?.severity, "error");
    assert.deepEqual(unknown?.pos, { file: "mizzen.yml", line: 3, column: 1, endLine: 3, endColumn: 5 });
    assert.equal(typeof unknown?.help, "string");
    const redirect = report.diagnostics.find((finding) => finding.id === "config.invalid");
    assert.match(redirect?.message ?? "", /redirects\["\/old\/"\]/);
    assert.deepEqual(redirect?.pos, { file: "mizzen.yml", line: 5, column: 12, endLine: 5, endColumn: 18 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
