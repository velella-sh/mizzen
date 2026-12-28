import assert from "node:assert/strict";
import { test } from "node:test";
import type { Heading, Page, Site, SiteConfig } from "../src/contracts/index.ts";
import type { OutputContext, OutputFile } from "../src/contracts/output.ts";
import { related, relatedPages } from "../src/outputs/related.ts";

/** A site config with the defaults a build fills in, plus the given overrides. */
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

/** A heading with a real source span. */
function heading(id: string, text: string): Heading {
  return {
    depth: 2,
    id,
    text,
    pos: { file: "guide/install.md", line: 1, column: 1, endLine: 1, endColumn: 1 },
  };
}

interface PageOptions {
  readonly markdown?: string;
  readonly html?: string;
  readonly headings?: readonly Heading[];
  readonly source?: string;
  readonly kind?: Page["kind"];
}

/** A document page with the given body, headings, and source file. */
function page(url: string, options: PageOptions = {}): Page {
  const source = options.source ?? "guide/install.md";
  return {
    url,
    source: { file: source, line: 1, column: 1, endLine: 1, endColumn: 1 },
    frontMatter: {},
    title: url,
    lang: "en",
    dir: "ltr",
    toc: { min: 2, max: 3 }, headings: options.headings ?? [],
    html: options.html ?? "",
    markdown: options.markdown ?? "",
    kind: options.kind ?? "doc",
  };
}

function site(pages: readonly Page[], overrides: Partial<SiteConfig> = {}): Site {
  return { config: config(overrides), pages, nav: {}, collections: {}, data: {} };
}

/** The related entry list of one page. */
async function relatedOf(model: Site, url: string): Promise<ReadonlyArray<{ url: string; score: number }>> {
  const pages = await relatedPages(model);
  return (pages.find((entry) => entry.url === url)?.related ?? []).map(({ url: target, score }) => ({
    url: target,
    score,
  }));
}

/** The output never renders a page. */
const ctx: OutputContext = {
  renderPage: () => Promise.reject(new Error("the related output never renders a page")),
  report: () => {},
};

async function run(model: Site): Promise<readonly OutputFile[]> {
  return related.run(model, ctx);
}

test("the output is named after its file and writes sorted, stable JSON with a final line feed", async () => {
  assert.equal(related.name, "related");

  const model = site([page("/b/", { markdown: "[a](/a/)" }), page("/a/", { markdown: "[b](/b/)" })]);
  const files = await run(model);
  assert.equal(files.length, 1);
  assert.equal(files[0]!.path, "related.json");

  const text = String(files[0]!.contents);
  assert.ok(text.endsWith("\n"), "the file ends with a line feed");
  assert.equal(text, `${JSON.stringify(JSON.parse(text), null, 2)}\n`, "two-space JSON");
  const body = JSON.parse(text) as { version: number; pages: ReadonlyArray<{ url: string }> };
  assert.equal(body.version, 0);
  assert.deepEqual(
    body.pages.map((entry) => entry.url),
    ["/a/", "/b/"],
    "pages are sorted by URL",
  );
  assert.deepEqual(await run(model), files, "two runs write the same bytes");
});

test("pages that link to the same internal targets are related, and a link weighs two", async () => {
  const model = site([
    page("/a/", { markdown: "[one](/shared/)\n[two](/also/)" }),
    page("/b/", { markdown: "[one](/shared/)\n[two](/also/)" }),
    page("/c/", { markdown: "[other](/elsewhere/)" }),
  ]);

  assert.deepEqual(await relatedOf(model, "/a/"), [{ url: "/b/", score: 4 }]);
  assert.deepEqual(await relatedOf(model, "/b/"), [{ url: "/a/", score: 4 }]);
  assert.deepEqual(await relatedOf(model, "/c/"), []);

  const pages = await relatedPages(model);
  assert.deepEqual(pages.find((entry) => entry.url === "/a/")?.related[0], {
    url: "/b/",
    score: 4,
    sharedLinks: 2,
    sharedHeadings: 0,
  });
});

