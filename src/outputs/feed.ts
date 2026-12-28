import type { Page, Site } from "../contracts/content.ts";
import type { Output, OutputContext, OutputFile } from "../contracts/output.ts";
import { atomFeed } from "../feeds/atom.ts";
import { originOf } from "../feeds/model.ts";
import { dateOfValue, existingSourceCandidates, gitDatesAt, type GitDates } from "./git-dates.ts";

/** The feed's file name, relative to the output folder. */
const FILE = "changes.xml";

/** How many of the most recently changed pages the feed carries. */
const LIMIT = 30;

/** Compares by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The page's last change: `last_modified_at` from front matter, else the last commit that touched its source file
 * when the site root is inside a git work tree. A page with neither has no date and is left out.
 */
function dateOfPage(page: Page, site: Site, git: GitDates): Date | undefined {
  const frontMatter = dateOfValue(page.frontMatter.last_modified_at);
  if (frontMatter !== undefined) return frontMatter;
  for (const candidate of existingSourceCandidates(page, site, git.root)) {
    const date = git.dateOf(candidate);
    if (date !== undefined) return date;
  }
  return undefined;
}

/** One page in the feed, already dated and absolutely addressed. */
interface Entry {
  readonly title: string;
  readonly url: string;
  readonly updated: Date;
  readonly summary?: string;
}

/**
 * Writes `changes.xml`: an Atom 1.0 feed of the {@link LIMIT} most recently changed doc pages, newest first, so
 * people can follow changes to the docs.
 *
 * A page's date is `last_modified_at` in its front matter. Without one, and when `root` is inside a git work tree,
 * the committer date of the last commit that touched the page's source file is used; a page with no date is left
 * out. Entries are sorted newest first and, on the same date, by URL, so the same model and history give the same
 * bytes. Entry ids and links are absolute (the config's `url` plus the page's URL, which already carries `base`).
 *
 * A site without a valid `url` cannot have absolute links, and a site where no doc page has a date has nothing to
 * report: both write no file, with no error. Problems in the content are reported, never thrown.
 */
export async function changesFeed(site: Site, root: string = process.cwd()): Promise<readonly OutputFile[]> {
  const origin = originOf(site.config.url);
  if (origin === undefined) return [];

  const git = gitDatesAt(root);
  const entries: Entry[] = [];
  for (const page of site.pages) {
    if (page.kind !== "doc" || page.record?.view !== undefined) continue;
    const updated = dateOfPage(page, site, git);
    if (updated === undefined) continue;
    const summary = typeof page.frontMatter.description === "string" ? page.frontMatter.description.trim() : "";
    entries.push({
      title: page.title,
      url: new URL(page.url, origin).href,
      updated,
      ...(summary === "" ? {} : { summary }),
    });
  }
  if (entries.length === 0) return [];

  entries.sort((a, b) => b.updated.getTime() - a.updated.getTime() || byCodePoint(a.url, b.url));
  const newest = entries.slice(0, LIMIT);

  const base = site.config.base.replace(/\/+$/, "");
  const self = `${origin}${base}/${FILE}`;
  const home = `${origin}${base}/`;
  const xml = atomFeed({
    id: self,
    title: site.config.title,
    self,
    home,
    language: site.config.lang,
    author: site.config.title,
    entries: newest.map((entry) => ({
      id: entry.url,
      title: entry.title,
      link: entry.url,
      date: entry.updated,
      ...(entry.summary === undefined ? {} : { summary: entry.summary }),
    })),
  });

  return [{ path: FILE, contents: xml }];
}

/** The `feed` output: the Atom feed of changed pages. */
export const feed: Output = {
  name: "feed",
  async run(site: Site, _ctx: OutputContext): Promise<readonly OutputFile[]> {
    return changesFeed(site);
  },
};
