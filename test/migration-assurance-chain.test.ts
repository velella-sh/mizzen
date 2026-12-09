/**
 * `acc-0212-migration-assurance-2`: the upgrade window from 0.2.9 through the current candidate preserves URLs, content,
 * and order, and the state before each step stays restorable.
 *
 * The evidence is the committed compatibility baselines: `fixtures/compat-0.2.9` and `fixtures/compat-0.2.10` record
 * every public file's SHA-256, each page's canonical link, the redirects, and the sitemap of the release that shipped
 * them. This builds the same site once with this checkout, snapshots its output the same way, and runs the migration
 * assurance between each recorded release and the candidate — and between the two recorded releases. Every step is
 * lossless when its addresses, content, and order match and the earlier state reproduces its fingerprint, which is
 * exactly what an upgrade from 0.2.9 through 0.2.12 must prove.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { snapshotOutput, type ReleaseSnapshot } from "../scripts/release-compat.ts";
import { version } from "../src/index.ts";
import { assuranceOf, migrationAssuranceJson } from "../src/migration/assurance.ts";
import { surfaceFromReleaseSnapshot, type ReleaseSnapshotLike } from "../src/migration/surface.ts";

const SITE = fileURLToPath(new URL("../fixtures/compat-0.2.4/site", import.meta.url));
const THEME = fileURLToPath(new URL("../fixtures/compat-0.2/theme", import.meta.url));
const BIN = fileURLToPath(new URL("../bin/mizzen.ts", import.meta.url));

/** A recorded release's baseline, read as the snapshot its README says it holds. */
function baseline(name: string): ReleaseSnapshot {
  return JSON.parse(readFileSync(new URL(`../fixtures/${name}/baseline.json`, import.meta.url), "utf8")) as ReleaseSnapshot;
}

/** Builds the compatibility site with this checkout and returns its snapshot, labelled `candidate`. */
function candidateSnapshot(): ReleaseSnapshot {
  const parent = mkdtempSync(join(tmpdir(), "migration-assurance-chain-"));
  try {
    cpSync(SITE, join(parent, "site"), { recursive: true });
    execFileSync(process.execPath, [BIN, "build", "site", "--out", "out", "--theme", THEME], { cwd: parent, stdio: "pipe" });
    return { ...snapshotOutput(join(parent, "out"), version), engine: "candidate" };
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

test("the upgrade from each recorded release to the candidate is lossless", () => {
  const candidate = candidateSnapshot();
  const steps: { from: string; to: string; before: ReleaseSnapshotLike; after: ReleaseSnapshotLike }[] = [
    { from: "0.2.9", to: "0.2.10", before: baseline("compat-0.2.9"), after: baseline("compat-0.2.10") },
    { from: "0.2.9", to: "candidate", before: baseline("compat-0.2.9"), after: candidate },
    { from: "0.2.10", to: "candidate", before: baseline("compat-0.2.10"), after: candidate },
  ];
  for (const step of steps) {
    const record = assuranceOf({
      source: "diff",
      before: surfaceFromReleaseSnapshot(step.before),
      after: surfaceFromReleaseSnapshot(step.after),
    });
    assert.equal(
      record.passed,
      true,
      `${step.from} -> ${step.to} is not lossless:\n${migrationAssuranceJson(record)}`,
    );
    assert.deepEqual(record.findings, [], `${step.from} -> ${step.to} has no findings`);
    for (const category of record.categories) {
      assert.equal(category.status, "preserved", `${step.from} -> ${step.to}: ${category.category}`);
    }
  }
});

test("the candidate reproduces the addresses the recorded releases published", () => {
  const early = surfaceFromReleaseSnapshot(baseline("compat-0.2.9"));
  const late = surfaceFromReleaseSnapshot(baseline("compat-0.2.10"));
  const candidate = surfaceFromReleaseSnapshot(candidateSnapshot());
  assert.deepEqual(candidate.urls, early.urls, "the candidate publishes the same addresses as 0.2.9, in order");
  assert.deepEqual(candidate.urls, late.urls, "the candidate publishes the same addresses as 0.2.10, in order");
  assert.deepEqual(candidate.hashes, early.hashes, "every address keeps its 0.2.9 bytes");
  assert.deepEqual(candidate.hashes, late.hashes, "every address keeps its 0.2.10 bytes");
});

test("the record a step writes is the same for the same two baselines", () => {
  const before = surfaceFromReleaseSnapshot(baseline("compat-0.2.9"));
  const after = surfaceFromReleaseSnapshot(baseline("compat-0.2.10"));
  const one = migrationAssuranceJson(assuranceOf({ source: "diff", before, after }));
  const two = migrationAssuranceJson(assuranceOf({ source: "diff", before: surfaceFromReleaseSnapshot(baseline("compat-0.2.9")), after }));
  assert.equal(one, two, "two runs over the same baselines write identical bytes");
});
