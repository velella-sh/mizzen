/**
 * The acceptance findings `mizzen check site` adds to its own diagnostics.
 *
 * The report says, per declared check, whether the repository test that proves its guide command passed, failed, or did
 * not run. This module attaches each outcome to the fence it names, resolved from the same source the runner reads, so
 * a failure points at the exact line a reader would open rather than at a manifest entry.
 *
 * - `docs-acceptance.failed`: the proving test failed. This is an **error**, because the guide's command did not work
 *   against the installed package; `mizzen check` exits `1`.
 * - `docs-acceptance.not-run`: the proving test did not run, so the block is unverified. This is **info**, so a site
 *   that has not run the tests yet still builds; it never claims a block passed without evidence.
 * - `docs-acceptance.no-report`: the manifest declares checks but no report exists. This is **info** at the manifest,
 *   saying to run the acceptance so the checks are observable.
 *
 * A passing check adds no finding, and a site with no manifest gets nothing. The position is always the fence's span, so
 * the finding and the block move together.
 */
import type { Diagnostic, DocsAcceptanceManifest, DocsAcceptanceReport, SourcePos } from "../contracts/index.ts";
import { DOCS_ACCEPTANCE_MANIFEST } from "./manifest.ts";
import { resolveChecks } from "./run.ts";

/** The stable id of a failed acceptance check. */
export const DOCS_ACCEPTANCE_FAILED_ID = "docs-acceptance.failed";

/** The stable id of an acceptance check whose proving test did not run. */
export const DOCS_ACCEPTANCE_NOT_RUN_ID = "docs-acceptance.not-run";

/** The stable id of a site whose manifest declares checks but which has no report. */
export const DOCS_ACCEPTANCE_NO_REPORT_ID = "docs-acceptance.no-report";

/** Names the block and where it is. */
function where(page: string, id: string, pos: SourcePos | undefined): string {
  return pos === undefined ? `block "${id}" on ${page}` : `block "${id}" on ${page} at ${pos.file}:${pos.line}`;
}

/** The detail after a colon, or nothing when a check reported none. */
function because(detail: string | undefined): string {
  return detail === undefined || detail === "" ? "" : `: ${detail}`;
}

/**
 * The findings for the site at `root`: `failed` errors and `not-run` info findings at their fences, plus one
 * `no-report` info finding at the manifest when it declares checks but nothing has run. A site with no manifest gets
 * nothing, and a passing check adds no finding.
 */
export async function docsAcceptanceDiagnostics(
  root: string,
  manifest: DocsAcceptanceManifest | undefined,
  report: DocsAcceptanceReport | undefined,
): Promise<Diagnostic[]> {
  if (manifest === undefined || manifest.checks.length === 0) return [];

  if (report === undefined) {
    return [
      {
        id: DOCS_ACCEPTANCE_NO_REPORT_ID,
        severity: "info",
        message: `The site declares ${manifest.checks.length} documentation acceptance check${manifest.checks.length === 1 ? "" : "s"} but has no report.`,
        pos: { file: DOCS_ACCEPTANCE_MANIFEST, line: 1, column: 1, endLine: 1, endColumn: 1 },
        help: "Run the documentation acceptance to prove the declared blocks, then check again.",
      },
    ];
  }

  const resolved = await resolveChecks(root, manifest);
  const byKey = new Map(report.checks.map((result) => [`${result.page}\0${result.id}`, result]));

  const diagnostics: Diagnostic[] = [];
  for (const fence of resolved.fences) {
    const result = byKey.get(`${fence.page}\0${fence.id}`);
    const pos: SourcePos = fence.pos;
    if (result === undefined || result.state === "not-run") {
      const reason = result === undefined ? `no result was reported for ${fence.test}` : because(result.detail);
      diagnostics.push({
        id: DOCS_ACCEPTANCE_NOT_RUN_ID,
        severity: "info",
        message: `The acceptance check for ${where(fence.page, fence.id, pos)} was not run${reason}.`,
        pos,
        help: `Run ${fence.test} so the block's command is verified against the installed package.`,
      });
      continue;
    }
    if (result.state === "passed") continue;
    diagnostics.push({
      id: DOCS_ACCEPTANCE_FAILED_ID,
      severity: "error",
      message: `The acceptance check for ${where(fence.page, fence.id, pos)} failed in ${fence.test}${because(result.detail)}.`,
      pos,
      help: "Fix the block's command or the test that proves it, then run the acceptance again.",
    });
  }
  return diagnostics;
}
