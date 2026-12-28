import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Heading, Page, Site, SiteConfig } from "../src/contracts/index.ts";
import type { OutputContext, OutputFile } from "../src/contracts/output.ts";
import { dataKeyOf } from "../src/outputs/cache-key.ts";
import { driftPagesOf, driftReport, driftReportOf } from "../src/outputs/drift-report.ts";
import { trust, trustPagesOf, trustReport } from "../src/outputs/trust.ts";

const POS = { file: "guide/install.md", line: 1, column: 1, endLine: 1, endColumn: 1 };

function config(overrides: Partial<SiteConfig> = {}): SiteConfig {
  return {
    title: "Example",
    base: "",
    lang: "en",
    dir: "ltr",
    languages: [],
    source: ".",
    include: [],
    exclude: [],
    navigation: "_data/navigation.yml",
    collections: {},
    feeds: {},
    defaults: [],
    theme: { options: {} },
    search: {},
    redirects: {},
    outputs: {},
    ...overrides,
  };
}

function page(url: string, markdown = "# Page\n", file = POS.file): Page {
  return {
    url,
    source: { ...POS, file },
    frontMatter: {},
    title: url,
    lang: "en",
    dir: "ltr",
    toc: { min: 2, max: 3 },
    headings: [] as Heading[],
    html: "",
    markdown,
    kind: "doc",
  };
}

function site(pages: readonly Page[], data: Record<string, unknown> = {}): Site {
  return { config: config(), pages, nav: {}, collections: {}, data };
}

const ctx: OutputContext = {
  renderPage: () => Promise.reject(new Error("the output never renders a page")),
  report: () => {},
};

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function tree(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "output-precompute-"));
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  return root;
}

function source(): string {
  return ["// helpers", "export function buildDocs() {", "  return 1;", "}"].join("\n");
}

function shiftedSource(): string {
  return `${"\n".repeat(19)}export function buildDocs() {}\n`;
}

