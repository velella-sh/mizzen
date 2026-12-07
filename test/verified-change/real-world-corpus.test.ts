/**
 * `acc-0210-real-world-corpus-3` on the installed package (#2100): `npm pack` builds the tarball, the case records its
 * SHA-256, installs it into a clean project with no checkout on the path, and runs the epic's two public entry points —
 * `mizzen import --corpus <manifest>` and `mizzen import <name> <dir> --proof-card <file>` — twice from the installed
 * binary. Both runs are byte-identical and exit 0 against the committed baseline, and a tampered baseline is refused with
 * a stable code and exit 1. The evidence this case records — test identifier, commit, and tarball SHA-256 — is read from
 * the run, so a release can cite it without a second tool.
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
const FIXTURE = fileURLToPath(new URL("../fixtures/verified-change/real-world-corpus/", import.meta.url));
const PROOF_SOURCE = fileURLToPath(new URL("../fixtures/verified-change/migration-proof-card/source/", import.meta.url));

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

test("acc-0210-real-world-corpus-3: --corpus and --proof-card are deterministic from the installed tarball", () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-real-world-corpus-"));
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

    // The corpus fixture is copied beside the clean project, so the run reads the pinned snapshots a consumer gets.
    const corpus = join(project, "corpus");
    cpSync(FIXTURE, corpus, { recursive: true });
    const baseline = join(corpus, "baseline.json");

    const first = mizzen(["import", "--corpus", baseline]);
    assert.equal(first.code, 0, first.stderr);
    const second = mizzen(["import", "--corpus", baseline]);
    assert.equal(second.code, 0, second.stderr);
    assert.equal(second.stdout, first.stdout, "two runs of --corpus are byte-identical");
    assert.match(first.stdout, /5 cases: 5 unchanged\./);

    // The proof card entry point on the checked-in plain source, twice, from the installed binary.
    const source = join(project, "source");
    cpSync(PROOF_SOURCE, source, { recursive: true });
    const cardOne = join(project, "card-one.json");
    const cardTwo = join(project, "card-two.json");
    const proofOne = mizzen(["import", "plain", source, "--proof-card", cardOne]);
    assert.equal(proofOne.code, 0, proofOne.stderr);
    const proofTwo = mizzen(["import", "plain", source, "--proof-card", cardTwo]);
    assert.equal(proofTwo.code, 0, proofTwo.stderr);
    assert.equal(readFileSync(cardTwo, "utf8"), readFileSync(cardOne, "utf8"), "two runs of --proof-card write the same bytes");
    const card = JSON.parse(readFileSync(cardOne, "utf8")) as { format: string; complete: boolean };
    assert.equal(card.format, "mizzen-migration-proof-card");
    assert.equal(card.complete, false, "the fixture has a manual item");

    // A tampered baseline claims a case carried more than it does; the check exits 1 and names the regression.
    const tampered = join(corpus, "tampered.json");
    const parsed = JSON.parse(readFileSync(baseline, "utf8")) as { cases: { accuracy: { files: { full: number } } }[] };
    parsed.cases[0]!.accuracy.files.full += 5;
    writeFileSync(tampered, `${JSON.stringify(parsed, null, 2)}\n`);
    const regressed = mizzen(["import", "--corpus", tampered]);
    assert.equal(regressed.code, 1, "a regression exits 1");
    assert.match(regressed.stdout, /regressed/);
    assert.match(regressed.stdout, /real-world-corpus\.regressed/);

    // The scenario's recorded evidence. A release can cite these three values, so the case is reproducible.
    const evidence = { case: "acc-0210-real-world-corpus-3", commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0210-real-world-corpus-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[a-f0-9]{64}$/);
    process.stderr.write(`\n${evidence.case}: commit ${evidence.commit}, tarball ${evidence.tarballSha256}\n`);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
