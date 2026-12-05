import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readGraphql } from "../src/api-reference/graphql.ts";
import { graphqlPages, javadocPages, rustdocPages, typedocPages } from "../src/api-reference/pages.ts";

const pos = { file: "a", line: 1, column: 1, endLine: 1, endColumn: 1 };

test("rustdocPages, javadocPages, typedocPages, and graphqlPages route current and removed items", () => {
  const rust = rustdocPages(
    {
      lock: {} as never,
      items: [{ id: "crate::A", kind: "struct", name: "A", docs: "", deprecated: false, source: pos, links: [{ label: "B", target: "crate::B" }, { label: "ext" }] }],
    },
    {
      lock: {} as never,
      items: [{ id: "crate::Old", kind: "fn", name: "Old", docs: "", deprecated: false, source: pos, links: [] }],
    },
    "/ref/",
  );
  assert.equal(rust.length, 2);
  assert.equal(rust.find((i) => i.id === "crate::Old")?.removed, true);
  assert.ok(rust.find((i) => i.id === "crate::A")?.links[0]?.url?.startsWith("/ref/"));

  const java = javadocPages(
    {
      spec: 1,
      items: [{ id: "pkg.C#m()", kind: "method", name: "m", signature: "void m()", docs: "", tags: [], deprecated: false, source: pos, links: [{ label: "D", target: "pkg.D" }, { label: "ext" }] }],
    },
    "/ref/",
  );
  assert.equal(java.length, 1);
  assert.ok(java[0]!.url.startsWith("/ref/"));

  const td = typedocPages(
    {
      project: "p",
      schemaVersion: "1",
      items: [{ id: "mod.Fn", kind: "function", name: "Fn", signature: "function Fn()", docs: "", extendsList: [], implementsList: [], sources: [], deprecated: false, source: pos, links: [{ label: "T", target: "mod.T" }] }],
    },
    {
      project: "p",
      schemaVersion: "1",
      items: [{ id: "mod.Old", kind: "function", name: "Old", signature: "function Old()", docs: "", extendsList: [], implementsList: [], sources: [], deprecated: false, source: pos, links: [] }],
    },
    "/ref/",
  );
  assert.equal(td.length, 2);
  assert.equal(td.find((i) => i.id === "mod.Old")?.removed, true);

  const gql = graphqlPages(
    {
      items: [{ id: "Query.user", kind: "field", name: "user", signature: "user: User", docs: "", deprecated: false, source: pos, links: [{ label: "User", target: "User" }, { label: "ext" }] }],
    },
    {
      items: [{ id: "Query.old", kind: "field", name: "old", signature: "old: String", docs: "", deprecated: false, source: pos, links: [] }],
    },
    "/ref/",
  );
  assert.equal(gql.length, 2);
  assert.equal(gql.find((i) => i.id === "Query.old")?.removed, true);
});

test("readGraphql handles comments, escaped strings, and unterminated string errors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gql-extra-"));
  try {
    writeFileSync(
      join(dir, "valid.graphql"),
      `# leading comment
"""block with \\""" quotes"""
type Query {
  "inline \\"quoted\\" doc"
  hello: String
}
`,
    );
    const ok = await readGraphql(dir, "valid.graphql");
    assert.equal(ok.diagnostics.length, 0);
    assert.ok(ok.snapshot && ok.snapshot.items.length >= 2);

    writeFileSync(join(dir, "unterminated-block.graphql"), '"""oops\n');
    const badBlock = await readGraphql(dir, "unterminated-block.graphql");
    assert.ok(badBlock.diagnostics.some((d) => d.id === "graphql.syntax"));

    writeFileSync(join(dir, "unterminated-line.graphql"), '"oops\n');
    const badLine = await readGraphql(dir, "unterminated-line.graphql");
    assert.ok(badLine.diagnostics.some((d) => d.id === "graphql.syntax"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
