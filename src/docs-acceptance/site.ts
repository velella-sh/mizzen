/**
 * The documentation gates `mizzen check site` adds beyond the build's own: the generated documentation tables and the
 * documentation acceptance. Both read the site from disk and return positioned findings, so the command's dispatch stays
 * one call and the two documentation checks are exercised here, on their own.
 *
 * `readDocsAcceptanceManifest` and `readDocsAcceptanceReport` never throw; a malformed document is one positioned
 * `docs-acceptance.*` problem, so a broken declaration fails the check instead of crashing it.
 */
import type { Diagnostic } from "../contracts/index.ts";
import { docsTruthDiagnostics } from "../docs-truth/check.ts";
import { docsAcceptanceDiagnostics } from "./diagnostics.ts";
import {
  DOCS_ACCEPTANCE_MANIFEST,
  DOCS_ACCEPTANCE_REPORT_PATH,
  readDocsAcceptanceManifest,
  readDocsAcceptanceReport,
} from "./manifest.ts";

/** One problem at the top of the file that declares it, so a malformed document is never silently dropped. */
function at(file: string, code: string, message: string): Diagnostic {
  return { id: code, severity: "error", message, pos: { file, line: 1, column: 1, endLine: 1, endColumn: 1 } };
}

/**
 * Every documentation finding for the site at `root`: the generated tables that are stale or malformed, and the
 * acceptance's declared blocks — a failed proving test at its fence, an unverified block, and a document that did not
 * parse. A site with neither feature gets nothing.
 */
export async function docsSiteDiagnostics(root: string): Promise<Diagnostic[]> {
  const read = readDocsAcceptanceManifest(root);
  const report = readDocsAcceptanceReport(root);
  return [
    ...(await docsTruthDiagnostics(root)),
    ...(await docsAcceptanceDiagnostics(root, read.manifest, report.report)),
    ...read.problems.map((problem) => at(DOCS_ACCEPTANCE_MANIFEST, problem.code, problem.message)),
    ...report.problems.map((problem) => at(DOCS_ACCEPTANCE_REPORT_PATH, problem.code, problem.message)),
  ];
}
