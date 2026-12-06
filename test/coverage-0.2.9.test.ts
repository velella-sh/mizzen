import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readAsyncApiReference } from "../src/api-reference/asyncapi.ts";
import { readJavadoc } from "../src/api-reference/javadoc.ts";
import { readRustdoc, sameRustdocLock } from "../src/api-reference/rustdoc.ts";
import { readTypeDoc } from "../src/api-reference/typedoc.ts";
import { parseAuthoringDraft, validateAuthoringDraft } from "../src/authoring/draft.ts";
import { authoringPreview } from "../src/authoring/preview.ts";
import { environmentListText, formatBehaviorText } from "../src/behavior/format.ts";
import { behaviorMatrixHtml } from "../src/behavior/matrix.ts";
import { runAuthor } from "../src/cli/author.ts";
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

test("formatBehaviorText formats comparison drift and environmentListText formats environments", () => {
  assert.equal(environmentListText([]), "all");
  assert.equal(environmentListText([{ os: "linux", language: "ts", runtime: "node>=24" }]), "os=linux, language=ts, runtime=node>=24");

  const pos = { file: "docs/b.md", line: 1, column: 1, endLine: 1, endColumn: 1 };
  const text = formatBehaviorText(
    {
      version: 1,
      coverage: {
        total: 1,
        verified: 1,
        unverified: 0,
        private: 0,
        byStatus: { supported: 1, experimental: 0, deprecated: 0, removed: 0 },
        surface: { linked: 1, missing: 0 },
      },
      behaviors: [],
      findings: [],
    } as never,
    {
      version: 1,
      baseline: "0.2.8",
      added: ["b.new"],
      removed: ["b.old"],
      drift: [
        {
          behavior: "b.drift",
          kinds: ["signature"],
          documentation: { source: pos },
          tests: { before: [], after: [{ file: "test/a.test.ts", name: "works", outcome: "pass", state: "changed" }] },
          surface: { before: [], after: [{ item: "api:f", state: "changed", signature: "f(): void" }] },
        },
      ],
    } as never,
  );
  assert.match(text, /Compared with 0\.2\.8: 3 changes/);
  assert.match(text, /drift: b\.drift/);
});

