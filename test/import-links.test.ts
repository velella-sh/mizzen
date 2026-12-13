import assert from "node:assert/strict";
import { test } from "node:test";
import type { Root } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { ImportedPage } from "../src/import/contract.ts";
import { parseFrontMatter } from "../src/content/frontmatter.ts";
import { rewriteLinks, rewriteLinksOf } from "../src/import/links.ts";
import type { ImportMapping } from "../src/import/mapping.ts";
import { plugin as slugPlugin } from "../src/markdown/plugins/slug.ts";

const mappings: readonly ImportMapping[] = [
  { source: "index.md", kind: "content", destination: "index.md", url: "/" },
  { source: "guide/intro.mdx", kind: "content", destination: "guide/about.md", url: "/guide/about/" },
  { source: "guide/setup.md", kind: "content", destination: "guide/setup.md", url: "/guide/setup/" },
  { source: "logo.png", kind: "asset", destination: "logo.png", url: "/logo.png" },
  { source: "guide/old.mdx", kind: "content", reason: "the destination is invalid" },
];

test("relative and root-absolute page links become the mapped destination, keeping query and anchor", () => {
  const page: ImportedPage = {
    source: "guide/setup.md",
    destination: "guide/setup.md",
    contents: [
      "---",
      "title: Setup",
      "---",
      "[intro](../guide/intro.mdx?tab=1#install) and [home](/guide/intro.mdx#top).",
      "[intro](../guide/intro.mdx) and [../guide/intro.mdx](../guide/intro.mdx).",
      "[external](https://example.com/guide/intro.md) and [asset](../logo.png).",
      "`[code](../guide/intro.mdx)` and [anchor](#install).",
      "",
      "```md",
      "[fenced](../guide/intro.mdx)",
      "```",
      "",
      "[ref]: ../guide/intro.mdx \"Intro\"",
      "",
    ].join("\n"),
  };

  const { pages, diagnostics } = rewriteLinks([page], mappings);

  assert.deepEqual(diagnostics, []);
  assert.equal(
    pages[0]!.contents,
    [
      "---",
      "title: Setup",
      "---",
      "[intro](/guide/about/?tab=1#install) and [home](/guide/about/#top).",
      "[intro](/guide/about/) and [../guide/intro.mdx](/guide/about/).",
      "[external](https://example.com/guide/intro.md) and [asset](../logo.png).",
      "`[code](../guide/intro.mdx)` and [anchor](#install).",
      "",
      "```md",
      "[fenced](../guide/intro.mdx)",
      "```",
      "",
      "[ref]: /guide/about/ \"Intro\"",
      "",
    ].join("\n"),
  );
});

test("an internal page link with no destination is reported at its source line and left as written", () => {
  const page: ImportedPage = {
    source: "guide/setup.md",
    destination: "guide/setup.md",
    contents: "line one\n\n[missing](./missing.md#x) and [old](./old.mdx)\n",
  };

  const { pages, diagnostics } = rewriteLinks([page], mappings);

  assert.equal(pages[0]!.contents, page.contents);
  assert.deepEqual(
    diagnostics.map((finding) => [finding.id, finding.severity, finding.pos?.file, finding.pos?.line]),
    [
      ["import.unresolved-link", "warning", "guide/setup.md", 3],
      ["import.unresolved-link", "warning", "guide/setup.md", 3],
    ],
  );
});

test("an .mdx page reports an unresolved link at its true source line, past the front matter", () => {
  const page: ImportedPage = {
    source: "guide/intro.mdx",
    destination: "guide/intro.mdx",
    contents: ["---", "title: Intro", "---", "# Intro", "", "[gone](./gone.md)", ""].join("\n"),
  };

  const { diagnostics } = rewriteLinks([page], mappings);

  assert.deepEqual(
    diagnostics.map((finding) => [finding.id, finding.pos?.file, finding.pos?.line]),
    [["import.unresolved-link", "guide/intro.mdx", 6]],
  );
});

test("rewriteLinksOf reads the tree it is handed and offsets a finding from the body's first line", () => {
  const page: ImportedPage = {
    source: "guide/setup.md",
    destination: "guide/setup.md",
    contents: ["---", "title: Setup", "---", "[gone](./gone.md)", ""].join("\n"),
  };
  const front = parseFrontMatter(page.contents, page.source);
  const tree = unified().use(remarkParse).use(slugPlugin).runSync(unified().use(remarkParse).use(slugPlugin).parse(front.body)) as Root;
  const views = new Map([["guide/setup.md", { body: front.body, prefix: page.contents.slice(0, page.contents.length - front.body.length), tree, lineBase: front.bodyLine }]]);

  const { pages, diagnostics } = rewriteLinksOf([page], mappings, views);

  assert.equal(pages[0]!.contents, page.contents, "a link with no page is left as written");
  assert.deepEqual(diagnostics.map((finding) => finding.pos?.line), [4]);
});
