// acc-0210-real-world-corpus-2: the corpus evaluates the pinned public sites with the shipped importers and reproduces the
// committed baseline byte for byte, so the accuracy baseline is a real pin and not a restated fixture. The comparator
// names a case unchanged, regressed, improved, changed, and missing, and the report is deterministic. A case whose
// importer is unknown or whose snapshot is missing is refused with its code and position instead of throwing, and
// `mizzen import --corpus` reports a read error, a parse error, a refused baseline, a missing snapshot, and `--out`.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import type { RealWorldCorpus, RealWorldCorpusCase } from "../src/contracts/index.ts";
import { analyzeImport } from "../src/import/analyze.ts";
import { caseOf, compareCorpus, corpusJson, corpusPasses, corpusReport, readRealWorldCorpus, runCorpus, type EvaluatedCase } from "../src/import/corpus.ts";
import { importerNamed } from "../src/cli/import.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/real-world-corpus/", import.meta.url));
const BASELINE = join(DIR, "baseline.json");

/** One checked-in fixture as decoded JSON. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

/** The checked-in baseline, as the reader accepts it. */
function baseline(): RealWorldCorpus {
  const read = readRealWorldCorpus(JSON.parse(readFileSync(BASELINE, "utf8")));
  assert.ok(read.corpus !== undefined, JSON.stringify(read.problems));
  return read.corpus;
}

test("the real importers reproduce the committed baseline byte for byte", async () => {
  const run = await runCorpus(baseline(), BASELINE, {
    async evaluate(entry, source): Promise<EvaluatedCase> {
      const importer = importerNamed(entry.importer);
      assert.ok(importer !== undefined, `${entry.importer} is a shipped importer`);
      return { case: caseOf(entry.importer, entry.source, await analyzeImport(importer, source)) };
    },
  });
  assert.equal(corpusJson(run.observed), readFileSync(BASELINE, "utf8"), "the observed corpus is the committed baseline");
  assert.equal(corpusPasses(run.comparison), true);
  assert.deepEqual(run.comparison.cases.map((entry) => entry.status), ["unchanged", "unchanged", "unchanged", "unchanged", "unchanged"]);
  assert.deepEqual(run.diagnostics, []);
});

test("two evaluations of the same snapshots write the same report", async () => {
  const run = async () =>
    runCorpus(baseline(), BASELINE, {
      async evaluate(entry, source): Promise<EvaluatedCase> {
        return { case: caseOf(entry.importer, entry.source, await analyzeImport(importerNamed(entry.importer)!, source)) };
      },
    });
  const first = corpusReport((await run()).comparison, BASELINE);
  const second = corpusReport((await run()).comparison, BASELINE);
  assert.equal(second, first, "two runs of the same scenario write the same report bytes");
});

test("the comparator names each status: unchanged, regressed, improved, changed, missing", () => {
  const base = baseline();
  const [first, ...rest] = base.cases;
  assert.ok(first !== undefined);

  const regressed: RealWorldCorpusCase = { ...first, accuracy: { ...first.accuracy, files: { ...first.accuracy.files, full: first.accuracy.files.full - 1, manual: first.accuracy.files.manual + 1 } } };
  assert.equal(compareCorpus(base, [regressed, ...rest]).cases[0]?.status, "regressed");

  const improved: RealWorldCorpusCase = { ...first, accuracy: { ...first.accuracy, files: { ...first.accuracy.files, manual: 0 } }, findings: [] };
  assert.equal(compareCorpus(base, [improved, ...rest]).cases[0]?.status, "improved");

  // Both a better count and a new warning: two directions, so the case is `changed`, not a silent pass.
  const mixed: RealWorldCorpusCase = {
    ...first,
    accuracy: { ...first.accuracy, files: { ...first.accuracy.files, manual: 0 } },
    findings: [...first.findings, { id: "import.mdx", severity: "warning", file: "extra.md", line: 1 }],
  };
  const changed = compareCorpus(base, [mixed, ...rest]).cases[0];
  assert.equal(changed?.status, "changed");

  const missing = compareCorpus(base, rest);
  assert.equal(missing.comparable, false);
  assert.equal(missing.cases[0]?.status, "missing");
  assert.match(missing.reasons.join("\n"), /did not run/);

  // An importer the baseline does not record is `changed`, so a new case is reviewed rather than ignored.
  const extra = compareCorpus(base, [...base.cases, { ...first, importer: "astro" }]);
  assert.equal(extra.cases.at(-1)?.status, "changed");
  assert.match(extra.cases.at(-1)!.problems[0]!.code, /unrecorded/);
});

test("a finding that moves to another line is a change, not a pass", () => {
  const base = baseline();
  const [first, ...rest] = base.cases;
  assert.ok(first !== undefined && first.findings.length > 0);
  const moved: RealWorldCorpusCase = { ...first, findings: first.findings.map((finding) => ({ ...finding, line: finding.line + 1 })) };
  const delta = compareCorpus(base, [moved, ...rest]).cases[0];
  assert.equal(delta?.status, "changed");
});

