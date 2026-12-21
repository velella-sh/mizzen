/**
 * The 0.2.13 publication tarball record: the plan's 27 scenarios are all shipped, each names a committed proof, the eight
 * installed-package cases exist in the gate, and the release workflow tests the one tarball it publishes.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CASES } from "../scripts/acceptance/cases.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const evidence = read("docs/release-tarball-0.2.13.md");
const scope = JSON.parse(read("release/scope.json")) as {
  version: string;
  features: { id: string; status: string; case?: string; test?: string; release?: string }[];
};
const features = scope.features.filter((feature) => feature.release === "0.2.13");
const caseIds = new Set(CASES.map((entry) => entry.id));
const testFiles = new Set(
  readdirSync(join(ROOT, "test"), { encoding: "utf8", recursive: true })
    .map((name) => name.replace(/\\/g, "/"))
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => `test/${name}`),
);

test("the plan's 27 scenarios are all shipped and each names a known case or an existing test", () => {
  assert.equal(scope.version, "0.2.13");
  assert.equal(features.length, 27);
  for (const feature of features) {
    assert.equal(feature.status, "shipped", `${feature.id} is not shipped`);
    assert.ok(feature.case !== undefined || feature.test !== undefined, `${feature.id} names no proof`);
    if (feature.case !== undefined) assert.ok(caseIds.has(feature.case), `${feature.id} names unknown case ${feature.case}`);
    if (feature.test !== undefined) assert.ok(testFiles.has(feature.test), `${feature.id} names missing test ${feature.test}`);
  }
});

test("the eight installed-package cases exist in the gate and in the evidence", () => {
  const expected = [
    "acc-0213-real-profile-optimization",
    "acc-0213-large-site-incremental",
    "acc-0213-gateway-efficiency",
    "acc-0213-import-efficiency",
    "acc-0213-actionable-observability",
    "acc-0213-recovery-assurance",
    "acc-0213-external-compatibility-lab",
    "acc-0213-upgrade-simplification",
  ];
  const scoped = new Set(features.map((feature) => feature.case).filter((id): id is string => id !== undefined));
  for (const id of expected) {
    assert.ok(caseIds.has(id), `${id} is not in scripts/acceptance/cases.ts`);
    assert.ok(scoped.has(id), `${id} is not named by a 0.2.13 scope feature`);
    assert.ok(evidence.includes(`\`${id}\``), `${id} is not named by the tarball evidence`);
  }
  assert.equal([...scoped].filter((id) => id.startsWith("acc-0213-")).length, 8);
});

test("the release workflow tests the one tarball it publishes", () => {
  const workflow = read(".github/workflows/release.yml");
  assert.match(workflow, /npm pack --silent --pack-destination "\$RUNNER_TEMP\/dist"/);
  assert.match(workflow, /--release --candidate "\$GITHUB_SHA" --digest "\$digest" --tarball "\$tarball"/);
  assert.match(workflow, /sha256sum -c SHA256SUMS\n\s+test "\$\(find \. -maxdepth 1 -name '\*\.tgz' \| wc -l\)" -eq 1/);
  assert.match(workflow, /npm publish \.\/\*\.tgz --access public --provenance --tag "\$DIST_TAG"/);
});