test("readTypeDoc formats union/tuple/array/intersection/reflection types and @see links", async () => {
  const dir = mkdtempSync(join(tmpdir(), "td-cov-"));
  try {
    writeFileSync(
      join(dir, "td.json"),
      JSON.stringify({
        version: 1,
        typedoc: {
          schemaVersion: "2.0",
          name: "pkg",
          kind: 1,
          children: [
          {
            id: 1,
            name: "fn",
            kind: 64,
            comment: {
              summary: [{ kind: "text", text: "See " }, { kind: "inline-tag", tag: "@link", text: "Missing" }],
              blockTags: [{ tag: "@see", content: [{ kind: "text", text: "Other", target: 2 }] }, { tag: "@deprecated" }],
            },
            signatures: [
              {
                name: "fn",
                parameters: [
                  { name: "a", type: { type: "array", elementType: { type: "intrinsic", name: "string" } } },
                  { name: "b", type: { type: "union", types: [{ type: "intrinsic", name: "number" }, { type: "reflection" }] } },
                  { name: "c", type: { type: "intersection", types: [{ type: "intrinsic", name: "object" }] } },
                  { name: "d", type: { type: "tuple", elements: [{ type: "intrinsic", name: "boolean" }] } },
                ],
                type: { type: "intrinsic", name: "void" },
              },
            ],
          },
          { id: 2, name: "Other", kind: 256, type: { type: "intrinsic", name: "string" } },
          ],
        },
      }),
    );
    const res = await readTypeDoc(dir, "td.json");
    assert.ok(res.snapshot);
    assert.equal(res.snapshot.items.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readAsyncApiReference handles invalid YAML, non-objects, unsupported versions, and server variables", () => {
  const badYaml = readAsyncApiReference("asyncapi: [unclosed", "bad.yaml");
  assert.ok(badYaml.diagnostics.some((d) => d.id === "asyncapi.input"));

  const scalar = readAsyncApiReference('"just-a-string"', "scalar.yaml");
  assert.ok(scalar.diagnostics.some((d) => d.id === "asyncapi.input"));

  const badVer = readAsyncApiReference("asyncapi: 1.0.0\ninfo:\n  title: T\n  version: '1'\n", "old.yaml");
  assert.ok(badVer.diagnostics.length > 0);

  const v3 = readAsyncApiReference(
    `asyncapi: 3.0.0
info:
  title: Orders
  version: 1.0.0
servers:
  prod:
    host: "{env}.example.com"
    protocol: amqp
    variables:
      env:
        default: prod
        enum: [prod, staging]
        description: Environment
channels:
  orders:
    address: orders.created
    messages:
      OrderCreated:
        payload:
          type: object
operations:
  sendOrder:
    action: send
    channel:
      $ref: "#/channels/orders"
`,
    "v3.yaml",
  );
  assert.ok(v3.document);
  assert.equal(v3.document.servers[0]?.variables[0]?.default, "prod");
});

test("readJavadoc, readRustdoc, sameRustdocLock, and authoringPreview error paths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cov-extra-"));
  try {
    writeFileSync(join(dir, "bad.json"), "{not-json");
    const badJava = await readJavadoc(dir, "bad.json");
    assert.ok(badJava.diagnostics.length > 0);
    const badRust = await readRustdoc(dir, "bad.json");
    assert.ok(badRust.diagnostics.length > 0);

    writeFileSync(join(dir, "missing-fields.json"), JSON.stringify({ spec: 99 }));
    const badSpec = await readJavadoc(dir, "missing-fields.json");
    assert.ok(badSpec.diagnostics.length > 0);

    assert.equal(sameRustdocLock(undefined, undefined), true);
    assert.equal(
      sameRustdocLock(
        { crate: "c", target: "x", features: ["a"] },
        { crate: "c", target: "y", features: ["a"] },
      ),
      false,
    );

    const preview = await authoringPreview({
      root: dir,
      themeRoot: dir,
      site: { config: { base: "" }, pages: [], blocks: [], nav: {}, collections: [] } as never,
      task: {
        item: "api:greet",
        pageType: { kind: "reference" },
        location: { source: "docs/greet.md", url: "/reference/greet/", block: "greet-ref", nav: { list: "main", title: "Greet" }, conflicts: [] },
        task: { id: "t-1", snapshot: { id: "s-1" }, scope: { pages: [], blocks: [], symbols: [], records: [], files: [] } },
        evidence: [],
        unknowns: [],
        limitations: [],
        questions: [],
        conflicts: [],
      } as never,
      draft: {
        version: 1,
        item: "api:greet",
        title: "Greet",
        pageType: "reference",
        slug: "/reference/greet/",
        block: "greet-ref",
        body: "# Greet {#greet-ref}\n\nLine one\nline two [[bogus:123]].\n\n```ts\nconst x = 1;\n```\n\n- Item one\n> Quote\n",
        unknowns: [],
        limitations: [],
        questions: [],
      },
    });
    assert.equal(preview.write, "denied");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("behaviorMatrixHtml renders findings, redacted/unresolved evidence, and replaced status", () => {
  const pos = { file: "docs/b.md", line: 1, column: 1, endLine: 1, endColumn: 1 };
  const html = behaviorMatrixHtml(
    {
      version: 1,
      source: { version: "0.2.9" },
      coverage: {
        total: 1,
        verified: 0,
        unverified: 1,
        private: 0,
        byStatus: { supported: 0, experimental: 0, deprecated: 1, removed: 0 },
        surface: { linked: 1, missing: 1 },
      },
      behaviors: [
        {
          id: "b.old",
          title: "Old",
          normative: "Must work",
          status: "deprecated",
          statusAtVersion: "supported",
          versions: { introduced: "0.2.8" },
          replacement: "b.new",
          source: pos,
          page: { url: "/docs/b/" },
          environments: [],
          surface: [{ item: "api:old", state: "missing" }],
          tests: [{ file: "test/b.test.ts", outcome: "pass", state: "missing" }],
          evidence: [
            { kind: "ci", redacted: true },
            { kind: "ci", url: "http://insecure.example.com" },
            { kind: "ci", id: "ev-1" },
            { kind: "ci", url: "/evidence/1" },
          ],
          verification: { status: "unverified", reasons: ["missing test"] },
        },
      ],
      findings: [{ code: "behavior.warn", severity: "warning", message: "Check me" }],
    } as never,
    { base: "/docs" },
  );
  assert.match(html, /evidence withheld/);
  assert.match(html, /unresolved/);
  assert.match(html, /Check me/);
});

test("runAuthor handles help, parse errors, and tasks/export on a minimal site", async () => {
  const logs: string[] = [];
  const errors: string[] = [];
  const io = {
    log: (m: string) => logs.push(m),
    error: (m: string) => errors.push(m),
  };

  assert.equal(await runAuthor([], io), 0);
  assert.equal(await runAuthor(["tasks", "--help"], io), 0);

  const badCases: string[][] = [
    ["bogus"],
    ["tasks", "--out"],
    ["tasks", "--budget", "0"],
    ["tasks", "--bogus", "x"],
    ["export"],
    ["export", "a", "b", "c"],
    ["tasks", "a", "b"],
    ["preview"],
    ["preview", "a", "b", "c"],
    ["tasks", "--theme", "t"],
    ["export", "a", "--approve"],
    ["preview", "d.json", "--budget", "10"],
    ["export", "a", "--item", "x"],
  ];
  for (const args of badCases) {
    assert.equal(await runAuthor(args, io), 2, `expected exit 2 for ${args.join(" ")}`);
  }

  const dir = mkdtempSync(join(tmpdir(), "author-cli-cov-"));
  try {
    writeFileSync(join(dir, "mizzen.yml"), "site:\n  title: Cov\n");
    writeFileSync(join(dir, "index.md"), "# Home\n");
    const outFile = join(dir, "out", "tasks.json");
    const code = await runAuthor(["tasks", "--json", "--budget", "1000", "--item", "api:none", "--version", "0.2.9", "--out", outFile, dir], io);
    assert.ok(code === 0 || code === 1);
    assert.equal(await runAuthor(["export", "api:none", dir], io), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