test("an unknown importer and a missing snapshot are refused with a positioned diagnostic, not thrown", async () => {
  const base = baseline();
  const [first, ...rest] = base.cases;
  assert.ok(first !== undefined);
  const tests = [
    { entry: { ...first, importer: "not-an-importer" }, code: "real-world-corpus.unknown-importer", source: first.source },
    { entry: { ...first, source: "does/not/exist" }, code: "real-world-corpus.source-missing", source: "does/not/exist" },
  ];
  for (const { entry, code, source } of tests) {
    const run = await runCorpus({ ...base, cases: [entry] }, BASELINE, {
      async evaluate(candidate, resolved): Promise<EvaluatedCase> {
        const importer = importerNamed(candidate.importer);
        if (importer === undefined) return { path: "", code: "real-world-corpus.unknown-importer", message: "unknown" };
        try {
          return { case: caseOf(candidate.importer, candidate.source, await analyzeImport(importer, resolved)) };
        } catch {
          return { path: "", code: "real-world-corpus.source-missing", message: "missing" };
        }
      },
    });
    assert.equal(run.comparison.cases[0]?.status, "missing");
    assert.equal(run.diagnostics[0]?.id, code);
    assert.equal(run.diagnostics[0]?.pos?.file, source);
  }
});

test("--corpus prints the report and exits 0 on a matching baseline, and 1 on a regression", async () => {
  const run = async (...args: string[]) => {
    const logs: string[] = [];
    const errors: string[] = [];
    const status = await main(["import", "--corpus", ...args], {
      log: (message: string) => logs.push(message),
      error: (message: string) => errors.push(message),
    });
    return { status, report: logs.join("\n"), errors: errors.join("\n") };
  };

  const clean = await run(BASELINE);
  assert.equal(clean.status, 0, clean.errors);
  assert.match(clean.report, /5 cases: 5 unchanged\./);

  const tampered = join(DIR, ".tmp-regressed.json");
  const base = baseline();
  const [first, ...rest] = base.cases;
  assert.ok(first !== undefined);
  const worse = { ...base, cases: [{ ...first, accuracy: { ...first.accuracy, files: { ...first.accuracy.files, full: 99 } } }, ...rest] };
  const { writeFileSync, rmSync } = await import("node:fs");
  writeFileSync(tampered, corpusJson(worse));
  try {
    const regressed = await run(tampered);
    assert.equal(regressed.status, 1);
    assert.match(regressed.report, /regressed/);
    assert.match(regressed.report, /not passing: docusaurus\./);
  } finally {
    rmSync(tampered, { force: true });
  }
});

test("the reader names a malformed shape at its pointer before refusing the baseline", () => {
  const base = fixture<Record<string, unknown>>("baseline.json");
  const cases = base.cases as Record<string, unknown>[];
  const first = cases[0]!;
  const codesFor = (value: unknown) => readRealWorldCorpus(value).problems.map((entry) => entry.code);
  const pathFor = (value: unknown, code: string) => readRealWorldCorpus(value).problems.find((entry) => entry.code === code)?.path;
  const withFirst = (overrides: Record<string, unknown>): Record<string, unknown> => ({ ...base, cases: [{ ...first, ...overrides }, ...cases.slice(1)] });

  // The wrong `format`, `cases` not an array, a case or finding that is not an object.
  assert.ok(codesFor({ ...base, format: "nope" }).includes("real-world-corpus.format"));
  assert.equal(pathFor({ ...base, cases: "x" }, "real-world-corpus.shape"), "/cases");
  assert.equal(pathFor({ ...base, cases: [7, ...cases.slice(1)] }, "real-world-corpus.shape"), "/cases/0");
  assert.equal(pathFor(withFirst({ findings: [7] }), "real-world-corpus.shape"), "/cases/0/findings/0");

  // A missing required object, a non-string field, a non-integer count, and an unknown severity.
  assert.equal(pathFor({ ...base, cases: [{ ...first, accuracy: undefined }, ...cases.slice(1)] }, "real-world-corpus.missing"), "/cases/0/accuracy");
  assert.equal(pathFor(withFirst({ importer: 7 }), "real-world-corpus.shape"), "/cases/0/importer");
  assert.equal(pathFor(withFirst({ accuracy: { files: { full: -1, approximate: 0, manual: 0 }, blocks: { full: 0, approximate: 0, manual: 0 } } }), "real-world-corpus.shape"), "/cases/0/accuracy/files/full");
  assert.equal(pathFor(withFirst({ findings: [{ id: "x", file: "a.md", line: 1, severity: "loud" }] }), "real-world-corpus.shape"), "/cases/0/findings/0/severity");

  // Findings out of file/line order, and a duplicate importer, are both refused. The `nextra` case carries several
  // findings, so reversing them is a real out-of-order list.
  const findings5 = (cases.find((entry) => entry.importer === "nextra")!.findings as unknown[]);
  const nextraIndex = cases.findIndex((entry) => entry.importer === "nextra");
  const reversed = [...cases];
  reversed[nextraIndex] = { ...reversed[nextraIndex]!, findings: [...findings5].reverse() };
  assert.equal(pathFor({ ...base, cases: reversed }, "real-world-corpus.unsorted"), `/cases/${nextraIndex}/findings/1`);
  assert.ok(codesFor({ ...base, cases: [first, first] }).includes("real-world-corpus.unsorted"));
});

