/**
 * The support policy this repository publishes: `support/matrix.json` parses to its own canonical bytes, agrees with
 * `package.json` `engines.node` and the current version, and the rendered block in `SECURITY.md` matches it. The
 * checked-in policy passes with no problems, and `scripts/support-policy.ts` reports the same clean result.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkSupportPolicy, parseSupportMatrix, serializeSupportMatrix } from "../src/support/policy.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MANIFEST = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  version: string;
  engines?: { node?: string };
};

test("the checked-in matrix parses canonically and agrees with package.json and SECURITY.md", () => {
  const text = readFileSync(join(ROOT, "support", "matrix.json"), "utf8");
  const parsed = parseSupportMatrix(JSON.parse(text) as unknown);
  assert.deepEqual(parsed.problems, []);
  assert.ok(parsed.matrix !== undefined);
  assert.equal(serializeSupportMatrix(parsed.matrix), text, "the matrix is in canonical JSON bytes");
  assert.equal(parsed.matrix.node, MANIFEST.engines?.node, "the matrix Node.js range matches engines.node");

  const report = checkSupportPolicy(parsed.matrix, {
    packageVersion: MANIFEST.version,
    nodeEngine: MANIFEST.engines?.node ?? "",
    security: readFileSync(join(ROOT, "SECURITY.md"), "utf8"),
  });
  assert.equal(report.passed, true, JSON.stringify(report.problems));
  assert.ok(report.releases.some((release) => release.version === MANIFEST.version), "the current version is listed");
});

test("SECURITY.md links the public contract and the matrix, and scripts/support-policy.ts passes", () => {
  const security = readFileSync(join(ROOT, "SECURITY.md"), "utf8");
  assert.ok(security.includes("docs/support-policy.md"), "SECURITY.md links the contract");
  assert.ok(security.includes("support/matrix.json"), "SECURITY.md links the machine-readable matrix");
  const stdout = execFileSync(process.execPath, [join(ROOT, "scripts", "support-policy.ts")], { cwd: ROOT, encoding: "utf8" });
  assert.match(stdout, /support policy: \d+ releases? checked, 0 problems/);
});
