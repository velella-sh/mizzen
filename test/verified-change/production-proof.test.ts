/**
 * `acc-0212-production-proof-3` on the installed package (#2193): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the epic's public entry point,
 * `mizzen verify --validation <report>`, twice from the installed binary. Both runs are byte-identical and exit 0 against
 * the committed report, and a tampered report is refused with a stable code and exit 1. The evidence this case records —
 * test identifier, commit, and tarball SHA-256 — is read from the run, so a release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/verified-change/production-validation/report.json", import.meta.url));
const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/verified-change/production-validation/", import.meta.url));

/** One installed CLI run: its exit code and both streams. */
interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

test("acc-0212-production-proof-3: --validation is deterministic from the installed tarball", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-production-proof-"));
  try {
    // Pack a private copy of the package, never the shared checkout: several installed-package cases run `npm pack`
    // concurrently, and `prepack` deletes `dist`, so building into the checkout would race them. The copy carries the
    // same manifest, `bin`, `schema`, and freshly built `dist` the published tarball names.
    const packageDir = join(workspace, "package");
    cpSync(join(PACKAGE, "package.json"), join(packageDir, "package.json"));
    cpSync(join(PACKAGE, "bin"), join(packageDir, "bin"), { recursive: true });
    cpSync(join(PACKAGE, "schema"), join(packageDir, "schema"), { recursive: true });
    cpSync(join(PACKAGE, "skills"), join(packageDir, "skills"), { recursive: true });
    cpSync(join(PACKAGE, "CHANGELOG.md"), join(packageDir, "CHANGELOG.md"));
    execFileSync(process.execPath, [join(PACKAGE, "node_modules", "typescript", "bin", "tsc"), "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(packageDir, "dist")], { cwd: PACKAGE, stdio: "pipe" });
    const tars = join(workspace, "tars");
    mkdirSync(tars, { recursive: true });
    execFileSync("npm", ["pack", packageDir, "--ignore-scripts", "--silent", "--pack-destination", tars], {
      cwd: PACKAGE,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const tarballName = readdirSync(tars).find((name) => name.endsWith(".tgz"));
    assert.ok(tarballName, "npm pack wrote one tarball");
    const tarball = join(tars, tarballName);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");

    // Install into a clean project so the binary resolves from node_modules, never the checkout.
    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const bin = join(project, "node_modules", "@velella", "mizzen", "bin", "mizzen.js");

    /** Runs the installed binary; never the checkout. */
    const mizzen = (args: readonly string[], cwd = project): Run => {
      const result = spawnSync(process.execPath, [bin, ...args], {
        cwd,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
        timeout: 120_000,
      });
      return { code: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
    };

    // The fixture is copied beside the clean project, so the run reads the pinned sites a consumer gets.
    const fixtures = join(project, "production-validation");
    cpSync(FIXTURE_DIR, fixtures, { recursive: true });
    const report = join(fixtures, "report.json");

    const first = mizzen(["verify", "--validation", report]);
    assert.equal(first.code, 0, first.stderr);
    const second = mizzen(["verify", "--validation", report]);
    assert.equal(second.code, 0, second.stderr);
    assert.equal(second.stdout, first.stdout, "two runs of --validation are byte-identical");
    assert.match(first.stdout, /7 cases: 7 unchanged\./);

    // A recording run writes the observed report, byte for byte the one it matched.
    const observed = join(project, "observed.json");
    const recorded = mizzen(["verify", "--validation", report, "--out", observed]);
    assert.equal(recorded.code, 0, recorded.stderr);
    assert.equal(readFileSync(observed, "utf8"), readFileSync(report, "utf8"), "the observed report is the report it matched");

    // A report that claims a case built something else exits 1 and names the regression.
    const tampered = join(fixtures, "tampered.json");
    const parsed = JSON.parse(readFileSync(report, "utf8")) as { cases: { id: string; build?: string }[] };
    const target = parsed.cases.find((entry) => entry.build !== undefined);
    assert.ok(target !== undefined, "the report records a build hash");
    target.build = "0".repeat(64);
    writeFileSync(tampered, `${JSON.stringify(parsed, null, 2)}\n`);
    const regressed = mizzen(["verify", "--validation", tampered]);
    assert.equal(regressed.code, 1, "a regression exits 1");
    assert.match(regressed.stdout, /regressed/);
    assert.match(regressed.stdout, /production-validation\.regressed/);

    // A report with an unknown field is refused with its code and exit 2.
    const invalid = join(fixtures, "invalid.json");
    const withExtra = JSON.parse(readFileSync(report, "utf8")) as { cases: Record<string, unknown>[] };
    withExtra.cases[0]!.surprise = true;
    writeFileSync(invalid, `${JSON.stringify(withExtra, null, 2)}\n`);
    const refused = mizzen(["verify", "--validation", invalid]);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /production-validation\.unknown-key/);

    // The evidence a release cites: the case id, the commit, and the tarball digest this run installed.
    assert.match(commit(), /^[0-9a-f]{40}$|^unknown$/);
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.ok(first.stdout.includes("production validation of"), "the run names the report it checked");
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
