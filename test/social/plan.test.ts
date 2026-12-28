import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Diagnostic, Page, Site, SiteConfig } from "../../src/contracts/index.ts";
import { socialImages } from "../../src/outputs/social-images.ts";
import { plannedSocialImages } from "../../src/social/plan.ts";

const FIXTURE = resolve(fileURLToPath(new URL("../../fixtures/social-site", import.meta.url)));
const FONTS = ["fonts/geist-sans-latin-400-normal.woff", "fonts/vazirmatn-arabic-400-normal.woff"];
const POS = { file: "index.md", line: 1, column: 1, endLine: 1, endColumn: 1 };

function page(url: string, title: string, frontMatter: Record<string, unknown> = {}): Page {
  return { url, title, frontMatter, kind: "doc", source: POS } as unknown as Page;
}

function site(pages: Page[], social: SiteConfig["social"] = { template: "default", fonts: FONTS }): Site {
  const config = {
    title: "Evergreen",
    description: "A docs site",
    base: "",
    url: "https://example.com",
    source: ".",
    lang: "en",
    languages: [],
    outputs: {},
    social,
  } as unknown as SiteConfig;
  return { config, pages, nav: {}, data: {}, collections: {} } as unknown as Site;
}

async function run(s: Site, root = FIXTURE, cacheDir?: string) {
  const diagnostics: Diagnostic[] = [];
  const files = await socialImages.run(s, {
    renderPage: async () => "",
    report: (diagnostic) => diagnostics.push(diagnostic),
    build: { root, workers: 1, ...(cacheDir === undefined ? {} : { cacheDir }) },
  });
  return { files, diagnostics, summary: diagnostics.find((d) => d.id === "social.images")?.message ?? "" };
}

test("plannedSocialImages and the output share one plan for the same site build", async () => {
  const root = mkdtempSync(join(tmpdir(), "social-plan-shared-"));
  const other = mkdtempSync(join(tmpdir(), "social-plan-other-"));
  try {
    cpSync(join(FIXTURE, "_templates"), join(root, "_templates"), { recursive: true });
    cpSync(join(FIXTURE, "fonts"), join(root, "fonts"), { recursive: true });
    const s = site([page("/a/", "Alpha"), page("/b/", "Beta")]);
    assert.deepEqual([...(await plannedSocialImages(s, root))], ["/a/", "/b/"]);

    // The same site, root, and theme build use the plan already made, so the removed template is not loaded again.
    rmSync(join(root, "_templates"), { recursive: true, force: true });
    const shared = await run(s, root);
    assert.equal(shared.files.length, 2);
    assert.equal(shared.diagnostics.some((d) => d.id === "social.template-missing"), false);

    // A different root is a different build and is not served the old plan.
    assert.equal((await plannedSocialImages(s, other)).size, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("the plan key follows the theme build's tokens", async () => {
  const root = mkdtempSync(join(tmpdir(), "social-plan-theme-"));
  try {
    mkdirSync(join(root, "social"), { recursive: true });
    writeFileSync(
      join(root, "social", "default.svg"),
      `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="token(color)"/><text data-slot="title" x="80" y="200" data-width="1040" font-size="64">Title</text></svg>`,
    );
    const s = site([page("/a/", "Alpha")], { template: "default", fonts: [] });
    const theme = (tokens: Record<string, string>) => ({ themeRoot: root, themeSocial: { templates: "social", tokens, fonts: [] } });
    assert.equal((await plannedSocialImages(s, root, theme({}))).size, 0);
    assert.deepEqual([...(await plannedSocialImages(s, root, theme({ color: "#ffffff" })))], ["/a/"]);
    assert.equal((await plannedSocialImages(s, root, theme({}))).size, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the output reports font diagnostics before a shared plan's template diagnostics", async () => {
  const s = site([page("/a/", "Alpha")], { template: "nowhere", fonts: ["fonts/missing.woff"] });
  assert.equal((await plannedSocialImages(s, FIXTURE)).size, 0);
  const { files, diagnostics } = await run(s);
  assert.deepEqual(files, []);
  assert.deepEqual(
    diagnostics.map((d) => d.id),
    ["social.font-missing", "social.template-missing"],
  );
});

test("the shared-pages count in the summary is exact and first-occurrence order is kept", async () => {
  const s = site([
    page("/a/", "Same"),
    page("/b/", "Same"),
    page("/c/", "Other"),
    page("/d/", "Same"),
    page("/e/", "Other"),
  ]);
  const first = await run(s);
  assert.equal(first.summary, "Social images: 2 drawn, 0 reused from the cache, 3 shared by pages with the same text.");
  assert.deepEqual(first.files.map((f) => f.path), ["assets/social/a.png", "assets/social/b.png", "assets/social/c.png", "assets/social/d.png", "assets/social/e.png"]);
});

test("planning and deduplication scale near-linearly from 1,000 to 2,000 record pages", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "social-plan-scale-"));
  const make = (count: number): Site =>
    site(Array.from({ length: count }, (_, index) => page(`/records/r${String(index)}/`, "Same record title", { description: "Same record description." })));
  try {
    const warm = await run(make(1), FIXTURE, cacheDir);
    assert.match(warm.summary, /^Social images: 1 drawn, /);

    const timed = async (count: number): Promise<number> => {
      let best = Infinity;
      for (let attempt = 0; attempt < 3; attempt++) {
        const s = make(count);
        const started = performance.now();
        const planned = await plannedSocialImages(s, FIXTURE);
        const result = await run(s, FIXTURE, cacheDir);
        const elapsed = performance.now() - started;
        assert.equal(planned.size, count);
        assert.equal(result.files.length, count);
        assert.equal(result.summary, `Social images: 0 drawn, 1 reused from the cache, ${String(count - 1)} shared by pages with the same text.`);
        best = Math.min(best, elapsed);
      }
      return best;
    };

    const thousand = await timed(1000);
    const twoThousand = await timed(2000);
    assert.ok(twoThousand < thousand * 3.2, `2,000 pages took ${twoThousand.toFixed(1)} ms against ${thousand.toFixed(1)} ms for 1,000`);
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
