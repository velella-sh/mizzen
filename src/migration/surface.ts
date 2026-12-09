/**
 * The surface one built folder publishes, for `mizzen diff --assurance`.
 *
 * It is read from the manifest alone — the manifest names every page's URL and source hash, and the build writes the
 * `_redirects` rules beside it — so a comparison never re-reads the pages it compares. An import's two sides are built
 * from the mapping's accuracy report instead (see `assuranceFromImport`), because a migration's promise is about the
 * blocks it carried, not two builds' hashes.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MigrationAssuranceSurface } from "../contracts/migration-assurance.ts";
import { readBuild, type Build } from "../diff/builds.ts";
import { surfaceOf } from "./assurance.ts";

/** Each page's URL to the hash of the source body the build read, so a content change is one value. */
function pageHashes(build: Build): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const page of build.pages) hashes[page.url] = page.hashes.source;
  return hashes;
}

/** The `_redirects` lines of a built folder, trimmed and sorted; a build without one has none. */
function redirectsOf(dir: string): readonly string[] {
  const file = join(dir, "_redirects");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .sort();
}

/**
 * The surface one built folder publishes: every page URL in manifest order, each page's source hash, and its redirect
 * rules. `label` is what the report shows for this side; it never carries the absolute folder path.
 */
export async function buildSurface(dir: string, label: string): Promise<MigrationAssuranceSurface> {
  const build = await readBuild(dir, label);
  return surfaceOf({ label, urls: build.pages.map((page) => page.url), hashes: pageHashes(build), redirects: redirectsOf(dir) });
}

/** The part of a release snapshot the assurance comparison reads; `scripts/release-compat.ts` produces it. */
export interface ReleaseSnapshotLike {
  readonly engine: string;
  /** Every public file and the SHA-256 of its bytes, keyed by path relative to the output folder. */
  readonly files: Readonly<Record<string, string>>;
  /** Each HTML page's canonical link, keyed by its output path. */
  readonly canonicals: Readonly<Record<string, string>>;
  /** The `_redirects` file, verbatim. */
  readonly redirects: string;
  /** Absolute URLs in `sitemap.xml`, in file order. */
  readonly sitemap: readonly string[];
}

/**
 * The surface a recorded release published, so an upgrade from an older release is comparable with a fresh build. An
 * address is each page's output path — the key its canonical link, sitemap entry, and file hash all share — and its
 * content hash is the file's. The order is the sitemap's, then the pages the sitemap leaves out (a redirect page, an
 * older address), sorted, so two releases of one site list their pages the same way.
 */
export function surfaceFromReleaseSnapshot(snapshot: ReleaseSnapshotLike): MigrationAssuranceSurface {
  const byCanonical = new Map<string, string>();
  for (const [path, url] of Object.entries(snapshot.canonicals)) byCanonical.set(url, path);
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const url of snapshot.sitemap) {
    const path = byCanonical.get(url);
    if (path === undefined || seen.has(path)) continue;
    seen.add(path);
    ordered.push(path);
  }
  for (const path of Object.keys(snapshot.canonicals).sort()) {
    if (seen.has(path)) continue;
    seen.add(path);
    ordered.push(path);
  }
  const hashes: Record<string, string> = {};
  for (const path of ordered) {
    const hash = snapshot.files[path];
    if (hash !== undefined) hashes[path] = hash;
  }
  return surfaceOf({ label: snapshot.engine, urls: ordered, hashes, redirects: redirectsOfText(snapshot.redirects) });
}

/** The non-empty lines of a `_redirects` document, trimmed and sorted. */
function redirectsOfText(text: string): readonly string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .sort();
}
