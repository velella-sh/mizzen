/**
 * The Documentation Acceptance runner: it resolves the manifest's checks against the site's real fences, runs the
 * repository test that proves each one, and folds the runner's TAP into the versioned `DocsAcceptanceReport`.
 *
 * Resolution reads each guide page from disk and parses it with the same Markdown pipeline a build uses, so a check
 * names a fence only when that `test` fence exists on the page at the line the build would report. It is deliberately
 * file-based, not model-based: `mizzen check site` and the acceptance script resolve the same spans from the same
 * source, so they cannot drift. An id with no fence is one `docs-acceptance.unknown-page` or `unknown-id` problem,
 * never a silent pass; the manifest reader already refuses an id declared twice.
 *
 * The tests run through `node --test` the same way the suite runs them, one invocation per distinct test file, so one
 * test can prove several fences and every fence gets its own outcome. A file's TAP decides its state: every recorded
 * test passed is `passed`, any failure is `failed` carrying the runner's first failure line, and a file that reported
 * nothing is `not-run`. The report is deterministic: same inputs, same bytes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type {
  DocsAcceptanceManifest,
  DocsAcceptanceProblem,
  DocsAcceptanceReport,
  DocsAcceptanceResult,
  DocsAcceptanceState,
} from "../contracts/index.ts";
import { DOCS_ACCEPTANCE_VERSION } from "../contracts/version.ts";
import { parseFrontMatter } from "../content/frontmatter.ts";
import { parseMarkdown } from "../markdown/parse.ts";
import { examplesIn } from "../markdown/plugins/example-fence.ts";
import { parseTap, type TapRecord } from "../testing/suites.ts";
import { serializeDocsAcceptanceReport } from "./manifest.ts";

/** One fence a check resolved to, with its exact span in the page's source file. */
export interface ResolvedFence {
  /** The guide's source file, relative to the site root. */
  readonly page: string;
  /** The fence's page-local id. */
  readonly id: string;
  /** The repository test that proves the command. */
  readonly test: string;
  /** The fence's span in its page, so a finding points at its own line. */
  readonly pos: { readonly file: string; readonly line: number; readonly column: number; readonly endLine: number; readonly endColumn: number };
}

/** What resolving a manifest against the site gives, and what it refused. */
export interface ResolvedFences {
  readonly fences: readonly ResolvedFence[];
  readonly problems: readonly DocsAcceptanceProblem[];
}

/** The fence ids on one page, read from its Markdown. `undefined` when the file cannot be read. */
async function fenceIdsOf(root: string, page: string): Promise<Map<string, ResolvedFence["pos"]> | undefined> {
  let text: string;
  try {
    text = readFileSync(join(root, page), "utf8");
  } catch {
    return undefined;
  }
  const front = parseFrontMatter(text, page);
  const tree = await parseMarkdown(front.body, front.bodyLine);
  const map = new Map<string, ResolvedFence["pos"]>();
  for (const example of examplesIn(tree)) {
    map.set(example.id, { file: page, line: example.pos.line, column: example.pos.column, endLine: example.pos.endLine, endColumn: example.pos.endColumn });
  }
  return map;
}

/**
 * Resolves every check in `manifest` against the guide pages under `root`. A page a check names must exist and carry a
 * `test` fence with that id; the resolved fence keeps the block's own source span, so a failing test points at it.
 */
export async function resolveChecks(root: string, manifest: DocsAcceptanceManifest): Promise<ResolvedFences> {
  const byPage = new Map<string, Map<string, ResolvedFence["pos"]> | undefined>();
  const fences: ResolvedFence[] = [];
  const problems: DocsAcceptanceProblem[] = [];

  for (const [index, check] of manifest.checks.entries()) {
    if (!byPage.has(check.page)) byPage.set(check.page, await fenceIdsOf(root, check.page));
    const ids = byPage.get(check.page);
    if (ids === undefined) {
      problems.push({
        path: `/checks/${index}/page`,
        code: "docs-acceptance.unknown-page",
        message: `The check names page "${check.page}", which is not a readable guide page in this site.`,
      });
      continue;
    }
    const pos = ids.get(check.id);
    if (pos === undefined) {
      problems.push({
        path: `/checks/${index}/id`,
        code: "docs-acceptance.unknown-id",
        message: `The check names block "${check.id}" on ${check.page}, which is not a \`test\` fence there.`,
      });
      continue;
    }
    fences.push({ page: check.page, id: check.id, test: check.test, pos });
  }

  return {
    fences,
    problems: problems.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0)),
  };
}

