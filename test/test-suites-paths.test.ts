/**
 * The Test Architecture's path discipline: a test reaches a fixture by its own location, not the runner's working
 * directory, and turns a URL into a filesystem path with `fileURLToPath`, not `URL.pathname`.
 *
 * `npm test` may run from any directory, so a test that joins `process.cwd()` with a repo path breaks the moment it is
 * run from elsewhere. A `URL.pathname` keeps percent-encoding, so a checkout under a folder with a space or a non-ASCII
 * character gives a path that does not exist. Both are the "internal path" coupling the epic reduces; this test fails
 * when one comes back.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TEST_ROOT = fileURLToPath(new URL(".", import.meta.url));

/** Every `.ts` file under `test/`, relative to it, sorted. */
function sourceFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) found.push(path);
    }
  };
  walk(TEST_ROOT, "");
  return found.sort();
}

/** The lines of a test file, so a finding names the line rather than the file. */
function lines(file: string): string[] {
  return readFileSync(join(TEST_ROOT, file), "utf8").split("\n");
}

test("no test builds a repository path from the working directory", () => {
  const allowed = new Set([
    // These compare a value the engine derived from the working directory with the working directory itself, which is
    // exactly what they assert about the engine, not a fixture they read.
    "output-page-agent.test.ts",
    "output-context-pack.test.ts",
    "output-trust.test.ts",
    "output-drift-report.test.ts",
    "output-examples-report.test.ts",
    "coverage-cli-parse.test.ts",
    "config-load.test.ts",
    "output-feed.test.ts",
    "drift-git-age.test.ts",
    "example-run.test.ts",
    "run-node.test.ts",
  ]);
  const bad: string[] = [];
  for (const file of sourceFiles()) {
    // This checker names the pattern in a comment, so it is not a caller.
    if (file === "test-suites-paths.test.ts") continue;
    const base = file.slice(file.lastIndexOf("/") + 1);
    if (allowed.has(base)) continue;
    lines(file).forEach((line, index) => {
      // A path built as `join(process.cwd(), "src/..." | "fixtures/..." | "test/...")` is the coupling this forbids.
      if (/join\(\s*process\.cwd\(\)\s*,\s*"(?:src|fixtures|test|docs|schema)\//.test(line)) {
        bad.push(`${file}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(bad, [], "a test reaches a repo file by its own location, not the working directory");
});

test("no test turns a fixture URL into a path with URL.pathname", () => {
  const bad: string[] = [];
  for (const file of sourceFiles()) {
    if (file === "test-suites-paths.test.ts") continue;
    lines(file).forEach((line, index) => {
      // `new URL("...", import.meta.url).pathname` keeps percent-encoding, so a checkout under "My Docs" fails.
      if (/new URL\([^)]*import\.meta\.url[^)]*\)\.pathname/.test(line)) {
        bad.push(`${file}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(bad, [], "a fixture URL becomes a path through fileURLToPath");
});

test("the shared support module exposes the package root and both fixture roots", () => {
  // The support module itself must resolve the three roots without the working directory.
  const text = readFileSync(join(TEST_ROOT, "support/paths.ts"), "utf8");
  for (const name of ["PACKAGE", "FIXTURES", "TEST_FIXTURES"]) {
    assert.match(text, new RegExp(`export const ${name}\\b`), `support/paths.ts exports ${name}`);
  }
  assert.match(text, /fileURLToPath\(new URL\("\.\.\/\.\.\/", import\.meta\.url\)\)/, "PACKAGE is the folder above test/");
  assert.match(text, /fileURLToPath\(new URL\("\.\.\/\.\.\/fixtures\/", import\.meta\.url\)\)/, "FIXTURES is the repo fixtures");
  assert.match(text, /fileURLToPath\(new URL\("\.\.\/fixtures\/", import\.meta\.url\)\)/, "TEST_FIXTURES is the test fixtures");
});
