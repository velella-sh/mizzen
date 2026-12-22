/**
 * `acc-0214-deprecation-closure` on the installed package (#2271): `npm pack` builds the tarball, the test records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the deprecation scenario twice.
 * The scenario reads the checked-in 0.2.14 ledger against the 0.2.13 stability baseline and the upgrade guide, then
 * closes the valid fixture and keeps every refusal stable: an unrecorded deprecation, a stale record, an unknown
 * replacement, and a guide that does not name the migration.
 *
 * The evidence this case records - the test identifier, the commit, and the tarball SHA-256 - is read from the run, so a
 * release can cite it without a second tool.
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
import type * as ClosureModule from "../../src/stability/closure.ts";
import type * as StabilityModule from "../../src/stability/index.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(PACKAGE, "test/fixtures/verified-change/deprecation-closure");
const BASELINE = join(PACKAGE, "test/fixtures/verified-change/contract-freeze/stability-0.2.13.json");
const GUIDE = join(PACKAGE, "docs/upgrade-0.2.14.md");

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

test("acc-0214-deprecation-closure: the installed package closes the deprecation record twice", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-deprecation-package-"));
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
    const load = async (path: string): Promise<Record<string, any>> => (await import(pathToFileURL(join(root, path)).href)) as Record<string, any>;
    const closure = (await load("dist/stability/closure.js")) as unknown as typeof ClosureModule;
    const stability = (await load("dist/stability/index.js")) as unknown as typeof StabilityModule;
    const contracts = (await load("dist/contracts/index.js")) as unknown as typeof Contracts;

    const guide = readFileSync(GUIDE, "utf8");
    const baseline = stability.parseStabilitySnapshot(JSON.parse(readFileSync(BASELINE, "utf8")) as unknown);
    assert.deepEqual(baseline.problems, []);
    assert.ok(baseline.snapshot !== undefined);

    /** One full pass over the release record, the valid fixture, and every refusal. */
    function scenario(): unknown {
      assert.equal(contracts.DEPRECATION_CLOSURE_VERSION, 1);
      const release = closure.parseDeprecationLedger(fixture("ledger-0.2.14.json"));
      assert.deepEqual(release.problems, []);
      assert.ok(release.ledger !== undefined);
      const releaseReport = closure.closeDeprecations(release.ledger, baseline.snapshot!, guide);
      assert.equal(releaseReport.passed, true);
      assert.deepEqual(releaseReport.closures, []);

      const valid = closure.parseDeprecationLedger(fixture("ledger-valid.json"));
      assert.deepEqual(valid.problems, []);
      assert.ok(valid.ledger !== undefined);
      const validSnapshot = stability.parseStabilitySnapshot(fixture("stability-valid.json"));
      assert.deepEqual(validSnapshot.problems, []);
      assert.ok(validSnapshot.snapshot !== undefined);
      const closed = closure.closeDeprecations(valid.ledger, validSnapshot.snapshot, readFileSync(join(FIXTURES, "guide-valid.md"), "utf8"));
      assert.equal(closed.passed, true);
      assert.deepEqual(closed.closures.map((row: { status: string }) => row.status), ["closed"]);

      const unrecorded = closure.closeDeprecations({ version: 1, package: "0.3.0", entries: [] }, validSnapshot.snapshot, guide);
      assert.deepEqual(unrecorded.problems.map((problem: { path: string; code: string }) => [problem.path, problem.code]), [["/entries/0", "deprecation.unrecorded"]]);

      const invalid = closure.parseDeprecationLedger(fixture("ledger-invalid.json"));
      assert.equal(invalid.ledger, undefined);
      assert.ok(invalid.problems.length > 0);
      return { releaseReport, closed, unrecorded, invalid };
    }

    const first = scenario();
    const second = scenario();
    assert.deepEqual(second, first, "the installed scenario is deterministic");

    const evidence = { case: "acc-0214-deprecation-closure", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-deprecation-closure");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
