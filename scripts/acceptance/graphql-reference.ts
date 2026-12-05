import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AcceptanceCase } from "./cases.ts";

const fixture = new URL("../../test/fixtures/verified-change/graphql-reference/", import.meta.url);

export const graphqlReference: AcceptanceCase = {
  id: "acc-030-graphql-reference",
  title: "Generate GraphQL schema reference pages, follow type links, and trace field diffs",
  run({ dir, mizzen }) {
    const site = join(dir, "site");
    cpSync(fixture, site, { recursive: true });
    const read = (path: string): string => readFileSync(path, "utf8");
    const expected = JSON.parse(read(join(site, "expected.json")));
    const config = (source: string, baseline?: string): void => {
      writeFileSync(
        join(site, "mizzen.yml"),
        `title: GraphQL API\nurl: https://example.org\napiReference:\n  format: graphql\n  source: ${source}\n${baseline === undefined ? "" : `  baseline: ${baseline}\n`}`,
      );
    };
    const theme = join(dir, "theme");
    mkdirSync(join(theme, "src"), { recursive: true });
    mkdirSync(join(theme, "layouts"));
    writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "graphql-test", folders: ["layouts"] };\n');
    writeFileSync(join(theme, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');

    config("source/v1/schema.graphql");
    const v1Text = read(join(site, "source/v1/schema.graphql"));
    const v2Text = read(join(site, "source/v2/schema.graphql"));
    const surface = (...args: string[]) => mizzen(["surface", site, "--json", ...args], dir);
    const first = surface();
    assert.equal(first.status, 0, first.stderr || first.stdout);
    assert.equal(surface().stdout, first.stdout);
    assert.deepEqual(readdirSync(dir), ["site", "theme"]);
    assert.equal(read(join(site, "source/v1/schema.graphql")), v1Text);

    const v1Report = JSON.parse(first.stdout);
    assert.deepEqual(
      v1Report.items.filter(({ id }: { id: string }) => id.startsWith("symbol:graphql:")).map(({ id }: { id: string }) => id),
      expected.v1OrderedIds,
    );

    const build = (folder: string): string => {
      const out = join(dir, folder);
      const result = mizzen(["build", site, "--out", out, "--theme", theme], dir);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      return out;
    };
    const referenceLink = (html: string, label: string): string => {
      for (const match of html.matchAll(/href="(\/reference\/[a-f0-9]+\/)"[^>]*>([^<]+)<\/a>/gu)) {
        if (match[2] === label) return match[1]!;
      }
      throw new Error(`Missing reference link: ${label}`);
    };

    const v1Out = build("v1");
    const v1Index = read(join(v1Out, "reference/index.html"));
    const docQueryUrl = referenceLink(v1Index, "Query.document");
    const oldDocsUrl = referenceLink(v1Index, "Query.documents");
    const docTypeUrl = referenceLink(v1Index, "Document");
    const userTypeUrl = referenceLink(v1Index, "User");
    assert.equal(referenceLink(read(join(v1Out, docQueryUrl, "index.html")), "Document"), docTypeUrl);
    assert.equal(referenceLink(read(join(v1Out, docTypeUrl, "index.html")), "author"), referenceLink(v1Index, "Document.author"));
    assert.equal(referenceLink(read(join(v1Out, referenceLink(v1Index, "Document.author"), "index.html")), "User"), userTypeUrl);

    const reportPath = join(dir, "baseline.json");
    writeFileSync(reportPath, first.stdout);
    config("source/v2/schema.graphql", "source/v1/schema.graphql");
    const second = surface("--baseline", reportPath);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    const { report, comparison } = JSON.parse(second.stdout);
    assert.deepEqual(
      report.items.filter(({ id }: { id: string }) => id.startsWith("symbol:graphql:")).map(({ id }: { id: string }) => id),
      expected.v2OrderedIds,
    );
    assert.equal(
      report.items.find(({ id }: { id: string }) => id === "symbol:graphql:field:Document.excerpt")?.stability,
      "deprecated",
    );
    assert.deepEqual(
      comparison.changes.map(({ id, area, change }: { id: string; area: string; change: string }) => ({ id, area, change })),
      expected.changes,
    );

    const v2Out = build("v2");
    const v2Index = read(join(v2Out, "reference/index.html"));
    assert.match(v2Index, /Query\.documents<\/a> \(removed\)/u);
    assert.equal(referenceLink(v2Index, "Query.documents"), oldDocsUrl);
    const excerptUrl = referenceLink(v2Index, "Document.excerpt");
    const excerptHtml = read(join(v2Out, excerptUrl, "index.html"));
    assert.ok(excerptHtml.includes("Deprecated: Use summary instead"));
    assert.ok(excerptHtml.includes(expected.sourceSpan));
    assert.equal(read(join(build("repeat"), "reference/index.html")), v2Index);

    config("source/invalid.graphql");
    const invalid = surface();
    assert.equal(invalid.status, 1, `Invalid schema: ${invalid.stderr}${invalid.stdout}`);
    const { code, pos } = JSON.parse(invalid.stdout).findings.find(({ code }: { code: string }) => code.startsWith("graphql."));
    assert.deepEqual({ code, line: pos.line, column: pos.column }, expected.invalid);
    const blocked = join(dir, "blocked");
    const invalidBuild = mizzen(["build", site, "--out", blocked, "--theme", theme], dir);
    assert.equal(invalidBuild.status, 1, `Invalid build: ${invalidBuild.stderr}${invalidBuild.stdout}`);
    assert.equal(existsSync(join(blocked, "reference/index.html")), false);
    assert.equal(read(join(site, "source/v1/schema.graphql")), v1Text);
    assert.equal(read(join(site, "source/v2/schema.graphql")), v2Text);
    return `field diff (${oldDocsUrl} -> ${referenceLink(v2Index, "Query.search")}) at ${expected.sourceSpan}; ${code} at source/invalid.graphql:${pos.line}:${pos.column}`;
  },
};