/** What one repository test reported. */
export interface DocsAcceptanceTestOutcome {
  /** The state the run observed. */
  readonly state: DocsAcceptanceState;
  /** The runner's first failure line, when the test failed. */
  readonly detail?: string;
}

/** Runs one repository test and reports its outcome. Default: `node --test` from the repository root. */
export type DocsAcceptanceTestRunner = (test: string, root: string) => DocsAcceptanceTestOutcome;

/** The state one TAP stream reports: any failure is `failed`, otherwise `passed`; an empty stream is `not-run`. */
export function stateOf(records: readonly TapRecord[]): DocsAcceptanceTestOutcome {
  if (records.length === 0) return { state: "not-run" };
  const failure = records.find((record) => !record.ok && !record.skip);
  if (failure !== undefined) {
    const detail = failure.detail === "" ? failure.name : `${failure.name}: ${failure.detail}`;
    return { state: "failed", detail };
  }
  return { state: "passed" };
}

/**
 * Runs every distinct test the resolved checks name, one `node --test` invocation per file, and returns its outcome by
 * test path. The environment clears `NODE_TEST_CONTEXT` so a nested run under `node --test` still reports, and the
 * working directory is `root` so a relative import in the test resolves as it does in the suite.
 */
export function runTests(tests: readonly string[], root: string): ReadonlyMap<string, DocsAcceptanceTestOutcome> {
  const outcomes = new Map<string, DocsAcceptanceTestOutcome>();
  for (const test of [...new Set(tests)].sort()) {
    const env = { ...process.env };
    delete env["NODE_TEST_CONTEXT"];
    const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", test], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      env,
    });
    outcomes.set(test, stateOf(parseTap(`${result.stdout ?? ""}${result.stderr ?? ""}`)));
  }
  return outcomes;
}

/** The report for one run: one result per resolved fence, in check order, from the run's outcomes. */
export function reportOf(
  fences: readonly ResolvedFence[],
  outcomes: ReadonlyMap<string, DocsAcceptanceTestOutcome>,
): DocsAcceptanceReport {
  const results: DocsAcceptanceResult[] = fences.map((fence) => {
    const outcome = outcomes.get(fence.test);
    const state = outcome?.state ?? "not-run";
    const detail = outcome?.detail;
    return {
      page: fence.page,
      id: fence.id,
      test: fence.test,
      state,
      ...(detail === undefined ? {} : { detail }),
    };
  });
  return { version: DOCS_ACCEPTANCE_VERSION, checks: results };
}

/**
 * Resolves the manifest's checks against the site at `siteRoot`, runs the tests that prove them from `repoRoot`, and
 * returns the report and any problems resolving raised. The two roots are distinct: a check's `page` is relative to the
 * site root, while its `test` is relative to the repository root, so the reader and the runner each resolve their side
 * from the folder that names it. A manifest whose checks all fail to resolve returns no report, so nothing claims a
 * block passed without a fence to point at.
 */
export async function runDocsAcceptance(
  siteRoot: string,
  manifest: DocsAcceptanceManifest,
  options: { readonly repoRoot: string; readonly runner?: DocsAcceptanceTestRunner },
): Promise<{ readonly report?: DocsAcceptanceReport; readonly problems: readonly DocsAcceptanceProblem[] }> {
  const resolved = await resolveChecks(siteRoot, manifest);
  if (resolved.fences.length === 0) return { problems: resolved.problems };
  const runner = options.runner ?? ((test, cwd) => runTests([test], cwd).get(test)!);
  const outcomes = new Map<string, DocsAcceptanceTestOutcome>();
  for (const fence of resolved.fences) {
    if (outcomes.has(fence.test)) continue;
    outcomes.set(fence.test, runner(fence.test, options.repoRoot));
  }
  return { report: reportOf(resolved.fences, outcomes), problems: resolved.problems };
}

/** The report as the canonical bytes a run writes. */
export function docsAcceptanceText(report: DocsAcceptanceReport): string {
  return serializeDocsAcceptanceReport(report);
}