test("external links, anchors, and query-only links never relate pages", async () => {
  const body = [
    "[web](https://example.com/page)",
    "[cdn](//cdn.example.com/file.js)",
    "[mail](mailto:docs@example.com)",
    "[anchor](#install)",
    "[query](?page=2)",
  ].join("\n");
  const model = site([page("/a/", { markdown: body }), page("/b/", { markdown: body })]);

  assert.deepEqual(await relatedOf(model, "/a/"), []);
  assert.deepEqual(await relatedOf(model, "/b/"), []);
});

test("a source-file link resolves against the page's own folder, so pages in different folders agree", async () => {
  const model = site([
    page("/guide/a/", { source: "guide/a.md", markdown: "[commands](../commands.md)" }),
    page("/guide/b/", { source: "guide/b.md", markdown: "[commands](../commands.md)" }),
    page("/commands/", { source: "commands.md" }),
  ]);

  assert.deepEqual(await relatedOf(model, "/guide/a/"), [{ url: "/guide/b/", score: 2 }]);
  assert.deepEqual(await relatedOf(model, "/guide/b/"), [{ url: "/guide/a/", score: 2 }]);
  assert.deepEqual(await relatedOf(model, "/commands/"), []);
});

test("an HTML page contributes the hrefs of its links, and a relative href resolves against its URL", async () => {
  const model = site([
    page("/a/", { source: "a.md", markdown: "[shared](/shared/)" }),
    page("/ref/", {
      source: "ref.html",
      html: '<p><a href="../shared/">shared</a></p><pre>&lt;a href="/escaped/"&gt;</pre>',
    }),
  ]);

  assert.deepEqual(await relatedOf(model, "/a/"), [{ url: "/ref/", score: 2 }]);
  assert.deepEqual(await relatedOf(model, "/ref/"), [{ url: "/a/", score: 2 }]);
});

test("HTML links decode entities once", async () => {
  const model = site([
    page("/a/", { source: "a.html", html: '<a href="/notes&amp;lt;/">Notes</a>' }),
    page("/b/", { source: "b.html", html: '<a href="/notes&#38;lt;/">Notes</a>' }),
    page("/c/", { source: "c.html", html: '<a href="/notes&lt;/">Notes</a>' }),
  ]);
  assert.deepEqual(await relatedOf(model, "/a/"), [{ url: "/b/", score: 2 }]);
});

test("pages that share a heading are related, compared without case or extra spaces", async () => {
  const model = site([
    page("/a/", { headings: [heading("install", "Install")] }),
    page("/b/", { headings: [heading("installation", "  INSTALL  ")] }),
    page("/c/", { headings: [heading("other", "Other")] }),
  ]);

  assert.deepEqual(await relatedOf(model, "/a/"), [{ url: "/b/", score: 1 }]);
  const entry = (await relatedPages(model)).find((item) => item.url === "/a/")?.related[0];
  assert.deepEqual(entry, { url: "/b/", score: 1, sharedLinks: 0, sharedHeadings: 1 });
  assert.deepEqual(await relatedOf(model, "/c/"), []);
});

test("a heading with no text falls back to its id", async () => {
  const model = site([
    page("/a/", { headings: [heading("install", "")] }),
    page("/b/", { headings: [heading("install", "")] }),
  ]);
  assert.deepEqual(await relatedOf(model, "/a/"), [{ url: "/b/", score: 1 }]);
});

test("only the five highest scores are kept, ordered by score then URL", async () => {
  const target = page("/target/", {
    markdown: ["/common/", "/p1/", "/p2/", "/p3/", "/p4/", "/p5/"].map((url) => `[x](${url})`).join("\n"),
  });
  const candidates = Array.from({ length: 6 }, (_, index) =>
    page(`/p${index + 1}/`, {
      markdown: index === 5 ? "[common](/common/)" : `[common](/common/)\n[own](/p${index + 1}/)`,
    }),
  );

  const relatedToTarget = await relatedOf(site([target, ...candidates]), "/target/");
  assert.deepEqual(
    relatedToTarget.map((entry) => entry.url),
    ["/p1/", "/p2/", "/p3/", "/p4/", "/p5/"],
    "the five highest scores are kept",
  );
  assert.deepEqual(
    relatedToTarget.map((entry) => entry.score),
    [4, 4, 4, 4, 4],
  );
});

