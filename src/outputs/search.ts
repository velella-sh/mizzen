import { createHash } from "node:crypto";
import * as pagefind from "pagefind";
import type { Page, Site } from "../contracts/index.ts";
import type { Output, OutputContext, OutputFile } from "../contracts/output.ts";
import { readPagefindCache, writePagefindCache } from "../search-efficiency/pagefind-cache.ts";
import { outputCacheDirFor } from "../pipeline/output-cache.ts";
import {
  byCodePoint,
  escapeAttribute,
  filterPlan,
  indexablePages,
  searchableRecords,
  sectionOf,
  sortPlan,
  sortValue,
  textOf,
  valuesOf,
  type SearchableRecord,
} from "./search-shared.ts";
import { recordPagefindFacts } from "./search-index.ts";

/** The folder the index lands in, relative to the output folder; the search client loads `/pagefind/pagefind.js`. */
const FOLDER = "pagefind";

/** One document Pagefind parses, the exact value a cache entry is keyed by. */
interface PagefindDocument {
  readonly url: string;
  readonly content: string;
}

/** One document Pagefind parses and the page whose findings name it. */
interface BuiltDocument {
  readonly document: PagefindDocument;
  readonly page: Page;
}

/** One `<meta>` tag with the given attributes and a `content` value, escaped for a double-quoted attribute. */
function contentMeta(attributes: string, value: string): string {
  return `<meta ${attributes} content="${escapeAttribute(value)}">`;
}

/**
 * The document Pagefind reads for one page: the model's rendered body inside the `data-pagefind-body` element, so
 * the theme's chrome never enters the index, plus the title as metadata and the section as a filter for the result
 * list. The language comes from the page, so Pagefind splits `fa` pages into their own index. Rendering the page
 * again through the theme would repeat its layout diagnostics, so the model's already-rendered body is used.
 *
 * A record page also carries its declared metadata, filters, sort values, and aliases. They are `<meta>` tags in the
 * head, so they are searchable and returned to the theme without becoming page text.
 */
function documentOf(
  page: Page,
  section: string,
  record: SearchableRecord | undefined,
  skipped: readonly string[],
  sortFields: readonly string[],
): string {
  const head = [
    contentMeta('data-pagefind-meta="title[content]"', page.title),
    contentMeta('data-pagefind-filter="section[content]"', section),
  ];
  const description = textOf(page.frontMatter.description);
  if (description !== undefined) {
    head.push(contentMeta('name="description" data-pagefind-meta="description[content]"', description));
  }
  if (record !== undefined) {
    head.push(contentMeta('data-pagefind-filter="collection[content]"', record.collection));
    for (const field of record.config.filters ?? []) {
      if (skipped.length > 0 && skipped.includes(field)) continue;
      const attributes = `data-pagefind-filter="${escapeAttribute(field)}[content]"`;
      const value = record.fields[field];
      if (Array.isArray(value)) {
        for (const item of value) {
          const text = textOf(item);
          if (text !== undefined) head.push(contentMeta(attributes, text));
        }
      } else {
        const text = textOf(value);
        if (text !== undefined) head.push(contentMeta(attributes, text));
      }
    }
    for (const field of record.config.meta ?? []) {
      const value = valuesOf(record.fields[field]).join(", ");
      if (value !== "") head.push(contentMeta(`data-pagefind-meta="${escapeAttribute(field)}[content]"`, value));
    }
    for (const field of sortFields) {
      const value = sortValue(record, field);
      if (value !== undefined) head.push(`<meta data-pagefind-sort="${escapeAttribute(field)}:${escapeAttribute(value)}">`);
    }
    const aliases = valuesOf(record.config.aliases === undefined ? undefined : record.fields[record.config.aliases]);
    if (aliases.length > 0) head.push(contentMeta('data-pagefind-meta="aliases[content]"', aliases.join(" ")));
  }
  return [
    "<!DOCTYPE html>",
    `<html lang="${escapeAttribute(page.lang)}" dir="${page.dir}">`,
    "<head>",
    ...head,
    "</head>",
    `<body><article data-pagefind-body>${page.html}</article></body>`,
    "</html>",
  ].join("");
}

/**
 * The digest of every document Pagefind parses, so an unchanged set reuses the index it already wrote. It hashes the
 * same canonical JSON bytes without building that whole string in memory: root keys sorted are `documents` then
 * `version`, and a document's keys sorted are `content` then `url`.
 */
function documentsDigest(entries: readonly BuiltDocument[]): string {
  const hash = createHash("sha256");
  let buffer = '{"documents":[';
  let first = true;
  for (const entry of entries) {
    if (!first) buffer += ",";
    first = false;
    const { content, url } = entry.document;
    buffer += `{"content":${JSON.stringify(content)},"url":${JSON.stringify(url)}}`;
    if (buffer.length >= 65_536) {
      hash.update(buffer);
      buffer = "";
    }
  }
  buffer += '],"version":1}';
  hash.update(buffer);
  return hash.digest("hex");
}

