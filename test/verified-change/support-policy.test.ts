/**
 * `acc-0214-support-policy` on the installed package (#2283): the package is compiled and packed in a scratch copy,
 * the tarball's SHA-256 is recorded, and it is installed into a clean project with no checkout on the path. The
 * installed module then checks the checked-in `support/matrix.json` against `SECURITY.md` and `package.json`, closes
 * the valid and stale fixtures, keeps the invalid fixture refused, and the whole scenario runs twice with the same
 * report.
 *
 * The evidence this case records - the test identifier, the commit, and the tarball SHA-256 - is read from the run, so
 * a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as Contracts from "../../src/contracts/index.ts";
import type * as PolicyModule from "../../src/support/policy.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(PACKAGE, "test/fixtures/support-policy");

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/**
 * Copies the build inputs into an isolated package folder. `npm pack` runs `prepack` there, so two pack tests in one
 * test shard never rebuild or remove the shared `dist` at the same time.
 */
function writePackage(workspace: string): string {
  const source = join(workspace, "package");
  mkdirSync(source, { recursive: true });
  for (const entry of ["src", "bin", "schema", "skills"]) {
    cpSync(join(PACKAGE, entry), join(source, entry), { recursive: true });
  }
  for (const file of ["package.json", "tsconfig.json", "tsconfig.build.json", "CHANGELOG.md"]) {
    cpSync(join(PACKAGE, file), join(source, file));
  }
  symlinkSync(join(PACKAGE, "node_modules"), join(source, "node_modules"), "junction");
  return source;
}

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as unknown;
}

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

test("acc-0214-support-policy: the installed package checks SECURITY.md and the support matrix twice", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-support-policy-"));
  try {
    const tars = join(workspace, "tars");
    mkdirSync(tars, { recursive: true });
    execFileSync("npm", ["pack", "--silent", "--pack-destination", tars], {
      cwd: writePackage(workspace),
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const tarballName = readdirSync(tars).find((name) => name.endsWith(".tgz"));
    assert.ok(tarballName, "npm pack wrote one tarball");
    const tarball = join(tars, tarballName);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");

    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const root = join(project, "node_modules", "@velella", "mizzen");
    const load = async (path: string): Promise<Record<string, any>> =>
      (await import(pathToFileURL(join(root, path)).href)) as Record<string, any>;
    const policy = (await load("dist/support/policy.js")) as unknown as typeof PolicyModule;
    const contracts = (await load("dist/contracts/index.js")) as unknown as typeof Contracts;

    const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as {
      version: string;
      engines: { node: string };
    };
    const matrixText = readFileSync(join(PACKAGE, "support/matrix.json"), "utf8");
    const security = readFileSync(join(PACKAGE, "SECURITY.md"), "utf8");

    /** One full pass over the checked-in policy, the valid and stale fixtures, and the invalid fixture. */
    function scenario(): unknown {
      assert.equal(contracts.SUPPORT_POLICY_VERSION, 1);
      const repo = policy.parseSupportMatrix(JSON.parse(matrixText) as unknown);
      assert.deepEqual(repo.problems, []);
      assert.ok(repo.matrix !== undefined);
      assert.equal(policy.serializeSupportMatrix(repo.matrix), matrixText, "the installed module writes the matrix bytes");
      const report = policy.checkSupportPolicy(repo.matrix, {
        packageVersion: manifest.version,
        nodeEngine: manifest.engines.node,
        security,
      });
      assert.equal(report.passed, true, JSON.stringify(report.problems));

      const valid = policy.parseSupportMatrix(fixture("matrix-valid.json"));
      assert.deepEqual(valid.problems, []);
      assert.ok(valid.matrix !== undefined);
      const validReport = policy.checkSupportPolicy(valid.matrix, {
        packageVersion: "0.2.13",
        nodeEngine: ">=24",
        security: fixtureText("security-valid.md"),
      });
      assert.equal(validReport.passed, true, JSON.stringify(validReport.problems));
      assert.equal(validReport.releases.length, 2);

      const stale = policy.checkSupportPolicy(valid.matrix, {
        packageVersion: "0.2.13",
        nodeEngine: ">=25",
        security: fixtureText("security-stale.md"),
      });
      assert.equal(stale.passed, false);
      assert.deepEqual(
        stale.problems.map((problem) => [problem.path, problem.code, problem.line, problem.column]),
        [
          ["/node", "support.node-mismatch", undefined, undefined],
          ["SECURITY.md", "support.security-mismatch", 9, 1],
        ],
      );

      const invalid = policy.parseSupportMatrix(fixture("matrix-invalid.json"));
      assert.equal(invalid.matrix, undefined);
      assert.ok(invalid.problems.length > 0);
      return { report, validReport, stale, invalid };
    }

    const first = scenario();
    const second = scenario();
    assert.deepEqual(second, first, "the installed scenario reports the same bytes twice");

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0214-support-policy", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-support-policy");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
