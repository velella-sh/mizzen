/**
 * `acc-0214-debt-closure` on the installed package (#2287): `npm pack` builds the tarball, the test records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the debt scenario twice.
 * The scenario reads the checked-in 0.2.14 ledger against the repository's own `shortcut:` markers, closes the valid
 * fixture, keeps a hidden marker and a missing marker positioned, and keeps every ledger refusal stable.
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
import type * as DebtModule from "../../src/gates/debt.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(PACKAGE, "test/fixtures/verified-change/debt-closure");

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

test("acc-0214-debt-closure: the installed package reviews the debt ledger twice", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-debt-package-"));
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
    const debt = (await load("dist/gates/debt.js")) as unknown as typeof DebtModule;
    const contracts = (await load("dist/contracts/index.js")) as unknown as typeof Contracts;

    /** One full pass over the release ledger, the valid fixture, and every review refusal. */
    function scenario(): unknown {
      assert.equal(contracts.DEBT_CLOSURE_VERSION, 1);
      const release = debt.parseDebtLedger(fixture("ledger-0.2.14.json"));
      assert.deepEqual(release.problems, []);
      assert.ok(release.ledger !== undefined);
      const markers = debt.collectShortcutMarkers(PACKAGE, release.ledger.scope);
      const releaseReport = debt.reviewDebt(release.ledger, markers);
      assert.equal(releaseReport.outcome, "closed");
      assert.deepEqual(releaseReport.problems, []);
      assert.equal(releaseReport.entries.length, release.ledger.entries.length);

      const valid = debt.parseDebtLedger(fixture("ledger-valid.json"));
      assert.deepEqual(valid.problems, []);
      assert.ok(valid.ledger !== undefined);
      const sample = debt.scanShortcutMarkers(fixtureText("sample.ts.txt"), "src/sample.ts");
      const closed = debt.reviewDebt(valid.ledger, sample);
      assert.equal(closed.outcome, "closed");

      const hidden = debt.reviewDebt({ ...valid.ledger, entries: [] }, sample);
      assert.equal(hidden.outcome, "open");
      assert.deepEqual(
        hidden.problems.map((problem: { path: string; line?: number; column?: number; code: string }) => [problem.path, problem.line ?? 0, problem.column ?? 0, problem.code]),
        [["src/sample.ts", 2, 4, "debt.hidden-shortcut"]],
      );
      const missing = debt.reviewDebt(valid.ledger, []);
      assert.deepEqual(
        missing.problems.map((problem: { path: string; line?: number; column?: number; code: string }) => [problem.path, problem.line ?? 0, problem.column ?? 0, problem.code]),
        [["src/sample.ts", 2, 4, "debt.missing-shortcut"]],
      );

      const invalid = debt.parseDebtLedger(fixture("ledger-invalid.json"));
      assert.equal(invalid.ledger, undefined);
      assert.ok(invalid.problems.length > 0);
      return { releaseReport, closed, hidden, missing, invalid };
    }

    const first = scenario();
    const second = scenario();
    assert.deepEqual(second, first, "the installed scenario is deterministic");

    const evidence = { case: "acc-0214-debt-closure", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-debt-closure");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
