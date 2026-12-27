/**
 * `node scripts/support-policy.ts`: checks the support matrix in `support/matrix.json` against `SECURITY.md` and
 * `package.json`.
 *
 * The matrix is read by the closed version 1 reader, the rendered block in `SECURITY.md` must match the matrix, the
 * Node.js range must equal `engines.node`, and the current package version must be listed. Each problem prints as
 * `code location message` - `support/matrix.json#/pointer` for a matrix problem or `SECURITY.md:line:column` for a
 * document problem - and the process exits 1.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSupportPolicy, parseSupportMatrix } from "../src/support/policy.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const matrix = parseSupportMatrix(JSON.parse(readFileSync(join(ROOT, "support", "matrix.json"), "utf8")) as unknown);
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  version: string;
  engines?: { node?: string };
};
const report =
  matrix.matrix === undefined
    ? undefined
    : checkSupportPolicy(matrix.matrix, {
        packageVersion: manifest.version,
        nodeEngine: manifest.engines?.node ?? "",
        security: readFileSync(join(ROOT, "SECURITY.md"), "utf8"),
      });
const problems = report?.problems ?? matrix.problems;
for (const problem of problems) {
  const where =
    problem.line === undefined
      ? `support/matrix.json${problem.path === "" ? "" : `#${problem.path}`}`
      : `${problem.path}:${problem.line}:${problem.column ?? 1}`;
  console.error(`${problem.code} ${where} ${problem.message}`);
}
const releases = report?.releases.length ?? 0;
console.log(`support policy: ${releases} ${releases === 1 ? "release" : "releases"} checked, ${problems.length} problems`);
if (problems.length > 0) process.exitCode = 1;