/** Reports Pagefind's error strings as diagnostics, so a build never fails silently when indexing breaks. */
function reportErrors(ctx: OutputContext, page: Page | undefined, errors: readonly string[]): void {
  for (const message of errors) {
    ctx.report({
      id: "search.index-failed",
      severity: "error",
      message: page === undefined ? `Pagefind could not build the search index: ${message}` : `Pagefind could not index ${page.url}: ${message}`,
      ...(page === undefined ? {} : { pos: page.source }),
      help: "Check the page's HTML and the Pagefind version, then run the build again.",
    });
  }
}

/** Prefixes Pagefind's own paths with the folder the site serves them from. */
function placed(files: readonly OutputFile[], folder: string): OutputFile[] {
  return files
    .map((file) => ({ path: `${folder}/${file.path}`, contents: file.contents }))
    .sort((a, b) => byCodePoint(a.path, b.path));
}

/**
 * Writes a Pagefind index to `pagefind/`: one document per doc page, taken from the page's rendered HTML, so
 * `data-pagefind-body` keeps chrome out and Pagefind's language detection gives `fa` pages their own index. Each
 * record carries the page title as metadata and its first URL folder as a `section` filter, which the search dialog
 * groups results by. A page with `search: false` in its front matter is left out, and `search: false` in the site
 * config writes no index at all.
 *
 * A collection's `search` settings add record metadata, filters, sort values, and aliases. A record whose own `search`
 * field is `false`, and a named view of a record, stays out. A free-text filter or a sort field that is not a date,
 * number, or short text is reported once and left out.
 *
 * When the build has a cache folder, the files Pagefind wrote are stored by a digest of the exact documents it
 * parsed. A later build whose documents hash the same returns those files without running Pagefind, with the same
 * bytes; the provider-neutral index is built once beside them for the next sync. Pagefind errors are diagnostics, not
 * throws.
 */
export const search: Output = {
  name: "search",
  parallel: true,
  async run(site: Site, ctx: OutputContext): Promise<readonly OutputFile[]> {
    if (site.config.search === false) {
      recordPagefindFacts(site, { records: 0, reused: false });
      return [];
    }

    const records = searchableRecords(site);
    const pages = indexablePages(site, records);
    if (pages.length === 0) {
      recordPagefindFacts(site, { records: 0, reused: false });
      return [];
    }

    const byUrl = new Map<string, SearchableRecord>();
    for (const record of records) byUrl.set(record.page.url, record);
    const filters = filterPlan(site, records, (diagnostic) => ctx.report(diagnostic));
    const sorts = sortPlan(site, records, (diagnostic) => ctx.report(diagnostic));
    const sortFieldsByCollection = new Map<string, readonly string[]>();
    for (const [collection, fields] of Object.entries(sorts)) sortFieldsByCollection.set(collection, Object.keys(fields));
    const built: BuiltDocument[] = [];
    for (const page of pages) {
      const record = byUrl.get(page.url);
      built.push({
        page,
        document: {
          url: page.url,
          content: documentOf(
            page,
            sectionOf(page.url, site.config.base),
            record,
            record === undefined ? [] : (filters.skipped[record.collection] ?? []),
            record === undefined ? [] : (sortFieldsByCollection.get(record.collection) ?? []),
          ),
        },
      });
    }

    const digest = documentsDigest(built);
    const cacheDir = outputCacheDirFor(ctx.build, "search");
    const folder = site.network?.projects.find((project) => project.current)?.search ?? FOLDER;
    if (cacheDir !== undefined) {
      const cached = await readPagefindCache(cacheDir, digest);
      if (cached !== undefined) {
        recordPagefindFacts(site, { records: built.length, reused: true });
        return placed(cached, folder);
      }
    }

    const created = await pagefind.createIndex();
    if (created.index === undefined) {
      reportErrors(ctx, undefined, created.errors);
      await pagefind.close();
      recordPagefindFacts(site, { records: 0, reused: false });
      return [];
    }

    try {
      const index = created.index;
      for (const entry of built) {
        const added = await index.addHTMLFile({ url: entry.document.url, content: entry.document.content });
        reportErrors(ctx, entry.page, added.errors);
      }

      const { files, errors } = await index.getFiles();
      reportErrors(ctx, undefined, errors);
      const stored: OutputFile[] = files.map((file) => ({ path: file.path, contents: file.content }));
      recordPagefindFacts(site, { records: built.length, reused: false });
      if (cacheDir !== undefined) await writePagefindCache(cacheDir, digest, stored);
      return placed(stored, folder);
    } finally {
      await pagefind.close();
    }
  },
};
