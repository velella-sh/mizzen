// acc-0213-index-efficiency-2: a build makes one provider-neutral index, Pagefind reads it, the next build reads the
// stored index as its previous one, and the report says exactly what the next provider sync would send. Two cold
// builds over the same input write the same bytes; a changed page is one updated document; an unchanged document set
// reuses the Pagefind files already written for it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Diagnostic } from "../src/contracts/index.ts";
import type { OutputContext } from "../src/contracts/output.ts";
import { buildModel } from "../src/model/build.ts";
import { build } from "../src/pipeline/build.ts";
import { pagefindFactsOf } from "../src/outputs/search-index.ts";
import { syncSearch, type SearchRequest, type SearchResponse } from "../src/outputs/search-sync.ts";
import { search } from "../src/outputs/search.ts";
import { readSearchIndex, SEARCH_INDEX_PATH } from "../src/search-efficiency/report.ts";
import { readPagefindCache, writePagefindCache } from "../src/search-efficiency/pagefind-cache.ts";

function tree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const THEME = {
  "src/index.ts": 'export const theme = { name: "efficiency", folders: ["layouts"] };\n',
  "layouts/doc.ts":
    'export default (p: any) => `<html><head><title>${p.page.title}</title></head><body>${p.page.html}</body></html>`;\n',
};

/** A two-page site whose body text is what Pagefind and a provider index. */
function site(parent: string): { root: string; theme: string; out: string } {
  const theme = join(parent, "theme");
  tree(theme, THEME);
  const root = join(parent, "site");
  tree(root, {
    "mizzen.yml": "title: Efficiency\nurl: https://example.org\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n",
    "index.md": "---\ntitle: Home\n---\n\nWelcome to the efficiency site. Reports when a rule is missing.\n",
    "guide/install.md": "---\ntitle: Install\n---\n\nInstall the package and build the site.\n",
  });
  return { root, theme, out: join(parent, "out") };
}

/** Removes the whole-build cache so the next build runs its outputs stage again. */
function cold(root: string): void {
  rmSync(join(root, ".mizzen/cache"), { recursive: true, force: true });
}

