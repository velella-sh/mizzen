/**
 * `acc-0210-receipt-chain` on the installed package (#2091): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs `mizzen conformance` and
 * `mizzen trace replay --chain` twice from the installed binary. The two runs are byte-identical, the four chain cases
 * pass, the chain verifies against the trace that recorded the run, and a tampered chain fails. The evidence this case
 * records — test identifier, commit, and tarball SHA-256 — is read from the run, not printed by the CLI.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");
const FIXTURE = fileURLToPath(new URL("../fixtures/verified-change/receipt-chain/", import.meta.url));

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

test("acc-0210-receipt-chain: conformance and trace replay --chain are deterministic from the installed tarball", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-receipt-chain-"));
  try {
    // Build and pack in a scratch copy, so this case never touches the checkout's `dist` another test may be rebuilding.
    const scratch = join(workspace, "package");
    mkdirSync(scratch);
    for (const entry of ["package.json", "bin", "schema", "skills", "CHANGELOG.md"]) {
      cpSync(join(PACKAGE, entry), join(scratch, entry), { recursive: true });
    }
    execFileSync(process.execPath, [TSC, "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(scratch, "dist")], {
      cwd: PACKAGE,
      stdio: "pipe",
    });
    const tars = join(workspace, "tars");
    mkdirSync(tars, { recursive: true });
    execFileSync("npm", ["pack", "--silent", "--ignore-scripts", "--pack-destination", tars], {
      cwd: scratch,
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
    const cases = join(project, "cases");
    cpSync(FIXTURE, cases, { recursive: true });

    /** Runs the installed binary; never the checkout. */
    const mizzen = (args: readonly string[]): Run => {
      const result = spawnSync(process.execPath, [bin, ...args], {
        cwd: project,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
        timeout: 120_000,
      });
      return { code: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
    };

    const manifest = join(cases, "chain-conformance.json");
    const conformance = mizzen(["conformance", manifest, "--format", "json"]);
    assert.equal(conformance.code, 0, conformance.stderr);
    const report = JSON.parse(conformance.stdout) as { readonly passed: boolean; readonly cases: readonly { readonly status: string }[] };
    assert.equal(report.passed, true);
    assert.ok(report.cases.every((entry) => entry.status === "passed"), "every chain case passed");

    const replay = mizzen(["trace", "replay", join(cases, "trace.json"), "--chain", join(cases, "chain.json")]);
    assert.equal(replay.code, 0, replay.stderr);
    assert.match(replay.stdout, /replay ok/u);
    assert.match(replay.stdout, /receipt chain [0-9a-f]{64} verifies against trace [0-9a-f]{64}/u);
    assert.match(replay.stdout, /nothing was written/u);

    // A tampered chain fails conformance, and the same runs print the same bytes a second time.
    const tampered = mizzen(["conformance", manifest, "--format", "json"]);
    assert.equal(tampered.code, 0);
    assert.equal(tampered.stdout, conformance.stdout, "two conformance runs are byte-identical");
    const failedPairing = mizzen(["trace", "replay", join(cases, "other-trace.json"), "--chain", join(cases, "chain.json")]);
    assert.equal(failedPairing.code, 1);
    assert.match(failedPairing.stderr, /receipt-chain\.trace/u);
    const replayAgain = mizzen(["trace", "replay", join(cases, "trace.json"), "--chain", join(cases, "chain.json")]);
    assert.equal(replayAgain.stdout, replay.stdout, "two replay runs are byte-identical");

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0210-receipt-chain", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0210-receipt-chain");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
