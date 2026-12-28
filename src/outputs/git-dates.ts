import { existsSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Page, Site } from "../contracts/content.ts";
import { lastCommitDates } from "../model/reviewers.ts";

/**
 * The `last_modified_at` parser and git-date lookup the feed and translations outputs share. Both ask git about the
 * same candidate source paths, so one bounded whole-root history read (through the reviewer cache) answers every page
 * in a build, and a missing git, a non-work-tree folder, or a failed log simply leaves the dates unknown.
 */

/**
 * A `last_modified_at` value as a date: the front matter schema allows a date, or a date and a time with an optional
 * offset. A time without an offset is UTC, so a build gives the same bytes in every time zone. A value that is not a
 * real calendar date reads as no date.
 */
export function dateOfValue(value: unknown): Date | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value !== "string") return undefined;

  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?( ?(?:Z|[+-]\d{2}:?\d{2}))?)?$/.exec(
    value.trim(),
  );
  if (match === null) return undefined;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fractionText = "", zoneText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText ?? "0");
  const minute = Number(minuteText ?? "0");
  const second = Number(secondText ?? "0");

  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) {
    return undefined;
  }
  if (hour > 23 || minute > 59 || second > 59) return undefined;

  let zone = zoneText?.replace(/\s/g, "") ?? "Z";
  if (/^[+-]\d{4}$/.test(zone)) zone = `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const fractional = fractionText.padEnd(3, "0").slice(0, 3);
  const date = new Date(
    `${yearText}-${monthText}-${dayText}T${hourText ?? "00"}:${minuteText ?? "00"}:${secondText ?? "00"}.${fractional}${zone}`,
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** `value` shaped as `/folder` with no leading `./` and no trailing slash; `""` at the repository root. */
function folderOf(value: string | undefined): string {
  const folder = (value ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return folder === "." ? "" : folder;
}

/**
 * The paths a page's source may have on disk, most specific first: relative to the site root (the repository's `dir`
 * prefix removed), then exactly as the model names it. Only a path that exists under the root is used, so a build
 * from a folder that merely shares a name with a site file never borrows another file's date.
 */
export function sourceCandidates(page: Page, site: Site): string[] {
  const file = page.source.file;
  const repositoryDir = folderOf(site.config.repository?.dir);
  const candidates = repositoryDir !== "" && file.startsWith(`${repositoryDir}/`)
    ? [file.slice(repositoryDir.length + 1), file]
    : [file];
  return [...new Set(candidates)];
}

/** One page's source candidate and whether it exists under the site root. */
export function existingSourceCandidates(page: Page, site: Site, root: string): string[] {
  return sourceCandidates(page, site).filter((candidate) => existsSync(resolve(root, candidate)));
}

/** A bounded whole-root history lookup for one output run. */
export interface GitDates {
  /** The resolved folder git runs in, which is where page paths resolve from. */
  readonly root: string;
  /** The committer date of the last commit touching `candidate`, or `undefined` when git has no answer. */
  dateOf(candidate: string): Date | undefined;
}

/** The path `candidate` names inside `root`, normalized with `/`, or `undefined` when it leaves or names `root`. */
function pathInRoot(root: string, candidate: string): string | undefined {
  const full = resolve(root, candidate);
  const rel = relative(root, full);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  return rel.split(sep).join("/");
}

/**
 * The git dates for `root`, loaded on the first lookup through one bounded whole-root `git log` in the reviewer
 * cache. The returned object holds no per-page state: every candidate is answered from the same map, which is shared
 * with any other output asking about the same root and repository state.
 */
export function gitDatesAt(root: string): GitDates {
  const base = resolve(root);
  let loaded = false;
  let dates: ReadonlyMap<string, Date> | undefined;
  return {
    root: base,
    dateOf(candidate: string): Date | undefined {
      if (!loaded) {
        loaded = true;
        dates = lastCommitDates(base);
      }
      if (dates === undefined) return undefined;
      const path = pathInRoot(base, candidate);
      return path === undefined ? undefined : dates.get(path);
    },
  };
}
