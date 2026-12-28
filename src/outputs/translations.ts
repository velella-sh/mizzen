import type { Page, Site } from "../contracts/content.ts";
import type { Output, OutputFile } from "../contracts/output.ts";
import type { TranslationReviewReport } from "../contracts/translation.ts";
import { fallbackChain, languageGroups } from "../content/lang-fallback.ts";
import { TRANSLATION_REVIEW_FILE, translationReviewOf } from "../stale/translations.ts";
import { dateOfValue, existingSourceCandidates, gitDatesAt, type GitDates } from "./git-dates.ts";

/** The file this output writes, relative to the output folder. */
const FILE = "translations.json";

/** What one page is, or is not, in one configured language. */
export type TranslationStatus = "fallback" | "missing" | "stale" | "translated";

/** One page and one configured language. */
export interface TranslationRecord {
  /** The source page's URL, including `base`. */
  readonly url: string;
  /** The configured language code this status is about. */
  readonly lang: string;
  /** Whether that language has a page, a stand-in, an out-of-date page, or none. */
  readonly status: TranslationStatus;
}

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A language tag in the form matching compares: trimmed, lower case, `_` read as `-`. Mirrors N37 (`content/lang-fallback.ts`). */
function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/_/g, "-");
}

/** The tag and each shorter form: `pt-BR-x` → `["pt-br-x", "pt-br", "pt"]`. Mirrors N37 (`content/lang-fallback.ts`). */
function tagChain(tag: string): readonly string[] {
  const parts = normalizeTag(tag).split("-").filter((part) => part !== "");
  const chain: string[] = [];
  for (let length = parts.length; length > 0; length--) chain.push(parts.slice(0, length).join("-"));
  return chain;
}

/** The first page in `group` whose language is exactly `tag`, compared case-insensitively. */
function findTag(group: readonly Page[], tag: string): Page | undefined {
  const wanted = normalizeTag(tag);
  return group.find((page) => normalizeTag(page.lang) === wanted);
}

/** The page a group is written from: the first fallback language with a page, else the group's first page. */
function sourceOf(group: readonly Page[], site: Site): Page {
  for (const language of fallbackChain(site.config, site.data)) {
    for (const tag of tagChain(language)) {
      const found = findTag(group, tag);
      if (found !== undefined) return found;
    }
  }
  return group[0]!;
}

/**
 * The page's source date: the committer date of the last commit that touched its source file when the site root is
 * inside a git work tree, else `last_modified_at` from its front matter. Staleness therefore uses git history when it
 * is there, as the issue asks, and still works for a site outside git. A page with neither has no date.
 */
function dateOfPage(page: Page, site: Site, git: GitDates): Date | undefined {
  for (const candidate of existingSourceCandidates(page, site, git.root)) {
    const date = git.dateOf(candidate);
    if (date !== undefined) return date;
  }
  return dateOfValue(page.frontMatter.last_modified_at);
}

/** `true` when `page` has a date and it is strictly older than the source page's date. */
function isStale(page: Page, source: Page, site: Site, git: GitDates): boolean {
  if (page === source) return false;
  const date = dateOfPage(page, site, git);
  const sourceDate = dateOfPage(source, site, git);
  if (date === undefined || sourceDate === undefined) return false;
  return date.getTime() < sourceDate.getTime();
}

/** The status of one configured language in one group. */
function statusOf(
  group: readonly Page[], lang: string, site: Site, source: Page, git: GitDates,
  reviewed: ReadonlyMap<string, TranslationStatus>,
): TranslationStatus {
  for (const tag of tagChain(lang)) {
    const found = findTag(group, tag);
    if (found !== undefined) {
      if (normalizeTag(found.lang) !== normalizeTag(lang)) return "fallback";
      return reviewed.get(found.aliasOf ?? found.url) ?? (isStale(found, source, site, git) ? "stale" : "translated");
    }
  }

  for (const language of fallbackChain(site.config, site.data)) {
    for (const tag of tagChain(language)) {
      if (findTag(group, tag) !== undefined) return "fallback";
    }
  }

  return "missing";
}

/**
 * Writes `translations.json`: one record per doc page and configured language, sorted by URL then language code, so
 * the same model gives the same bytes. The page is the group's source page (its URL is the record's `url`): the first
 * page in `_data/languages.yml`'s fallback chain, else the group's first page. A language's status is:
 *
 * - `translated`: the group has a real page exactly in that language;
 * - `stale`: like `translated`, but its bound source hash differs or, without a conclusive hash review, the
 *   page's date is older than the source page's (see {@link dateOfPage});
 * - `fallback`: no page in that language, but N37's fallback rules find one in another (a shorter tag such as
 *   `pt-BR` → `pt`, or a `_data/languages.yml` chain entry);
 * - `missing`: N37 finds no page at all.
 *
 * App pages and assets are not translations and are left out. A site with no configured `languages` writes no file:
 * the output returns no files rather than an empty array, so `translations.json` exists only for a multilingual site.
 */
export async function translationsFile(
  site: Site, root: string = process.cwd(), review: TranslationReviewReport | undefined = translationReviewOf(site),
): Promise<readonly OutputFile[]> {
  const docs = site.pages.filter((page) => page.kind === "doc");
  const languages = [...new Set(site.config.languages.map((language) => language.code))];
  if (languages.length === 0 || docs.length === 0) return [];

  const git = gitDatesAt(root);
  const records: TranslationRecord[] = [];
  const groups = languageGroups({ ...site, pages: docs });
  const reviewed = new Map<string, TranslationStatus>();
  for (const row of review?.records ?? []) {
    if (row.status !== "translation" || row.resolved === undefined) continue;
    if (row.review.state === "stale") reviewed.set(row.resolved.url, "stale");
    if (row.review.state === "verified") reviewed.set(row.resolved.url, "translated");
  }

  for (const group of groups.values()) {
    const source = sourceOf(group, site);
    for (const lang of languages) {
      records.push({ url: source.url, lang, status: statusOf(group, lang, site, source, git, reviewed) });
    }
  }

  records.sort((a, b) => byCodePoint(a.url, b.url) || byCodePoint(a.lang, b.lang));
  return [{ path: FILE, contents: `${JSON.stringify(records, null, 2)}\n` }];
}

/** The `translations` output: translation status per page and configured language. */
export const translations: Output = {
  name: "translations",
  async run(site: Site, ctx): Promise<readonly OutputFile[]> {
    const review = translationReviewOf(site);
    const files = await translationsFile(site, ctx.build?.root, review);
    if (review === undefined) return files;
    for (const problem of review.problems) ctx.report(problem);
    return [...files, { path: TRANSLATION_REVIEW_FILE, contents: `${JSON.stringify(review, null, 2)}\n` }];
  },
};