// The previous implementation kept every pair's score and sorted each page's whole list before slicing the top five.
// The current one keeps only a bounded, ordered list per page, inserting each qualifying pair and dropping the rest.
// These cases exercise the paths that change: a capped list, a pair that ranks below it, and ties at the cap.
test("a page related to more than five others keeps the five highest by score, then URL", async () => {
  // `/hub/` links nine shared pages. `/n{index}/` links the first `index` of them, so it shares `index` links with
  // `/hub/` and scores `2 × index`: the later the target, the higher the score, and the top five are `/n5/`…`/n9/`.
  const shared = Array.from({ length: 9 }, (_, index) => `/shared/${index}/`);
  const hub = page("/hub/", { markdown: shared.map((url) => `[x](${url})`).join("\n") });
  const candidates = shared.map((_, index) =>
    page(`/n${index + 1}/`, { markdown: shared.slice(0, index).map((url) => `[x](${url})`).join("\n") }),
  );

  const relatedToHub = await relatedOf(site([hub, ...candidates]), "/hub/");
  assert.deepEqual(
    relatedToHub.map((entry) => entry.url),
    ["/n9/", "/n8/", "/n7/", "/n6/", "/n5/"],
    "the five highest scores are kept",
  );
  assert.deepEqual(
    relatedToHub.map((entry) => entry.score),
    [16, 14, 12, 10, 8],
  );
});

test("a later pair that only ties the cap is dropped, and one that beats it enters", async () => {
  // `/p/` links `/s1/`…`/s4/`, so every `/t/` that links all four scores 4. Six such ties fill and overrun the cap.
  // `/t7/` links five of them and scores 10, so it enters and the sixth tie is dropped; `/t8/` scores 2 and does not.
  const sharedLinks = ["/s1/", "/s2/", "/s3/", "/s4/", "/s5/"];
  const p = page("/p/", { markdown: sharedLinks.map((url) => `[x](${url})`).join("\n") });
  const tied = Array.from({ length: 6 }, (_, index) =>
    page(`/t${index + 1}/`, { markdown: sharedLinks.slice(0, 4).map((url) => `[x](${url})`).join("\n") }),
  );
  const strong = page("/t7/", { markdown: sharedLinks.map((url) => `[x](${url})`).join("\n") });
  const weak = page("/t8/", { markdown: "[x](/s1/)" });

  const relatedToP = await relatedOf(site([p, ...tied, strong, weak]), "/p/");
  assert.deepEqual(
    relatedToP.map((entry) => [entry.url, entry.score]),
    [
      ["/t7/", 10],
      ["/t1/", 8],
      ["/t2/", 8],
      ["/t3/", 8],
      ["/t4/", 8],
    ],
    "the strong pair enters, the sixth tie and the weak pair stay out",
  );
});

test("ties break by URL, pages come out by URL, and input order changes nothing", async () => {
  const pages = [
    page("/c/", { markdown: "[shared](/shared/)" }),
    page("/a/", { markdown: "[shared](/shared/)" }),
    page("/b/", { markdown: "[shared](/shared/)" }),
  ];
  const model = site(pages);
  const reversed = site([...pages].reverse());

  const once = await relatedPages(model);
  assert.deepEqual(
    once.map((entry) => entry.url),
    ["/a/", "/b/", "/c/"],
  );
  assert.deepEqual(
    once.find((entry) => entry.url === "/a/")?.related.map((entry) => entry.url),
    ["/b/", "/c/"],
    "equal scores order by URL",
  );
  assert.deepEqual(await relatedPages(reversed), once);
});

test("a site where nothing is shared has an empty list for every page", async () => {
  const model = site([
    page("/a/", { markdown: "[x](/x/)", headings: [heading("a", "A")] }),
    page("/b/", { markdown: "[y](/y/)", headings: [heading("b", "B")] }),
    page("/c/"),
  ]);

  const pages = await relatedPages(model);
  assert.deepEqual(
    pages.map((entry) => [entry.url, entry.related]),
    [
      ["/a/", []],
      ["/b/", []],
      ["/c/", []],
    ],
  );
});

