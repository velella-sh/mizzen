/**
 * `mizzen check site` reads the documentation acceptance (#2186): a site whose declared blocks all pass is clean, a
 * failing proving test is an error at the fence's own line, and two runs report the same bytes. The manifest and the
 * report are both closed version 1 documents, so a malformed one is refused rather than guessed.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import { serializeDocsAcceptanceReport } from "../src/docs-acceptance/manifest.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));

function capture() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, io: { log: (message: string) => logs.push(message), error: (message: string) => errors.push(message) } };
}

/** A guide page with two `test` fences and a config `check` needs. */
const GUIDE = `---
title: Guide
---

# Guide

\`\`\`sh test
echo one
\`\`\`

\`\`\`sh test
echo two
\`\`\`
`;

/** A temporary site holding the guide, a manifest, and optionally a report. */
function site(options: { readonly manifest?: unknown; readonly report?: unknown }): string {
  const root = mkdtempSync(join(tmpdir(), "docs-acceptance-"));
  writeFileSync(
    join(root, "mizzen.yml"),
    'title: Acceptance\nurl: https://example.com\ndefaults:\n  - path: ""\n    values:\n      layout: doc\n',
  );
  writeFileSync(join(root, "guide.md"), GUIDE);
  if (options.manifest !== undefined) writeFileSync(join(root, "docs-acceptance.json"), `${JSON.stringify(options.manifest, null, 2)}\n`);
  if (options.report !== undefined) {
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    writeFileSync(join(root, ".mizzen", "docs-acceptance.json"), serializeDocsAcceptanceReport(options.report as never));
  }
  return root;
}

const MANIFEST = {
  version: 1,
  checks: [
    { page: "guide.md", id: "example-1", test: "test/docs-command-check/acceptance.test.ts" },
    { page: "guide.md", id: "example-2", test: "test/docs-command-check/baseline.test.ts" },
  ],
};

const PASSING = {
  version: 1,
  checks: [
    { page: "guide.md", id: "example-1", test: "test/docs-command-check/acceptance.test.ts", state: "passed" },
    { page: "guide.md", id: "example-2", test: "test/docs-command-check/baseline.test.ts", state: "passed" },
  ],
};

test("a site whose declared blocks all pass is clean, and two runs report the same bytes", async () => {
  const root = site({ manifest: MANIFEST, report: PASSING });
  try {
    const first = capture();
    assert.equal(await main(["check", root, "--theme", THEME], first.io), 0, first.errors.join("\n"));
    assert.doesNotMatch(first.logs.join("\n"), /docs-acceptance/);
    const second = capture();
    assert.equal(await main(["check", root, "--theme", THEME], second.io), 0, second.errors.join("\n"));
    assert.equal(second.logs.join("\n"), first.logs.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failing check is an error at the fence's line, and two runs report the same finding", async () => {
  const report = {
    version: 1,
    checks: [
      { page: "guide.md", id: "example-1", test: "test/docs-command-check/acceptance.test.ts", state: "failed", detail: "exit code 1" },
      { page: "guide.md", id: "example-2", test: "test/docs-command-check/baseline.test.ts", state: "passed" },
    ],
  };
  const root = site({ manifest: MANIFEST, report });
  try {
    // example-1's fence starts at line 7 of the guide.
    const first = capture();
    assert.equal(await main(["check", root, "--theme", THEME], first.io), 1);
    const text = first.logs.join("\n");
    assert.match(text, /docs-acceptance\.failed/);
    assert.match(text, /guide\.md:7:1/);
    const second = capture();
    assert.equal(await main(["check", root, "--theme", THEME], second.io), 1);
    assert.equal(second.logs.join("\n"), text);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a manifest with no report is an info finding, so the site still builds", async () => {
  const root = site({ manifest: MANIFEST });
  try {
    const captured = capture();
    assert.equal(await main(["check", root, "--theme", THEME], captured.io), 0, captured.errors.join("\n"));
    assert.match(captured.logs.join("\n"), /docs-acceptance\.no-report/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a malformed manifest is an error, so a broken declaration fails the check", async () => {
  const root = site({ manifest: { version: 2, checks: [] } });
  try {
    const captured = capture();
    assert.equal(await main(["check", root, "--theme", THEME], captured.io), 1);
    assert.match(captured.logs.join("\n"), /docs-acceptance\.version/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
