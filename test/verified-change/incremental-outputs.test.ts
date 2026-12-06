/**
 * `acc-0210-incremental-outputs` on the compiled package: `tsc` builds the package into a temporary folder outside the
 * repository, and the case runs the installed `mizzen` binary there, as a consumer does. A cold build writes a complete
 * plan, one edit writes a narrow plan, an unchanged build rebuilds nothing, and a second run of the same scenario writes
 * the same plan bytes — the epic's determinism promise from the artifact a user installs.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { acceptIncrementalOutputs } from "../../scripts/acceptance/incremental-outputs.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("acc-0210-incremental-outputs: the installed package writes a deterministic invalidation plan", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mizzen-incremental-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const installed = join(dir, "node_modules", "@velella", "mizzen");
  mkdirSync(join(installed, "bin"), { recursive: true });
  execFileSync(process.execPath, [join(ROOT, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json", "--outDir", join(installed, "dist")], { cwd: ROOT });
  copyFileSync(join(ROOT, "package.json"), join(installed, "package.json"));
  copyFileSync(join(ROOT, "bin/mizzen.js"), join(installed, "bin/mizzen.js"));
  symlinkSync(join(ROOT, "node_modules"), join(installed, "node_modules"), "junction");
  symlinkSync(join(ROOT, "schema"), join(installed, "schema"), "junction");

  const detail = acceptIncrementalOutputs({
    dir,
    mizzen: (args, cwd) => {
      const result = spawnSync(process.execPath, [join(installed, "bin/mizzen.js"), ...args], { cwd, encoding: "utf8" });
      return { status: result.status ?? 2, stdout: result.stdout, stderr: result.stderr };
    },
  });
  assert.match(detail, /cold plan complete.*one edit rebuilds 1.*unchanged build rebuilds nothing.*same plan bytes/);
});
