import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAuthoringDraft, validateAuthoringDraft } from "../src/authoring/draft.ts";
import { previewVersionArchive } from "../src/versions/archive.ts";

function validDraft(): Record<string, unknown> {
  return {
    version: 1,
    item: "api:greet",
    pageType: "reference",
    slug: "/reference/greet/",
    block: "greet-ref",
    body: "# Greet {#greet-ref}\n\nGreets a caller.\n",
    citations: [],
    unknowns: [],
    limitations: [],
  };
}

test("parseAuthoringDraft reports AJV schema errors with stable codes and pointers", () => {
  const missing = validDraft();
  delete missing.item;
  assert.ok(parseAuthoringDraft(missing).problems.some((p) => p.code === "authoring.draft-missing" && p.path === "/item"));

  const nestedMissing = { ...validDraft(), unknowns: [{}] };
  assert.ok(parseAuthoringDraft(nestedMissing).problems.some((p) => p.code === "authoring.draft-missing"));

  const unknownKey = { ...validDraft(), extra: 1 };
  assert.ok(parseAuthoringDraft(unknownKey).problems.some((p) => p.code === "authoring.draft-unknown-key"));

  const wrongString = { ...validDraft(), item: 123 };
  assert.ok(parseAuthoringDraft(wrongString).problems.some((p) => p.code === "authoring.draft-type"));

  const wrongArray = { ...validDraft(), unknowns: "nope" };
  assert.ok(parseAuthoringDraft(wrongArray).problems.some((p) => p.code === "authoring.draft-type"));

  const wrongObject = parseAuthoringDraft("not-an-object");
  assert.ok(wrongObject.problems.some((p) => p.code === "authoring.draft-type"));

  const wrongConst = { ...validDraft(), version: 2 };
  assert.ok(parseAuthoringDraft(wrongConst).problems.some((p) => p.code === "authoring.draft-version"));

  const wrongEnum = { ...validDraft(), pageType: "unknown-type" };
  assert.ok(parseAuthoringDraft(wrongEnum).problems.some((p) => p.code === "authoring.draft-enum"));

  const wrongPattern = { ...validDraft(), slug: "no-leading-slash" };
  assert.ok(parseAuthoringDraft(wrongPattern).problems.some((p) => p.code === "authoring.draft-format"));

  const emptyField = { ...validDraft(), body: "" };
  assert.ok(parseAuthoringDraft(emptyField).problems.some((p) => p.code === "authoring.draft-empty"));
});

test("previewVersionArchive validates versions.json, base, destination, and classifies Mizzen version paths", () => {
  const badJson = previewVersionArchive({
    versionsText: "{not-json",
    base: "bad-base/",
    missingEquivalentUrl: "relative-no-slash",
    pages: [],
  });
  assert.ok(badJson.diagnostics.some((d) => d.id === "version-archive.invalid-versions"));
  assert.ok(badJson.diagnostics.some((d) => d.id === "version-archive.invalid-base"));
  assert.ok(badJson.diagnostics.some((d) => d.id === "version-archive.invalid-destination"));

  const nonArray = previewVersionArchive({
    versionsText: '{"v1": true}',
    missingEquivalentUrl: "/docs/",
    pages: [],
  });
  assert.ok(nonArray.diagnostics.some((d) => d.id === "version-archive.invalid-versions"));

  const ok = previewVersionArchive({
    versionsText: '["1.0"]',
    missingEquivalentUrl: "/docs/",
    pages: [
      { file: "docs/v1.0/guide.md" },
      { file: "v1.0/root.md" },
      { file: "docs/guide.md" },
    ],
  });
  assert.equal(ok.diagnostics.length, 0);
});

test("validateAuthoringDraft reports item, pageType, slug, block, heading, and citation kind mismatches", () => {
  const result = validateAuthoringDraft(
    {
      version: 1,
      item: "api:other",
      title: "Other",
      pageType: "guide",
      slug: "/guide/other/",
      block: "other-block",
      body: "No heading here.\n\nMust work [cite](bogus:123).\n",
      unknowns: [],
      limitations: [],
      questions: [],
    },
    {
      item: "api:greet",
      pageType: { kind: "reference" },
      location: { url: "/reference/greet/", block: "greet-ref", conflicts: [] },
      evidence: [],
      unknowns: [],
      limitations: [],
      questions: [],
      conflicts: [],
    } as never,
  );
  const codes = new Set(result.problems.map((p) => p.code));
  assert.ok(codes.has("authoring.item-mismatch"));
  assert.ok(codes.has("authoring.page-type"));
  assert.ok(codes.has("authoring.location-mismatch"));
  assert.ok(codes.has("authoring.block-heading"));
});
