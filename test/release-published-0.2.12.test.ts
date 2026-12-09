/**
 * The 0.2.12 published-release verification: the release epic closes only when the tag, npm publication with
 * provenance, the GitHub release, and a post-publish acceptance run on the exact installed version all exist and are
 * wired into the release workflow. This record ties those pieces together so a claim in the release epic points at a
 * committed, checked control rather than a manual note.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { version } from "../src/index.ts";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const workflow = parse(read(".github/workflows/release.yml")) as {
  jobs: Record<string, { needs?: string[]; if?: string; permissions?: Record<string, string>; steps?: { run?: string; uses?: string; with?: Record<string, unknown> }[] }>;
};

test("the release version is one number across the package, the scope, and the changelog", () => {
  assert.equal(version, "0.2.12");
  const scope = JSON.parse(read("release/scope.json")) as { version: string };
  assert.equal(scope.version, version);
  const changelog = read("CHANGELOG.md");
  const heading = changelog.split("\n").find((line) => line.startsWith(`## ${version} — `));
  assert.ok(heading, `the changelog has no ${version} section`);
  assert.match(heading.slice(`## ${version} — `.length), /^\d{4}-\d{2}-\d{2}$/);
});

test("the publish job uploads the tested tarball to npm with provenance on the latest dist-tag", () => {
  const publish = workflow.jobs.publish!;
  assert.deepEqual(publish.needs, ["verify", "performance"]);
  assert.equal(publish.permissions?.["id-token"], "write", "npm trusted publishing needs the OIDC token");
  const steps = publish.steps!;
  const publishStep = steps.find((step) => step.run?.includes("npm publish"))!;
  assert.ok(publishStep, "the publish job runs npm publish");
  assert.match(publishStep.run!, /sha256sum -c SHA256SUMS/, "it re-verifies the tested bytes before publishing");
  assert.match(publishStep.run!, /npm publish \.\/\*\.tgz --access public --provenance --tag "\$DIST_TAG"/);
});

test("the published version is installed and its acceptance cases run again after publication", () => {
  const published = workflow.jobs["acceptance-published"]!;
  assert.deepEqual(published.needs, ["verify", "publish"]);
  assert.match(published.if!, /needs\.publish\.result == 'success'/);
  const runs = published.steps!.map((step) => step.run ?? "").join("\n");
  assert.match(runs, /npm pack --ignore-scripts "@velella\/mizzen@\$VERSION"/);
  assert.match(runs, /sha256sum -c -/, "the installed tarball's digest is checked against the tested one");
  assert.match(runs, /node scripts\/acceptance\.ts[\s\S]*--release[\s\S]*--candidate[\s\S]*--digest[\s\S]*--tarball[\s\S]*--summary/);
});

test("the GitHub release attaches the tested tarball, its checksum, and a verified build provenance attestation", () => {
  const release = workflow.jobs["github-release"]!;
  assert.deepEqual(release.needs, ["verify", "publish"]);
  const runs = release.steps!.map((step) => step.run ?? "").join("\n");
  assert.match(runs, /gh release create "\$TAG" --verify-tag/);
  assert.match(runs, /gh attestation verify "\$tarball" --repo "\$GH_REPO"/);
  assert.match(runs, /gh release upload "\$TAG" "\$tarball" SHA256SUMS --clobber/);
});
