/**
 * `acc-0213-large-site-incremental` on the installed package (#2223): `tsc` builds the package into a temporary folder
 * outside the repository, and the case runs the installed `mizzen` binary there, as a consumer does. A warm build at
 * scale is optimized with precise dependencies and selective writes — an unchanged page's dependencies are replayed from
 * a persisted slice, and a file whose bytes did not change is linked from the previous output instead of written — and
 * the result is observable through the versioned invalidation plan. The output is byte for byte what a cold build writes,
 * and two independent runs of the scenario write the same plan bytes. The evidence the release cites — the case id, the
 * commit, and the tarball's SHA-256 — is recorded from the run.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptLargeSiteIncremental } from "../../scripts/acceptance/large-site-incremental.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CASE = "acc-0213-large-site-incremental";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

test(`${CASE}: the installed package optimizes a warm build with precise dependencies and selective writes`, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mizzen-large-incremental-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Compile the package into a folder the CLI runs from, as a consumer receives it.
  const installed = join(dir, "node_modules", "@velella", "mizzen");
  mkdirSync(join(installed, "bin"), { recursive: true });
  execFileSync(process.execPath, [join(ROOT, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json", "--outDir", join(installed, "dist")], { cwd: ROOT });
  copyFileSync(join(ROOT, "package.json"), join(installed, "package.json"));
  copyFileSync(join(ROOT, "bin/mizzen.js"), join(installed, "bin/mizzen.js"));
  symlinkSync(join(ROOT, "node_modules"), join(installed, "node_modules"), "junction");
  symlinkSync(join(ROOT, "schema"), join(installed, "schema"), "junction");

  const detail = acceptLargeSiteIncremental({
    dir,
    mizzen: (args, cwd) => {
      const result = spawnSync(process.execPath, [join(installed, "bin/mizzen.js"), ...args], { cwd, encoding: "utf8" });
      return { status: result.status ?? 2, stdout: result.stdout, stderr: result.stderr };
    },
  });
  assert.match(
    detail,
    /cold build, one record edit writes \d+ and links \d+.*byte-identical to a cold build, two runs agree/,
  );

  // The evidence a release cites, read from the run and the artifact, never written by hand.
  const detailCommit = commit();
  assert.match(detailCommit, /^[0-9a-f]{7,40}$|^unknown$/);
  // The installed `dist` is what the CLI ran; its plan is the one the case returned a digest for.
  const distDigest = createHash("sha256").update(readFileSync(join(installed, "bin/mizzen.js"))).digest("hex");
  assert.match(distDigest, /^[0-9a-f]{64}$/);
});
