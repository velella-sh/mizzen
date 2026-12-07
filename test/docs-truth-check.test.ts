/**
 * `mizzen check site` runs the documentation gate (#2093): a page that carries the generated tables passes, a stale
 * table fails at its header line with `docs-truth.stale-table`, and an unknown or unclosed marker is refused. Two runs
 * of the same site report the same bytes.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import { renderDocsTruthTable } from "../src/docs-truth/tables.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));

function capture(): { logs: string[]; errors: string[]; io: { log: (message: string) => void; error: (message: string) => void } } {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    errors,
    io: {
      log: (message: string) => logs.push(message),
      error: (message: string) => errors.push(message),
    },
  };
}

/** A page with both generated tables; `stale` changes one generated sentence to make the theme-contract table stale. */
function page(stale: boolean): string {
  const themeContract = renderDocsTruthTable("theme-contract").replace(
    "The first numbered theme surface.",
    stale ? "A stale sentence." : "The first numbered theme surface.",
  );
  return `---
title: Theme contract
---

<!-- docs-truth:theme-contract:start -->
${themeContract}
<!-- docs-truth:theme-contract:end -->

<!-- docs-truth:version:start -->
${renderDocsTruthTable("version")}
<!-- docs-truth:version:end -->
`;
}

/** A temporary site holding one page and the config `check` needs. */
function site(text: string): string {
  const root = mkdtempSync(join(tmpdir(), "docs-truth-"));
  writeFileSync(
    join(root, "mizzen.yml"),
    'title: Docs truth\nurl: https://example.com\ndefaults:\n  - path: ""\n    values:\n      layout: doc\n',
  );
  writeFileSync(join(root, "theme-contract.md"), text);
  return root;
}

test("a generated page passes check, and two runs write the same bytes", async () => {
  const root = site(page(false));
  try {
    const first = capture();
    assert.equal(await main(["check", root, "--theme", THEME], first.io), 0, first.errors.join("\n"));
    assert.doesNotMatch(first.logs.join("\n"), /docs-truth/);
    const second = capture();
    assert.equal(await main(["check", root, "--theme", THEME], second.io), 0, second.errors.join("\n"));
    assert.equal(second.logs.join("\n"), first.logs.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a stale table fails at its header line, and two runs report the same finding", async () => {
  const text = page(true);
  const root = site(text);
  try {
    const header = text.split("\n").findIndex((line) => line.startsWith("| Contract version |")) + 1;
    const first = capture();
    assert.equal(await main(["check", root, "--theme", THEME], first.io), 1);
    const report = first.logs.join("\n");
    assert.match(report, /docs-truth\.stale-table/);
    assert.match(report, new RegExp(`theme-contract\\.md:${header}:1`));
    const second = capture();
    assert.equal(await main(["check", root, "--theme", THEME], second.io), 1);
    assert.equal(second.logs.join("\n"), report);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unknown marker and an unclosed marker are refused", async () => {
  const unknown = site("---\ntitle: Page\n---\n<!-- docs-truth:other:start -->\n| x |\n<!-- docs-truth:other:end -->\n");
  const unclosed = site("---\ntitle: Page\n---\n<!-- docs-truth:version:start -->\n| Contract | Constant | Version |\n");
  try {
    const first = capture();
    assert.equal(await main(["check", unknown, "--theme", THEME], first.io), 1);
    assert.match(first.logs.join("\n"), /docs-truth\.unknown-table/);
    const second = capture();
    assert.equal(await main(["check", unclosed, "--theme", THEME], second.io), 1);
    assert.match(second.logs.join("\n"), /docs-truth\.unclosed-table/);
  } finally {
    rmSync(unknown, { recursive: true, force: true });
    rmSync(unclosed, { recursive: true, force: true });
  }
});

test("--format json carries the finding with its source position", async () => {
  const root = site(page(true));
  try {
    const captured = capture();
    assert.equal(await main(["check", root, "--theme", THEME, "--format", "json"], captured.io), 1);
    const report = JSON.parse(captured.logs.at(-1) ?? "{}") as {
      diagnostics: { id: string; pos?: { file: string; line: number } }[];
    };
    const found = report.diagnostics.find((entry) => entry.id === "docs-truth.stale-table");
    assert.ok(found);
    assert.equal(found.pos?.file, "theme-contract.md");
    assert.equal(typeof found.pos?.line, "number");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
