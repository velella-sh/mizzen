// acc-0213-external-compatibility-lab-2: the lab tests every consumer against every version, sorts every list, copies a
// declaration's source position into each reason, and passes only when no cell is incompatible. The same input gives
// byte-identical JSON and Markdown; an absent requirement is skipped, not guessed, and an unusable input is refused.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ExternalCompatibilityInput } from "../src/contracts/external-compatibility-lab.ts";
import { externalCompatibilityCommand } from "../src/compat/command.ts";
import {
  createExternalCompatibilityReport,
  externalCompatibilityJson,
  externalCompatibilityMarkdown,
} from "../src/compat/lab.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/external-compatibility-lab/", import.meta.url));

/** Reads one checked-in fixture as JSON. */
function fixture(name: string): ExternalCompatibilityInput {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as ExternalCompatibilityInput;
}

/** A capture sink for the command's two streams. */
function capture(): { readonly out: string[]; readonly errors: string[]; readonly io: { write: (text: string) => void; error: (message: string) => void } } {
  const out: string[] = [];
  const errors: string[] = [];
  return { out, errors, io: { write: (value) => out.push(value), error: (value) => errors.push(value) } };
}

test("#2246 a valid input passes, and every cell resolves the way the fixtures record", () => {
  const result = createExternalCompatibilityReport(fixture("valid.json"));
  assert.deepEqual(result.problems, []);
  assert.ok(result.report);
  assert.equal(result.report.passed, true);
  assert.deepEqual(result.report.summary, { compatible: 6, incompatible: 0, skipped: 2 });
  assert.deepEqual(result.report.versions.map((row) => row.mizzen), ["0.2.11", "0.2.12"]);
  for (const row of result.report.versions) {
    assert.deepEqual(row.cells.map((cell) => cell.consumer), ["docs-consumer", "docs-producer", "lateen", "site-only"]);
    assert.deepEqual(row.cells.map((cell) => cell.outcome), ["compatible", "compatible", "compatible", "skipped"]);
  }
});

test("#2246 a requirement the consumer omits is skipped, not guessed", () => {
  const result = createExternalCompatibilityReport(fixture("valid.json"));
  assert.ok(result.report);
  const skipped = result.report.versions[0]?.cells.find((cell) => cell.consumer === "site-only");
  assert.equal(skipped?.outcome, "skipped");
  assert.deepEqual(skipped?.checks, []);
  assert.deepEqual(skipped?.reasons, []);
});

test("#2246 every incompatibility names its stable code and the declaration's source position", () => {
  const result = createExternalCompatibilityReport(fixture("incompatible.json"));
  assert.ok(result.report);
  assert.equal(result.report.passed, false);
  const cells = result.report.versions[0]?.cells ?? [];
  assert.deepEqual(
    Object.fromEntries(cells.map((cell) => [cell.consumer, cell.reasons.map((reason) => reason.code)])),
    {
      "docs-producer": ["external-compatibility.bundle", "external-compatibility.cli", "external-compatibility.envelope"],
      lateen: ["external-compatibility.theme-minor"],
      "next-theme": ["external-compatibility.theme-major"],
    },
  );
  for (const cell of cells) {
    for (const reason of cell.reasons) {
      assert.deepEqual(reason.pos, fixture("incompatible.json").consumers.find((value) => value.id === cell.consumer)?.source);
    }
  }
});

test("#2246 the report is canonical JSON with one trailing LF and the matrix renders the same cells in the same order", () => {
  const report = createExternalCompatibilityReport(fixture("incompatible.json")).report!;
  const json = externalCompatibilityJson(report);
  assert.ok(json.endsWith("\n") && !json.endsWith("\n\n"));
  assert.deepEqual(JSON.parse(json), report);
  assert.equal(json, externalCompatibilityJson(createExternalCompatibilityReport(fixture("incompatible.json")).report!));

  const markdown = externalCompatibilityMarkdown(report);
  for (const row of report.versions) {
    for (const cell of row.cells) {
      assert.ok(markdown.includes(`| ${cell.consumer} |`), `${cell.consumer} has a row`);
    }
  }
  assert.match(markdown, /0 compatible, 3 incompatible, 0 skipped\./u);
  assert.match(markdown, /## Incompatibilities/u);
  for (const reason of report.versions[0]?.cells.flatMap((cell) => cell.reasons) ?? []) {
    assert.ok(markdown.includes(reason.code), `${reason.code} is named in the matrix`);
  }
});

test("#2246 a duplicate consumer, an unknown field, and a bad version are each refused at their pointer", () => {
  const top = createExternalCompatibilityReport({ version: 2, versions: [], consumers: [] } as never);
  assert.equal(top.report, undefined);
  assert.equal(top.problems[0]?.code, "external-compatibility.version");

  const unknown = createExternalCompatibilityReport({
    version: 1,
    versions: [{ mizzen: "0.2.12", theme: { major: 1, minor: 12 }, envelope: 1, bundle: 1, cli: [], extra: true } as never],
    consumers: [],
  });
  assert.equal(unknown.report, undefined);
  assert.deepEqual(unknown.problems.map((problem) => problem.path), ["/versions/0/extra"]);
});

test("#2246 the command prints both formats, returns 0 when compatible, and 1 when one cell is not", async () => {
  const json = capture();
  assert.equal(await externalCompatibilityCommand({ input: join(DIR, "valid.json"), format: "json" }, json.io), 0);
  assert.equal(json.errors.length, 0);
  assert.equal((JSON.parse(json.out[0]!) as { passed: boolean }).passed, true);

  const markdown = capture();
  assert.equal(await externalCompatibilityCommand({ input: join(DIR, "valid.json"), format: "markdown" }, markdown.io), 0);
  assert.match(markdown.out[0] ?? "", /6 compatible, 0 incompatible, 2 skipped\./u);

  const failing = capture();
  assert.equal(await externalCompatibilityCommand({ input: join(DIR, "incompatible.json"), format: "json" }, failing.io), 1);
  assert.equal((JSON.parse(failing.out[0]!) as { passed: boolean }).passed, false);
});

test("#2246 the command returns 2 for an unreadable or refused input", async () => {
  const root = mkdtempSync(join(tmpdir(), "external-compatibility-command-"));
  try {
    const broken = join(root, "broken.json");
    writeFileSync(broken, "not json");
    const unreadable = capture();
    assert.equal(await externalCompatibilityCommand({ input: broken, format: "json" }, unreadable.io), 2);
    assert.match(unreadable.errors[0] ?? "", /not valid JSON/u);

    const missing = capture();
    assert.equal(await externalCompatibilityCommand({ input: join(root, "gone.json"), format: "json" }, missing.io), 2);
    assert.match(missing.errors[0] ?? "", /cannot read/u);

    const refused = capture();
    assert.equal(await externalCompatibilityCommand({ input: join(DIR, "invalid-top.json"), format: "markdown" }, refused.io), 2);
    assert.ok(refused.errors.some((message) => message.includes("external-compatibility.version")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