test("a page with no links or headings is still listed, and a page is never related to itself", async () => {
  const model = site([
    page("/self/", { markdown: "[self](/self/)\n[self again](/self.html)" }),
    page("/empty/"),
  ]);

  assert.deepEqual(await relatedOf(model, "/self/"), [], "a self link is not another page");
  const pages = await relatedPages(model);
  assert.deepEqual(
    pages.map((entry) => entry.url),
    ["/empty/", "/self/"],
  );
  assert.deepEqual(pages.find((entry) => entry.url === "/empty/")?.related, []);
});

test("app and asset pages are not documents and do not appear", async () => {
  const model = site([
    page("/a/", { markdown: "[shared](/shared/)" }),
    page("/dashboard/", { kind: "app", markdown: "[shared](/shared/)" }),
    page("/logo.svg", { kind: "asset", markdown: "[shared](/shared/)" }),
  ]);

  const pages = await relatedPages(model);
  assert.deepEqual(
    pages.map((entry) => entry.url),
    ["/a/"],
  );
  assert.deepEqual(pages[0]?.related, []);
});

test("the site base is kept in link targets, so an absolute link and a source-file link agree", async () => {
  const model = site(
    [
      page("/docs/a/", { source: "a.md", markdown: "[b](b.md)" }),
      page("/docs/b/", { source: "b.md", markdown: "[b](/docs/b/)" }),
    ],
    { base: "/docs" },
  );

  assert.deepEqual(await relatedOf(model, "/docs/a/"), [{ url: "/docs/b/", score: 2 }]);
  assert.deepEqual(await relatedOf(model, "/docs/b/"), [{ url: "/docs/a/", score: 2 }]);
});

test("shared parsing with the source map keeps related.json identical on parser-sensitive pages", async () => {
  const markdowns = [
    "$$\n[hidden](/hidden/)\n$$\n\n[shown](/shared/)",
    ":::note[see [hidden](/hidden/)]\nBody [shown](/shared/).\n:::",
    "See https://example.com/x and [shown](/shared/).",
    "See [x][^note].\n\n[^note]: /hidden/\n\n[shown](/shared/).",
    "| a | b |\n|---|---|\n| [shown](/shared/) | c |",
    "| a | b |\n| --- | --- |\n| [x|y](/hidden/) | z |",
    "| a | b |\n| - | - |\n| [x|y](/hidden/) | z |\n\n[shown](/shared/)",
    "> | a | b |\n> | --- | --- |\n> | [x|y](/hidden/) | z |\n\n[shown](/shared/)",
    "> - [x] [ref]\n\n[x]: /hidden/\n[ref]: /shared/",
    "- outer\n  - inner\n\n    > a | b\n    > --- | ---\n    > [x|y](/hidden/) | z\n\n[shown](/shared/)",
    "- [x] [ref]\n\n[x]: /hidden/\n[ref]: /r/",
    ":note[hi](/hidden/) and [shown](/shared/)",
    ":::figure[see [hidden](/hidden/)]\n![](/a.png)\n:::",
  ];
  const build = (overrides: Partial<SiteConfig>): Site =>
    site(
      [
        page("/shared/", { markdown: "[hub](/hub/)" }),
        page("/hub/", { markdown: "[shared](/shared/)" }),
        ...markdowns.map((markdown, index) =>
          page(`/edge-${index}/`, { source: `edge-${index}.md`, markdown }),
        ),
      ],
      overrides,
    );

  const full = build({ outputs: {} });
  const plain = build({ outputs: { sourcemap: false } });
  assert.deepEqual(await relatedPages(full), await relatedPages(plain));
  const fullFiles = await run(full);
  const plainFiles = await run(plain);
  assert.equal(String(fullFiles[0]!.contents), String(plainFiles[0]!.contents));
});

test("a new site model does not reuse another build's parsed facts", async () => {
  const first = site([
    page("/a/", { markdown: "[x](/shared/)" }),
    page("/b/", { markdown: "[x](/shared/)" }),
    page("/c/", { markdown: "[x](/other/)" }),
  ]);
  const second = site([
    page("/a/", { markdown: "[x](/other/)" }),
    page("/b/", { markdown: "[x](/shared/)" }),
    page("/c/", { markdown: "[x](/other/)" }),
  ]);

  assert.deepEqual(await relatedOf(first, "/a/"), [{ url: "/b/", score: 2 }]);
  assert.deepEqual(await relatedOf(second, "/a/"), [{ url: "/c/", score: 2 }]);
});
