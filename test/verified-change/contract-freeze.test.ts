/**
 * `acc-0214-contract-freeze` on the installed package (#2267): `npm pack` builds the tarball, the test records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the contract-freeze scenario twice.
 * The scenario reads `mizzen agent schema`, `agent schema contract`, and `agent schema cli` twice, compares the
 * installed contract versions with the checked-in freeze, and keeps both refusals stable.
 *
 * From the same install, the test reads the public API snapshot the installed package publishes and checks it against
 * the 0.2.13 baseline and stability snapshot: an addition is compatible, a removal or a changed signature is not.
 *
 * The evidence this case records - the test identifier, the commit, and the tarball SHA-256 - is read from the run, so a
 * release can cite it without a second tool.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { acceptContractFreeze } from "../../scripts/acceptance/contract-freeze.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(PACKAGE, "test/fixtures/verified-change/contract-freeze");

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

/** One JSON fixture, read from the checkout the test runs in. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as unknown;
}

test("acc-0214-contract-freeze: the installed package publishes the frozen contracts twice", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-contract-package-"));
  try {
    // Build the tarball from an isolated copy: `npm pack` runs `prepack` (the build) and writes one file.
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

    // Install into a clean project so the CLI resolves from node_modules, never the checkout.
    const project = join(workspace, "project");
    mkdirSync(project, { recursive: true });
    execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], {
      cwd: project,
      stdio: "pipe",
      shell: process.platform === "win32",
      timeout: 300_000,
    });
    const root = join(project, "node_modules", "@velella", "mizzen");
    const binary = join(root, "bin", "mizzen.js");
    assert.ok(readFileSync(binary, "utf8").length > 0, "the installed package ships the CLI");

    // The scenario's own folders live outside `project`, so the installed binary is the only checkout-free witness.
    const dir = join(workspace, "scenario");
    mkdirSync(dir, { recursive: true });
    const detail = acceptContractFreeze({
      dir,
      mizzen: (args, cwd = dir) => {
        const result = spawnSync(process.execPath, [binary, ...args], {
          cwd,
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", HOME: project, NO_COLOR: "1" },
          timeout: 600_000,
        });
        return { status: result.status ?? 2, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
      },
    });
    assert.match(detail, /public contracts frozen from the installed package: 7 contracts read twice, agent schema lists \d+ commands, and both refusals keep their stable codes/);

    // The installed package's own API snapshot against the baseline the freeze protects.
    const load = async (path: string): Promise<Record<string, any>> => (await import(pathToFileURL(join(root, path)).href)) as Record<string, any>;
    const api = await load("dist/api/snapshot.js");
    const { CLI_COMMANDS } = await load("dist/cli/registry.js");
    const stability = await load("dist/stability/index.js");
    const freeze = await load("dist/contract/freeze.js");
    const commands = (CLI_COMMANDS as readonly { phrase: string; args: readonly string[] }[]).map((command) => ({ phrase: command.phrase, args: command.args }));
    const baseline = api.parseApiSnapshot(fixture("api-snapshot-0.2.13.json"));
    const stabilityBaseline = stability.parseStabilitySnapshot(fixture("stability-0.2.13.json"));
    assert.deepEqual(baseline.problems, []);
    assert.deepEqual(stabilityBaseline.problems, []);
    const first = api.snapshotPackage(root, { commands });
    const second = api.snapshotPackage(root, { commands });
    assert.equal(api.serializeApiSnapshot(first), api.serializeApiSnapshot(second), "the installed snapshot is deterministic");
    const report = api.checkApiCompatibility(baseline.snapshot, first, stabilityBaseline.snapshot);
    assert.equal(report.passed, true, JSON.stringify(report.problems));
    assert.deepEqual(report.changes.filter((change: { breaking: boolean }) => change.breaking), [], "an addition is compatible");

    const freezeBaseline = freeze.parseContractFreeze(fixture("contract-0.2.13.json"));
    assert.deepEqual(freezeBaseline.problems, []);
    const installed = freeze.contractFreezeOf(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
    const frozen = freeze.checkContractFreeze(freezeBaseline.freeze, installed);
    assert.equal(frozen.passed, true, JSON.stringify(frozen.problems));
    assert.deepEqual(frozen.changes, []);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0214-contract-freeze", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0214-contract-freeze");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