test("a coverage measure that falls is a regression and one that rises is an improvement", () => {
  const base = baseline();
  const [first, ...rest] = base.cases;
  assert.ok(first !== undefined);
  const lowerBlocks: RealWorldCorpusCase = { ...first, coverage: { ...first.coverage, after: { ...first.coverage.after, blocks: Math.max(0, first.coverage.after.blocks - 1) } } };
  const regressed = compareCorpus(base, [lowerBlocks, ...rest]).cases[0];
  assert.equal(regressed?.status, "regressed");
  assert.ok(regressed?.coverageDelta !== undefined);
  const higher: RealWorldCorpusCase = { ...first, coverage: { ...first.coverage, after: { ...first.coverage.after, blocks: first.coverage.after.blocks + 1 } } };
  assert.equal(compareCorpus(base, [higher, ...rest]).cases[0]?.status, "improved");
});

test("--corpus reports a read error, a parse error, an invalid baseline, and a missing snapshot without throwing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "corpus-cli-"));
  const run = async (manifest: string) => {
    const logs: string[] = [];
    const errors: string[] = [];
    const status = await main(["import", "--corpus", manifest], {
      log: (message: string) => logs.push(message),
      error: (message: string) => errors.push(message),
    });
    return { status, report: logs.join("\n"), errors: errors.join("\n") };
  };
  try {
    // A manifest that does not exist is a read error (exit 2).
    const missing = await run(join(dir, "nope.json"));
    assert.equal(missing.status, 2);
    assert.match(missing.errors, /cannot read the corpus manifest/);

    // A manifest that is not JSON is a parse error (exit 2).
    const notJson = join(dir, "not-json.json");
    writeFileSync(notJson, "{ not json\n");
    const parse = await run(notJson);
    assert.equal(parse.status, 2);
    assert.match(parse.errors, /is not JSON/);

    // A structurally invalid baseline is refused with its code and pointer (exit 2).
    const invalid = join(dir, "invalid.json");
    writeFileSync(invalid, JSON.stringify({ ...fixture<Record<string, unknown>>("baseline.unknown-key.json") }));
    const refused = await run(invalid);
    assert.equal(refused.status, 2);
    assert.match(refused.errors, /real-world-corpus\.unknown-key/);

    // Two cases that cannot run: an importer that is not shipped, and a snapshot folder that is gone. Each is `missing`
    // with its code and exit 1, positioned on the case's snapshot folder.
    const base = baseline();
    const [first, ...rest] = base.cases;
    assert.ok(first !== undefined);
    const unknown = join(dir, "unknown.json");
    writeFileSync(unknown, corpusJson({ ...base, cases: [{ ...first, importer: "aaa-not-an-importer" }, ...rest] }));
    const unknownCase = await run(unknown);
    assert.equal(unknownCase.status, 1);
    assert.match(unknownCase.errors, /real-world-corpus\.unknown-importer/);

    const gone = join(dir, "gone.json");
    writeFileSync(gone, corpusJson({ ...base, cases: [{ ...first, source: "gone/source" }, ...rest] }));
    const missingCase = await run(gone);
    assert.equal(missingCase.status, 1);
    assert.match(missingCase.errors, /real-world-corpus\.source-missing/);
    assert.match(missingCase.report, /missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--corpus --out writes the observed corpus, and refuses to overwrite an existing file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "corpus-out-"));
  try {
    const observed = join(dir, "observed.json");
    const run = async (out: string) => {
      const logs: string[] = [];
      const errors: string[] = [];
      const status = await main(["import", "--corpus", BASELINE, "--out", out], {
        log: (message: string) => logs.push(message),
        error: (message: string) => errors.push(message),
      });
      return { status, errors: errors.join("\n") };
    };
    assert.equal((await run(observed)).status, 0);
    assert.equal(readFileSync(observed, "utf8"), readFileSync(BASELINE, "utf8"), "the observed corpus is the baseline it matched");
    // A second write to the same path is refused rather than overwriting, so a recording run never clobbers a review.
    assert.equal((await run(observed)).status, 2, "an existing file is refused");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
