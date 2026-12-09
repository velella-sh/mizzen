/**
 * The release security and privacy check for 0.2.12: a public build contains no private page, record, or block canary in
 * any output — including the Markdown twin and `llms-full.txt`; a remote MCP bind without credentials is refused; a
 * search sync receipt never carries the write credential; and a provider answer with no citation is refused. Each check
 * prints a result line so the release evidence records one per requirement.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { askDocs } from "../src/knowledge/ask.ts";
import { syncSearch, type SearchCredentials, type SearchTarget } from "../src/outputs/search-sync.ts";
import { askFixture, fakeProvider } from "./agent-ops/ask-docs-fixture.ts";
import { withFakeHost, withSearchIndex, type FakeRequest } from "./search-runtime.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(ROOT, "bin/mizzen.ts");
const THEME = join(ROOT, "fixtures/compat-0.2/theme");
const SITE = join(ROOT, "fixtures/compat-0.2.4/site");
const PRIVATE = "PRIVATE-CANARY-2120";
const BLOCK = "BLOCK-CANARY-2120";
const RECORD = "RECORD-CANARY-2120";
const SECRET = "synthetic-write-key-2120";

function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function filesUnder(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(path);
    }
  };
  walk(root);
  return found;
}

function canaries(root: string, needles: readonly string[]): string[] {
  const hits: string[] = [];
  for (const file of filesUnder(root)) {
    const text = readFileSync(file).toString("utf8");
    for (const needle of needles) if (text.includes(needle)) hits.push(`${relative(root, file)} contains ${needle}`);
  }
  return hits;
}

test("a public build withholds a private page, record, and block from every output, including the twin and llms-full", () => {
  const parent = mkdtempSync(join(tmpdir(), "release-security-"));
  try {
    const site = join(parent, "site");
    tree(site, {
      "mizzen.yml": [
        "title: Security",
        "url: https://example.test",
        "collections:",
        "  notes:",
        "    source: _data/records.yml",
        "    permalink: /notes/{id}/",
        "    visibility: private",
        "",
      ].join("\n"),
      "index.md": `---\ntitle: Home\n---\n\n# Home\n\nPublic.\n\n:::private\n${BLOCK}\n:::\n`,
      "staff/plan.md": `---\ntitle: Plan\nvisibility: [staff]\n---\n\n# Plan\n\n${PRIVATE}\n`,
      "_data/records.yml": `- id: one\n  title: One\n  body: ${RECORD}\n`,
    });
    const out = join(parent, "out");
    const result = spawnSync(process.execPath, [BIN, "build", site, "--out", out, "--theme", THEME], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(out, "staff/plan/index.html")), false, "the private page was published");
    assert.equal(existsSync(join(out, "notes/one/index.html")), false, "the private record was published");
    // The private block is absent from HTML, the Markdown twin, and llms-full alike.
    assert.equal(readFileSync(join(out, "index.html"), "utf8").includes(BLOCK), false, "the private block reached the public HTML");
    assert.equal(readFileSync(join(out, "index.md"), "utf8").includes(BLOCK), false, "the private block reached the twin");
    assert.equal(readFileSync(join(out, "llms-full.txt"), "utf8").includes(BLOCK), false, "the private block reached llms-full");
    assert.deepEqual(canaries(out, [PRIVATE, RECORD]), []);
    console.log("security: private page, record, and block canaries absent from the public build");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a remote MCP bind without a credential file is refused before it listens", () => {
  const result = spawnSync(
    process.execPath,
    [BIN, "mcp", SITE, "--theme", THEME, "--bind", "0.0.0.0", "--port", "7398"],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Refusing to bind 0\.0\.0\.0/);
  console.log("security: an unauthenticated remote MCP bind is refused");
});

test("a search sync receipt records counts and a digest but never the write credential", async () => {
  const credentials: SearchCredentials = { get: () => SECRET };
  const target: SearchTarget = { provider: "algolia", endpoint: "https://example.test", application: "APPID", index: "docs", credential: "KEY" };
  const answer = (request: FakeRequest): { body: string } =>
    request.path === "/1/indexes/docs/query" ? { body: '{"nbHits":2}' } : { body: '{"taskID":1}' };
  await withSearchIndex(async (index) => {
    await withFakeHost(answer, async (endpoint) => {
      const receipt = await syncSearch({ index, target: { ...target, endpoint }, credentials });
      assert.notEqual(receipt.outcome, "failed");
      assert.equal(JSON.stringify(receipt).includes(SECRET), false);
      console.log(`security: ${receipt.outcome} receipt carries no write credential`);
    });
  });
});

test("a provider answer with no citation is refused, so untrusted output cannot become a claim", async () => {
  const fixture = await askFixture();
  try {
    const { provider } = fakeProvider(() => ({ text: `uncited-provider-canary-2120`, citations: [] }));
    const answer = await askDocs(fixture.index, provider, { query: "install command" });
    assert.equal(answer.status, "unknown");
    assert.equal(answer.reason, "unsupported-answer");
    assert.deepEqual(answer.citations, []);
    assert.equal(answer.answer.includes("uncited-provider-canary-2120"), false);
    console.log("security: an uncited provider answer is refused as unsupported");
  } finally {
    fixture.cleanup();
  }
});
