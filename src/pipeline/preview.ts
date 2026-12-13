/**
 * A preview build's report documents (`build.ts` writes them into the output folder): the version 1 diagnostics report a
 * preview always writes, the difference from the public baseline it replaces, and the baseline's pages read at the public
 * base so a page is compared with the page it replaces. A normal build writes none of these; they live here so `build.ts`
 * stays within its line budget.
 */
import type { Diagnostic, PreviewPolicy, Site } from "../contracts/index.ts";
import { underBase } from "../outputs/manifest.ts";
import type { Build } from "../diff/builds.ts";
import type { SiteDiff } from "../diff/index.ts";
import { diagnosticsReport } from "./diagnostics.ts";

/** Where a preview build publishes its result, relative to the output folder. */
export const PREVIEW_REPORT_PATH = ".mizzen/doctor.json";

/** Where a preview build records its difference from the public build, relative to the output folder. */
export const PREVIEW_DIFF_PATH = ".mizzen/preview-diff.json";

/**
 * The result of one preview build: the version 1 diagnostics report `mizzen doctor --format json` prints, plus the counts
 * and the base and canonical that name the preview. The build owns this path, so a preview always describes itself; a
 * normal build writes no report at all. A preview compared with the public build also names the baseline and the diff
 * report beside this one.
 */
export function previewReport(
  site: Site,
  preview: PreviewPolicy,
  findings: readonly Diagnostic[],
  baseline: string | undefined,
): string {
  const { version, diagnostics } = diagnosticsReport(findings);
  const counts = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return `${JSON.stringify(
    {
      version,
      preview: {
        base: site.config.base,
        canonicalBase: preview.canonicalBase,
        ...(preview.commit === undefined ? {} : { commit: preview.commit }),
        ...(baseline === undefined ? {} : { baseline, diff: PREVIEW_DIFF_PATH }),
      },
      counts,
      diagnostics,
    },
    null,
    2,
  )}\n`;
}

/** The difference between the public baseline and this preview: what `mizzen diff` prints, plus the baseline's build hash. */
export function previewDiffReport(baseline: Build, diff: SiteDiff): string {
  return `${JSON.stringify({ version: 1, baseline: { hash: baseline.hash }, diff }, null, 2)}\n`;
}

/**
 * The preview's pages read at the public base, so a page is compared with the page it replaces rather than reported as
 * moved by the preview's own base path. Every other file is already relative to the folder that deploys under the base.
 */
export function atPublicBase(head: Build, base: string): Build {
  return base === "" ? head : { ...head, pages: head.pages.map((page) => ({ ...page, url: underBase(page.url, base) })) };
}
