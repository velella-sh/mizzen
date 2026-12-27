/**
 * The `acc-0214-stability-candidate` acceptance case (#2291): the epic's public entry points, the soak report and
 * `mizzen verify --soak`, run twice from the installed tarball over pinned real sites.
 *
 * The case copies two pinned real sites and their shared theme, runs `mizzen soak` on each so continuous builds record
 * the version 1 soak report, then verifies each built candidate twice with identical output. It also proves a failed
 * soak scenario is a positioned P1 finding, a tampered output file is a positioned candidate finding, and an unknown
 * soak field is refused with exit 2 and its JSON Pointer.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseContext } from "./cases.ts";

const FIXTURE = fileURLToPath(new URL("../../test/fixtures/verified-change/production-validation/", import.meta.url));
const SITES = ["docs", "handbook"] as const;

/** Copies the pinned real sites and their shared theme into `root`, keeping the config's relative theme path. */
function copyRealSites(root: string): void {
  mkdirSync(join(root, "sites"), { recursive: true });
  cpSync(join(FIXTURE, "theme"), join(root, "theme"), { recursive: true });
  for (const name of SITES) cpSync(join(FIXTURE, "sites", name), join(root, "sites", name), { recursive: true });
}

/** Runs the CLI and returns its result, failing the case on a non-zero exit. */
function ok(ctx: CaseContext, args: readonly string[], cwd = ctx.dir): string {
  const result = ctx.mizzen(args, cwd);
  assert.equal(result.status, 0, `${args.join(" ")} exited ${result.status}: ${result.stderr || result.stdout}`);
  return result.stdout;
}

export function acceptStabilityCandidate({ dir, mizzen }: CaseContext): string {
  const root = join(dir, "candidate");
  copyRealSites(root);

  const outputs: string[] = [];
  const observed: string[] = [];
  for (const name of SITES) {
    const site = join(root, "sites", name);
    const out = join(root, `${name}-out`);
    ok({ dir, mizzen }, ["soak", site, "--out", out, "--cycles", "1", "--concurrency", "4"]);
    const report = join(site, ".mizzen", "soak.json");
    const reportText = readFileSync(report, "utf8");
    assert.equal(JSON.parse(reportText).version, 1, "the soak report is version 1");
    const first = ok({ dir, mizzen }, ["verify", out, "--soak", report]);
    const second = ok({ dir, mizzen }, ["verify", out, "--soak", report]);
    assert.equal(second, first, "two candidate checks print the same bytes");
    assert.match(first.trim(), /^ok: stability candidate: build [0-9a-f]{64} matches soak reference [0-9a-f]{64} over 4 scenarios \(4 passed, 0 skipped\)$/);
    observed.push(reportText, first);
    outputs.push(out);
  }
  const evidence = createHash("sha256").update(observed.join("\0")).digest("hex");

  const firstSite = join(root, "sites", SITES[0]);
  const firstOut = outputs[0]!;
  const reportPath = join(firstSite, ".mizzen", "soak.json");
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
    digest: string;
    scenarios: { id: string; status: string; cycles: number; digest?: string; files?: number }[];
  };

  // A failed scenario is a P1 blocker, positioned at the source location the soak report recorded.
  const failed = join(root, "failed.json");
  writeFileSync(failed, `${JSON.stringify({
    ...report,
    scenarios: report.scenarios.map((scenario, index) => index === 0
      ? { id: scenario.id, status: "failed", cycles: 1, leaks: [{ kind: "staging", count: 1 }], pos: { file: ".mizzen/cache", line: 2, column: 3, endLine: 2, endColumn: 4 } }
      : scenario),
  }, null, 2)}\n`);
  const p1 = mizzen(["verify", firstOut, "--soak", failed], dir);
  assert.equal(p1.status, 1, "a failed scenario exits 1");
  assert.match(p1.stderr, /\.mizzen\/cache:2:3  stability-candidate\.scenario: /);

  // Unknown input is refused with its code, JSON Pointer, and line/column.
  const invalid = join(root, "invalid.json");
  writeFileSync(invalid, `${JSON.stringify({ ...report, extra: true }, null, 2)}\n`);
  const refused = mizzen(["verify", firstOut, "--soak", invalid], dir);
  assert.equal(refused.status, 2, "an unknown field exits 2");
  assert.match(refused.stderr, /invalid\.json:\d+:\d+  soak\.unknown-key \/extra:/);

  // A changed output file is a positioned candidate finding, not a pass.
  writeFileSync(join(firstOut, "index.html"), `${readFileSync(join(firstOut, "index.html"), "utf8")}tampered\n`);
  const changed = mizzen(["verify", firstOut, "--soak", reportPath], dir);
  assert.equal(changed.status, 1, "a tampered output exits 1");
  assert.match(changed.stderr, /index\.html:1:1  stability-candidate\.file: /);

  return `stability candidate verified ${SITES.length} real sites and ${SITES.length * report.scenarios.length} continuous-build scenarios twice from the installed package (evidence ${evidence}); a failed scenario exits 1, a tampered output exits 1, and an unknown field exits 2`;
}