test("two cold builds write the same report and index, and the second sees the first as previous", async () => {
  const parent = mkdtempSync(join(tmpdir(), "index-efficiency-build-"));
  try {
    const { root, theme, out } = site(parent);
    const first = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, diagnose: true });
    assert.deepEqual(first.diagnostics.filter((entry) => entry.severity === "error"), []);
    const report = first.search!;
    assert.equal(report.version, 1);
    assert.equal(report.index.documents, 2);
    assert.equal(report.pagefind.mode, "records");
    assert.equal(report.pagefind.records, 2);
    assert.equal(report.previous, null);
    assert.equal(report.change, null);

    const storedPath = join(root, SEARCH_INDEX_PATH);
    assert.ok(existsSync(storedPath), "the build stores its index for the next sync");
    const stored = readSearchIndex(JSON.parse(readFileSync(storedPath, "utf8")));
    assert.deepEqual(stored.problems, []);
    assert.equal(stored.index?.digest, report.index.digest);
    assert.equal(stored.index?.documents.length, 2);

    // A second cold build over the same input: the stored index is the previous one, and nothing changed.
    cold(root);
    const second = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, diagnose: true });
    assert.deepEqual(second.search?.index, first.search?.index, "the same documents give the same digest");
    assert.deepEqual(second.search?.previous, { digest: report.index.digest, documents: 2 });
    assert.deepEqual(second.search?.change, { added: 0, updated: 0, deleted: 0, unchanged: 2 });
    assert.deepEqual(second.diagnostics.filter((entry) => entry.severity === "error"), []);

    // A changed page is one updated document and one unchanged one.
    writeFileSync(
      join(root, "guide/install.md"),
      "---\ntitle: Install\n---\n\nInstall the package, build the site, and sync the index.\n",
    );
    cold(root);
    const third = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, diagnose: true });
    assert.deepEqual(third.search?.change, { added: 0, updated: 1, deleted: 0, unchanged: 1 });
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("an unreadable previous index is a warning at its own file, and the build replaces it", async () => {
  const parent = mkdtempSync(join(tmpdir(), "index-efficiency-previous-"));
  try {
    const { root, theme, out } = site(parent);
    mkdirSync(join(root, ".mizzen"), { recursive: true });
    writeFileSync(join(root, SEARCH_INDEX_PATH), "{ not json\n");
    const result = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, diagnose: true });
    const warning = result.diagnostics.find((entry) => entry.id === "search-efficiency.previous-invalid");
    assert.ok(warning, "the unreadable index is reported");
    assert.equal(warning!.severity, "warning");
    assert.equal(warning!.pos?.file, SEARCH_INDEX_PATH);
    assert.equal(warning!.pos?.line, 1);
    assert.equal(result.search?.previous, null);
    assert.deepEqual(readSearchIndex(JSON.parse(readFileSync(join(root, SEARCH_INDEX_PATH), "utf8"))).problems, []);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("Pagefind reuses the files it wrote for the same documents, with the same bytes", async () => {
  const parent = mkdtempSync(join(tmpdir(), "index-efficiency-pagefind-"));
  try {
    const { root } = site(parent);
    const cacheDir = join(parent, "cache");
    mkdirSync(cacheDir, { recursive: true });
    const { site: model } = await buildModel(root);
    const reports: Diagnostic[] = [];
    const ctx: OutputContext = {
      renderPage: () => Promise.reject(new Error("the search output must not render pages")),
      build: { root, workers: 1, cacheDir },
      report: (diagnostic) => reports.push(diagnostic),
    };

    const first = await search.run(model, ctx);
    assert.deepEqual(reports, []);
    assert.deepEqual(pagefindFactsOf(model), { records: 2, reused: false });

    const second = await search.run(model, ctx);
    assert.deepEqual(reports, []);
    assert.deepEqual(pagefindFactsOf(model), { records: 2, reused: true }, "the second run reads the cached files");
    assert.deepEqual(
      second.map((file) => [file.path, Buffer.from(file.contents).toString("base64")]),
      first.map((file) => [file.path, Buffer.from(file.contents).toString("base64")]),
      "the reused index is byte-identical",
    );
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a parallel output worker returns Pagefind facts to the main build report", async () => {
  const parent = mkdtempSync(join(tmpdir(), "index-efficiency-parallel-"));
  try {
    const theme = join(parent, "theme");
    tree(theme, THEME);
    const root = join(parent, "site");
    tree(root, {
      "mizzen.yml": "title: Efficiency\nurl: https://example.org\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n",
      "index.md": `---\ntitle: Home\n---\n\n${"Long page body for the worker threshold. ".repeat(2500)}\n`,
      "guide/install.md": "---\ntitle: Install\n---\n\nInstall the package and build the site.\n",
      "note.txt": "first version\n",
    });
    const out = join(parent, "out");
    const cacheDir = join(parent, "cache");
    const options = { root, out, themeRoot: theme, defaultLayout: "doc", cache: true, cacheDir, diagnose: true, workers: 2 };
    const first = await build(options);
    assert.deepEqual(first.diagnostics.filter((entry) => entry.severity === "error"), []);
    assert.equal(first.timings?.workers?.count, 2, "the site crossed the output worker threshold");
    assert.deepEqual(first.search?.pagefind, { mode: "records", records: 2, reused: false });

    writeFileSync(join(root, "note.txt"), "changed asset bytes force the whole-build cache to miss\n");
    const second = await build(options);
    assert.deepEqual(second.diagnostics.filter((entry) => entry.severity === "error"), []);
    assert.notEqual(second.timings, undefined, "the second build ran, rather than restoring the whole-build cache");
    assert.equal(second.timings?.workers, undefined, "an all-cached render needs no render pool");
    assert.deepEqual(second.search?.pagefind, { mode: "records", records: 2, reused: true }, "the reused Pagefind facts cross the worker boundary");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the Pagefind cache misses on an absent, malformed, or escaping entry and round-trips a real one", async () => {
  const parent = mkdtempSync(join(tmpdir(), "index-efficiency-cache-"));
  try {
    const digest = "d".repeat(64);
    assert.equal(await readPagefindCache(parent, "not-a-digest"), undefined, "a bad key is a miss");
    assert.equal(await readPagefindCache(parent, digest), undefined, "an absent entry is a miss");

    await writePagefindCache(parent, "not-a-digest", [{ path: "a.js", contents: "a" }]);
    assert.equal(await readPagefindCache(parent, digest), undefined, "a write with a bad key writes nothing");

    await writePagefindCache(parent, digest, [{ path: "../escape.js", contents: "escape" }]);
    assert.equal(await readPagefindCache(parent, digest), undefined, "an escaping path writes nothing");
    await writePagefindCache(parent, digest, [{ path: "a\tb.js", contents: "control" }]);
    assert.equal(await readPagefindCache(parent, digest), undefined, "a control-character path writes nothing");

    const files = [
      { path: "pagefind.js", contents: "runtime" },
      { path: "index/a.pf_index", contents: new Uint8Array([1, 2, 3]) },
    ] as const;
    await writePagefindCache(parent, digest, files);
    const read = await readPagefindCache(parent, digest);
    const expectedFiles = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    assert.deepEqual(
      read?.map((file) => [file.path, Buffer.from(file.contents).toString("base64")]),
      expectedFiles.map((file) => [file.path, Buffer.from(file.contents).toString("base64")]),
    );
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("a sync sends every document once and no write when the stored index is its previous one", async () => {
  const parent = mkdtempSync(join(tmpdir(), "index-efficiency-sync-"));
  try {
    const { root, theme, out } = site(parent);
    const result = await build({ root, out, themeRoot: theme, defaultLayout: "doc", cache: true, diagnose: true });
    const stored = readSearchIndex(JSON.parse(readFileSync(join(root, SEARCH_INDEX_PATH), "utf8"))).index!;

    const requests: SearchRequest[] = [];
    const transport = async (request: SearchRequest): Promise<SearchResponse> => {
      requests.push(request);
      if (request.url.endsWith("/query")) return { status: 200, body: JSON.stringify({ nbHits: 1 }) };
      return { status: 200, body: "{}" };
    };
    const target = {
      provider: "algolia" as const,
      endpoint: "https://example.test",
      application: "APP",
      index: "docs",
      audience: [],
      credential: "WRITE_KEY",
    };
    const credentials = { get: () => "secret" };

    const first = await syncSearch({
      index: stored,
      target,
      credentials,
      transport,
      query: "Home",
    });
    assert.equal(first.outcome, "verified");
    assert.equal(first.previousDigest, null);
    assert.deepEqual(first.counts, { added: 2, updated: 0, deleted: 0, unchanged: 0 });
    assert.equal(requests.filter((request) => request.url.endsWith("/batch")).length, 1, "a first sync writes the batch");

    requests.length = 0;
    const second = await syncSearch({
      index: stored,
      previous: stored,
      target,
      credentials,
      transport,
      query: "Home",
    });
    assert.equal(second.outcome, "verified");
    assert.equal(second.previousDigest, stored.digest);
    assert.deepEqual(second.counts, { added: 0, updated: 0, deleted: 0, unchanged: 2 });
    assert.equal(requests.filter((request) => request.url.endsWith("/batch")).length, 0, "a repeat sync writes nothing");
    assert.equal(requests.length, 1, "only the verification query runs");

    assert.equal(result.search?.index.digest, first.digest);
    assert.deepEqual(result.search?.change, null, "the first build had no previous index to compare");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
