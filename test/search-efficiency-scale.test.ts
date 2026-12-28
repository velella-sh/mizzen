import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Collection, DataRecord, Page, Site, SiteConfig } from "../src/contracts/index.ts";
import type { OutputContext, OutputFile } from "../src/contracts/output.ts";
import { canonicalJson, sha256 } from "../src/data/lock.ts";
import { searchFacets } from "../src/outputs/search-facets.ts";
import { pagefindFactsOf } from "../src/outputs/search-index.ts";
import { search } from "../src/outputs/search.ts";
import { writePagefindCache } from "../src/search-efficiency/pagefind-cache.ts";
import { loadRuntime, urlsOf } from "./search-runtime.ts";

const pos = { file: "_templates/item.md", line: 1, column: 1, endLine: 1, endColumn: 1 };
const recordPos = { file: "_data/items.yml", startLine: 3, startColumn: 1, endLine: 7, endColumn: 1 };

function config(overrides: Partial<SiteConfig> = {}): SiteConfig {
  return {
    title: "Search Scale",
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

function docPage(url: string, title: string, html: string): Page {
  return {
    url,
    source: { ...pos, file: "index.md" },
    frontMatter: {},
    title,
    lang: "en",
    dir: "ltr",
    toc: { min: 2, max: 3 },
    headings: [],
    html,
    markdown: "",
    kind: "doc",
  };
}

const noRender: OutputContext = { renderPage: () => Promise.reject(new Error("no render")), report: () => {} };

test("the Pagefind cache digest is the canonical JSON digest of its documents", async () => {
  const root = await mkdtemp(join(tmpdir(), "mizzen-search-digest-"));
  try {
    const page = docPage("/rules/rule-a/", "Rule A", "<h1>Rule A</h1>");
    const model: Site = {
      config: config(),
      pages: [page],
      nav: {},
      collections: {},
      data: {},
    };
    const content =
      '<!DOCTYPE html><html lang="en" dir="ltr"><head>' +
      '<meta data-pagefind-meta="title[content]" content="Rule A">' +
      '<meta data-pagefind-filter="section[content]" content="rules"></head>' +
      "<body><article data-pagefind-body><h1>Rule A</h1></article></body></html>";
    const digest = sha256(canonicalJson({ version: 1, documents: [{ url: page.url, content }] }));
    await writePagefindCache(root, digest, [
      { path: "pagefind.js", contents: "cached runtime" },
      { path: "index/part.pf", contents: new Uint8Array([1, 2, 3]) },
    ]);
    const reports: unknown[] = [];
    const files = await search.run(model, {
      renderPage: () => Promise.reject(new Error("no render")),
      build: { root, workers: 1, cacheDir: root },
      report: (diagnostic) => void reports.push(diagnostic),
    });
    assert.deepEqual(reports, []);
    assert.deepEqual(pagefindFactsOf(model), { records: 1, reused: true });
    assert.deepEqual(
      files.map((file) => [file.path, typeof file.contents === "string" ? file.contents : Buffer.from(file.contents).toString()]),
      [
        ["pagefind/index/part.pf", "\x01\x02\x03"],
        ["pagefind/pagefind.js", "cached runtime"],
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function largeSite(perCollection: number): Site {
  const entries: Record<string, { source: string; template: string; permalink: string; dates: string[]; search: { filters: string[]; meta: string[]; sort: string[] } }> = {
    components: {
      source: "_data/items.yml",
      template: "_templates/item.md",
      permalink: "/components/{id}/",
      dates: ["released"],
      search: { filters: ["status", "tags"], meta: ["title", "released"], sort: ["rank", "released"] },
    },
    releases: {
      source: "_data/items.yml",
      template: "_templates/item.md",
      permalink: "/releases/{id}/",
      dates: ["released"],
      search: { filters: ["status", "tags"], meta: ["title", "released"], sort: ["rank", "released"] },
    },
  };
  const collections: Record<string, Collection> = {};
  const pages: Page[] = [];
  let nextIndex = 0;
  for (const name of Object.keys(entries)) {
    const records: DataRecord[] = [];
    for (let i = 0; i < perCollection; i++) {
      const index = nextIndex++;
      const id = `item-${index}`;
      const status = index % 3 === 0 ? "stable" : index % 3 === 1 ? "beta" : "deprecated";
      const tags = [index % 2 === 0 ? "core" : "extra"];
      records.push({
        id,
        fields: { id, title: `Item ${index}`, status, tags, rank: index, released: "2024-01-01" },
        position: recordPos,
        fieldPositions: {},
      });
      pages.push({
        url: `/${name}/${id}/`,
        source: pos,
        frontMatter: {},
        title: `Item ${index}`,
        lang: "en",
        dir: "ltr",
        toc: { min: 2, max: 3 },
        headings: [],
        html: `<h1>Item ${index}</h1><p>zq${index}x common searchable body text.</p>`,
        markdown: "",
        kind: "doc",
        record: { collection: name, id, position: recordPos, template: "_templates/item.md", templateLine: 1, fallbacks: [] },
      });
    }
    collections[name] = { name, source: "_data/items.yml", records };
  }
  pages.push(docPage("/guide/start/", "Start", "<h1>Start</h1><p>Guide zqguidex.</p>"));
  return {
    config: config({
      collections: entries,
      search: {},
    }),
    pages,
    nav: {},
    collections,
    data: {},
  };
}

async function writeOutputs(files: readonly OutputFile[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "mizzen-search-scale-"));
  for (const file of files) {
    const abs = join(dir, file.path);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, file.contents);
  }
  return dir;
}

test("a thousand pages keep search results and filter metadata", async () => {
  const model = largeSite(500);
  const reports: unknown[] = [];
  const facetsFiles = await searchFacets.run(model, {
    renderPage: () => Promise.reject(new Error("no render")),
    report: (diagnostic) => void reports.push(diagnostic),
  });
  const facets = JSON.parse(String(facetsFiles[0]!.contents)) as {
    filters: Record<string, Record<string, number>>;
  };
  assert.deepEqual(facets.filters.collection, { components: 500, releases: 500 });
  assert.deepEqual(facets.filters.status, { beta: 333, deprecated: 333, stable: 334 });
  assert.deepEqual(facets.filters.tags, { core: 500, extra: 500 });

  const files = await search.run(model, {
    renderPage: () => Promise.reject(new Error("no render")),
    report: (diagnostic) => void reports.push(diagnostic),
  });
  assert.deepEqual(reports, []);
  const indexed = model.pages.filter((page) => page.kind === "doc" && page.frontMatter.search !== false);
  assert.equal(files.filter((file) => file.path.startsWith("pagefind/fragment/")).length, indexed.length);

  const dir = await writeOutputs(files);
  const { runtime, restore } = await loadRuntime(dir);
  try {
    const found = await runtime.search("zq750x");
    assert.deepEqual(await urlsOf(found), ["/releases/item-750/"]);
    const data = await found.results[0]!.data();
    assert.equal(data.meta.title, "Item 750");
    assert.deepEqual(data.filters.collection, ["releases"]);
    assert.deepEqual(data.filters.status, ["stable"]);
    assert.deepEqual(data.filters.tags, ["core"]);

    const filtered = await runtime.search("common", { filters: { collection: "components" } });
    assert.ok(filtered.results.length > 0);
    for (const result of filtered.results) {
      assert.deepEqual((await result.data()).filters.collection, ["components"]);
    }

    const sorted = await runtime.search("common", { sort: { rank: "asc" } });
    assert.equal((await urlsOf(sorted))[0], "/components/item-0/");
  } finally {
    restore();
    await rm(dir, { recursive: true, force: true });
  }
});