async function withEnv<T>(values: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

test("drift output reuses the precomputed report and writes the same bytes", async () => {
  const root = tree({ "src/app.ts": source() });
  try {
    const pages = [
      page("/guide/moved/", "See `/src/app.ts:20`.\n", "guide/moved.md"),
      page("/guide/missing/", "See `/src/gone.ts:4`.\n", "guide/missing.md"),
    ];
    const model = site(pages);
    const precomputed = await driftPagesOf(model, { root });
    const cached = await driftReportOf(model, { root });
    assert.equal(cached.pages, precomputed, "precomputed findings are the cached report's pages");
    assert.equal(await driftReportOf(model, { root }), cached, "same inputs reuse one report object");

    await withEnv({ MIZZEN_SITE_ROOT: root }, async () => {
      const fromModel = await driftReport.run(model, ctx);
      const fromFresh = await driftReport.run(site([...pages]), ctx);
      assert.equal(String(fromModel[0]?.contents), String(fromFresh[0]?.contents));
      assert.deepEqual(JSON.parse(String(fromModel[0]?.contents)), cached);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("drift cache keys follow root and changed site data", async () => {
  const cleanRoot = tree({ "src/app.ts": shiftedSource() });
  const movedRoot = tree({ "src/app.ts": source() });
  try {
    const data: Record<string, unknown> = {};
    const model = site([page("/a/", "See `/src/app.ts:20`.\n", "a.md")], data);
    const first = await driftReportOf(model, { root: movedRoot });
    assert.equal(first.pages["/a/"]?.[0]?.kind, "drift.moved-symbol");

    const otherRoot = await driftReportOf(model, { root: cleanRoot });
    assert.notEqual(otherRoot, first, "another root is never served the first root's report");
    assert.deepEqual(otherRoot.pages, {});
    assert.equal(await driftReportOf(model, { root: movedRoot }), first, "the original root still reuses its report");

    data.drift = { "/a/": [{ kind: "site.own", reference: "src/app.ts:2", severity: "info" }] };
    const overridden = await driftReportOf(model, { root: movedRoot });
    assert.notEqual(overridden, first, "changed site.data.drift invalidates the cached report");
    assert.deepEqual(overridden.pages, {
      "/a/": [{ kind: "site.own", reference: "src/app.ts:2", severity: "info" }],
    });

    const explicit = await driftReportOf(model, { root: movedRoot, data: { "/a/": [] } });
    assert.notEqual(explicit, overridden, "options.data is part of the cache key");
    assert.deepEqual(explicit.pages, {});
  } finally {
    rmSync(cleanRoot, { recursive: true, force: true });
    rmSync(movedRoot, { recursive: true, force: true });
  }
});

test("trust output reuses precomputed entries and writes the same bytes", async () => {
  const root = tree();
  try {
    const asOf = "2026-10-10T00:00:00.000Z";
    const html: Record<string, string> = {
      "/a/": "<!doctype html><p>a</p>",
      "/b/": "<!doctype html><p>b</p>",
    };
    const pages = [
      page("/a/", "See `/src/gone.ts:1`.\n", "a.md"),
      page("/b/", "# B\n", "b.md"),
    ];
    const data: Record<string, unknown> = {
      examples: { "/a/": { passed: 1, failed: 0 } },
      reviewers: { "/a/": { date: "2026-10-01T00:00:00.000Z", author: "Ada" } },
    };
    const model = site(pages, data);
    const precomputed = await trustPagesOf(model, { root, asOf });
    assert.equal(await trustPagesOf(model, { root, asOf }), precomputed, "same inputs reuse one trust page map");

    const fresh = await trustReport(site([...pages], data), { root, asOf, html });
    await withEnv({ MIZZEN_SITE_ROOT: root, SOURCE_DATE_EPOCH: String(Date.parse(asOf) / 1000) }, async () => {
      const files = await trust.run(model, {
        renderPage: async (entry) => html[entry.url] ?? "",
        report: () => {},
      });
      assert.equal(files.length, 1);
      assert.equal(String(files[0]?.contents), String(fresh[0]?.contents));
      const body = JSON.parse(String(files[0]?.contents)) as { pages: unknown };
      assert.deepEqual(body.pages, precomputed.pages);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("trust cache keys follow root, asOf, and changed site data", async () => {
  const missingRoot = tree();
  const presentRoot = tree({ "src/gone.txt": "one line\n" });
  try {
    const asOf = "2026-10-10T00:00:00.000Z";
    const data: Record<string, unknown> = {
      reviewers: { "/a/": { date: "2026-10-01T00:00:00.000Z", author: "Ada" } },
    };
    const model = site([page("/a/", "See `/src/gone.txt:1`.\n", "a.md")], data);
    const first = await trustPagesOf(model, { root: missingRoot, asOf });
    assert.equal(first.pages["/a/"]?.factors[1]?.code, "drift.findings");

    const otherAsOf = await trustPagesOf(model, { root: missingRoot, asOf: "2026-09-01T00:00:00.000Z" });
    assert.notEqual(otherAsOf, first, "a different asOf is recomputed");
    assert.notEqual(otherAsOf.pages["/a/"]?.factors[2]?.code, first.pages["/a/"]?.factors[2]?.code);

    const otherRoot = await trustPagesOf(model, { root: presentRoot, asOf });
    assert.notEqual(otherRoot, first, "a different root is recomputed");
    assert.equal(otherRoot.pages["/a/"]?.factors[1]?.code, "drift.clean");

    data.reviewers = { "/a/": { date: "2026-10-05T00:00:00.000Z", author: "Grace" } };
    const otherReviewers = await trustPagesOf(model, { root: missingRoot, asOf });
    assert.notEqual(otherReviewers, first, "changed site.data.reviewers is recomputed");
    assert.equal(otherReviewers.pages["/a/"]?.lastReviewer, "Grace");
    assert.equal(otherReviewers.pages["/a/"]?.provenance.review.source, "inline");

    data.drift = { "/a/": 0 };
    const otherDrift = await trustPagesOf(model, { root: missingRoot, asOf });
    assert.notEqual(otherDrift, otherReviewers, "changed site.data.drift is recomputed");
    assert.equal(otherDrift.pages["/a/"]?.provenance.drift.source, "inline");
    assert.equal(otherDrift.pages["/a/"]?.factors[1]?.code, "drift.clean");

    data.examples = { "/a/": { passed: 1, failed: 1 } };
    const otherExamples = await trustPagesOf(model, { root: missingRoot, asOf });
    assert.notEqual(otherExamples, otherDrift, "changed site.data.examples is recomputed");
    assert.equal(otherExamples.pages["/a/"]?.factors[0]?.code, "examples.failed");

    data.trust = { "/a/": { level: "own-value" } };
    const withTrustData = await trustPagesOf(model, { root: missingRoot, asOf });
    assert.equal(withTrustData, otherExamples, "site.data.trust is not an input to the computed trust report");
    assert.notEqual(withTrustData.pages["/a/"]?.level, "own-value");
  } finally {
    rmSync(missingRoot, { recursive: true, force: true });
    rmSync(presentRoot, { recursive: true, force: true });
  }
});

test("dataKeyOf keeps nested values JSON.stringify drops distinct", () => {
  assert.notEqual(dataKeyOf({}), dataKeyOf({ "/a/": undefined }));
  assert.notEqual(dataKeyOf({ "/a/": undefined }), dataKeyOf({ "/a/": () => 1 }));
  assert.notEqual(dataKeyOf([1, undefined]), dataKeyOf([1, null]));
  assert.notEqual(dataKeyOf({ s: Symbol("x") }), dataKeyOf({ s: Symbol("x") }));
  assert.equal(dataKeyOf({ a: [1, "x", { b: undefined }] }), dataKeyOf({ a: [1, "x", { b: undefined }] }));
});

test("trust cache distinguishes a nested undefined drift override from an empty one", async () => {
  const model = site([page("/a/")], {});
  const empty = await trustPagesOf(model, { drift: {} });
  const nested = await trustPagesOf(model, { drift: { "/a/": undefined } });
  assert.notEqual(nested, empty);
  assert.notEqual(nested.pages["/a/"]?.provenance.drift.source, empty.pages["/a/"]?.provenance.drift.source);
});

test("trust output uses build rendered HTML hashes and falls back when a page has none", async () => {
  const root = tree();
  const asOf = "2026-01-01T00:00:00.000Z";
  try {
    const model = site([page("/a/"), page("/b/", "# B\n", "b.md")]);
    const html: Record<string, string> = {
      "/a/": "<!doctype html><html><body>a</body></html>",
      "/b/": "<!doctype html><html><body>b</body></html>",
    };
    const hashes = Object.fromEntries(Object.entries(html).map(([url, document]) => [url, sha256(document)]));
    const fresh: OutputFile = (await trustReport(model, { root, asOf, html }))[0]!;
    await withEnv({ MIZZEN_SITE_ROOT: root, SOURCE_DATE_EPOCH: String(Date.parse(asOf) / 1000) }, async () => {
      let calls = 0;
      const withAllHashes = await trust.run(model, {
        renderPage: async () => {
          calls += 1;
          throw new Error("renderPage must not be called when every hash is known");
        },
        build: { root, workers: 1, renderedHtmlHashes: hashes },
        report: () => {},
      });
      assert.equal(calls, 0);
      assert.equal(String(withAllHashes[0]?.contents), String(fresh.contents));

      const rendered: string[] = [];
      const partial = await trust.run(model, {
        renderPage: async (entry) => {
          calls += 1;
          rendered.push(entry.url);
          return html[entry.url]!;
        },
        build: { root, workers: 1, renderedHtmlHashes: { "/a/": hashes["/a/"]! } },
        report: () => {},
      });
      assert.deepEqual(rendered, ["/b/"], "only the page with no hash is rendered");
      assert.equal(String(partial[0]?.contents), String(fresh.contents));

      const renderedAll: string[] = [];
      const plain = await trust.run(model, {
        renderPage: async (entry) => {
          renderedAll.push(entry.url);
          return html[entry.url]!;
        },
        report: () => {},
      });
      assert.deepEqual(renderedAll, ["/a/", "/b/"], "without hashes the output renders every doc page");
      assert.equal(String(plain[0]?.contents), String(fresh.contents));
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
