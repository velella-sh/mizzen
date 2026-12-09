// acc-0212-production-proof-2: the runner evaluates the pinned sites with the engine's own build, verify, diff, and
// pack, reproduces the committed report byte for byte, and names a case unchanged, regressed, improved, changed, and
// missing. A case whose site or theme is missing is refused with its code and position instead of throwing, the report
// is deterministic, and `mizzen verify --validation` reports a read error, a parse error, a refused report, a missing
// site, and `--out`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import type { ProductionValidation, ProductionValidationCase } from "../src/contracts/index.ts";
import { productionRunner } from "../src/cli/production-runner.ts";
import {
  compareValidation,
  readProductionValidation,
  runValidation,
  validationJson,
  validationPasses,
  validationReport,
} from "../src/verification/production-proof.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = fileURLToPath(new URL("./fixtures/verified-change/production-validation/", import.meta.url));
const REPORT = join(DIR, "report.json");

/** Resolves a site's theme from its own config, the way the CLI does for the fixture. */
async function resolveTheme(siteRoot: string): Promise<string | undefined> {
  const config = readFileSync(join(siteRoot, "mizzen.yml"), "utf8");
  const name = /^theme:\n\s+name:\s*(\S+)$/m.exec(config)?.[1];
  return name === undefined ? undefined : join(siteRoot, name);
}

/** The runner the tests use: the engine's own workflows over the fixture theme. */
function runner() {
  return productionRunner({ resolveTheme, defaultLayout: "doc" });
}

/** The checked-in report, as the reader accepts it. */
function report(): ProductionValidation {
  const read = readProductionValidation(JSON.parse(readFileSync(REPORT, "utf8")));
  assert.ok(read.report !== undefined, JSON.stringify(read.problems));
  return read.report;
}

test("the engine reproduces the committed report byte for byte", async () => {
  const run = await runValidation(report(), REPORT, runner());
  assert.equal(validationJson(run.observed), readFileSync(REPORT, "utf8"), "the observed report is the committed one");
  assert.equal(validationPasses(run.comparison), true);
  assert.deepEqual(run.diagnostics, []);
  assert.ok(run.comparison.cases.every((entry) => entry.status === "unchanged"));
});

test("two evaluations of the same sites write the same report bytes", async () => {
  const first = validationReport((await runValidation(report(), REPORT, runner())).comparison, REPORT);
  const second = validationReport((await runValidation(report(), REPORT, runner())).comparison, REPORT);
  assert.equal(second, first, "two runs of the same scenario write the same report bytes");
});

test("the comparator names each status: unchanged, regressed, improved, changed, missing", () => {
  const base = report();
  const [first, ...rest] = base.cases;
  assert.ok(first !== undefined);

  // A dropped build hash is a regression; a build that was already recorded and still matches is unchanged.
  const regressed: ProductionValidationCase = { ...first, build: "0".repeat(64) };
  assert.equal(compareValidation(base, [regressed, ...rest]).cases[0]?.status, "regressed");

  // A recorded warning that disappears is a pass, not a failure.
  const warned = base.cases.find((entry) => entry.diagnostics.some((finding) => finding.severity !== "info"));
  assert.ok(warned !== undefined, "the report records at least one warning");
  const others = base.cases.filter((entry) => entry.id !== warned.id);
  const improved: ProductionValidationCase = { ...warned, diagnostics: [] };
  const cleared = compareValidation(base, [...others, improved].sort((a, b) => (a.id < b.id ? -1 : 1)));
  assert.equal(cleared.cases.find((entry) => entry.id === warned.id)?.status, "improved");

  // A warning removed while a new error appears is two directions, so `changed`.
  const mixed: ProductionValidationCase = {
    ...warned,
    diagnostics: [{ id: "render.unknown-layout", severity: "error", file: "index.md", line: 1 }],
  };
  const changed = compareValidation(base, [...others, mixed].sort((a, b) => (a.id < b.id ? -1 : 1)));
  assert.equal(changed.cases.find((entry) => entry.id === warned.id)?.status, "changed");

  const missing = compareValidation(base, rest);
  assert.equal(missing.comparable, false);
  assert.equal(missing.cases[0]?.status, "missing");
  assert.match(missing.reasons.join("\n"), /did not run/);

  // A case the report does not record is `changed`, so a new case is reviewed rather than ignored.
  const extra = compareValidation(base, [...base.cases, { ...first, id: "zzz/new" }]);
  assert.equal(extra.cases.at(-1)?.status, "changed");
  assert.match(extra.cases.at(-1)!.problems[0]!.code, /unrecorded/);
});

test("a pack whose digest changes is a regression at the digest", () => {
  const base = report();
  const pack = base.cases.find((entry) => entry.workflow === "pack");
  assert.ok(pack?.pack !== undefined);
  const altered: ProductionValidationCase = { ...pack, pack: { ...pack.pack, digest: "f".repeat(64) } };
  const cases = base.cases.map((entry) => (entry.id === pack.id ? altered : entry));
  const delta = compareValidation(base, cases).cases.find((entry) => entry.id === pack.id);
  assert.equal(delta?.status, "regressed");
  assert.ok(delta?.problems.some((problem) => problem.path.endsWith("/pack/digest")));

  // A different topic or format is a regression at the pack, not silently compared by digest.
  const topic: ProductionValidationCase = { ...pack, pack: { ...pack.pack, topic: "other" } };
  const topicDelta = compareValidation(base, base.cases.map((entry) => (entry.id === pack.id ? topic : entry))).cases.find((entry) => entry.id === pack.id);
  assert.equal(topicDelta?.status, "regressed");
  assert.ok(topicDelta?.problems.some((problem) => problem.path.endsWith("/pack")));
});

test("a file count that changes is a regression at the count", () => {
  const base = report();
  const build = base.cases.find((entry) => entry.workflow === "build");
  assert.ok(build?.files !== undefined);
  const altered: ProductionValidationCase = { ...build, files: build.files + 1 };
  const delta = compareValidation(base, base.cases.map((entry) => (entry.id === build.id ? altered : entry))).cases.find((entry) => entry.id === build.id);
  assert.equal(delta?.status, "regressed");
  assert.ok(delta?.problems.some((problem) => problem.path.endsWith("/files")));
});

test("a site whose theme cannot be resolved is a missing case, not a crash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "validation-notheme-"));
  try {
    const site = join(dir, "site");
    mkdirSync(site, { recursive: true });
    writeFileSync(join(site, "mizzen.yml"), "title: No theme\n");
    const base = report();
    const [first] = base.cases;
    assert.ok(first !== undefined);
    const run = await runValidation({ ...base, cases: [{ ...first, site: "site" }] }, join(dir, "report.json"), runner());
    assert.equal(run.comparison.cases[0]?.status, "missing");
    assert.equal(run.diagnostics[0]?.id, "production-validation.site-missing");
    assert.match(run.diagnostics[0]?.message ?? "", /names no theme/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing site and a site with no theme are refused with a positioned diagnostic, not thrown", async () => {
  const base = report();
  const [first] = base.cases;
  assert.ok(first !== undefined);
  const missingSite = await runValidation({ ...base, cases: [{ ...first, site: "sites/does-not-exist" }] }, REPORT, runner());
  assert.equal(missingSite.comparison.comparable, false);
  assert.equal(missingSite.comparison.cases[0]?.status, "missing");
  assert.equal(missingSite.diagnostics[0]?.id, "production-validation.site-missing");
  assert.equal(missingSite.diagnostics[0]?.pos?.file, "sites/does-not-exist");
});

test("--validation prints the report and exits 0 on a matching report, and 1 on a regression", async () => {
  const run = async (...args: string[]) => {
    const logs: string[] = [];
    const errors: string[] = [];
    const status = await main(["verify", "--validation", ...args], {
      log: (message: string) => logs.push(message),
      error: (message: string) => errors.push(message),
    });
    return { status, report: logs.join("\n"), errors: errors.join("\n") };
  };

  const clean = await run(REPORT);
  assert.equal(clean.status, 0, clean.errors);
  assert.match(clean.report, /7 cases: 7 unchanged\./);

  const dir = mkdtempSync(join(tmpdir(), "validation-regress-"));
  try {
    const base = report();
    const [first, ...rest] = base.cases;
    assert.ok(first !== undefined);
    const tampered = join(dir, "regressed.json");
    writeFileSync(tampered, validationJson({ ...base, cases: [{ ...first, build: "0".repeat(64) }, ...rest] }));
    const regressed = await run(tampered);
    assert.equal(regressed.status, 1);
    assert.match(regressed.report, /regressed/);
    assert.match(regressed.report, /not passing:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--validation reports a read error, a parse error, and a refused report without throwing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "validation-errors-"));
  const run = async (manifest: string) => {
    const logs: string[] = [];
    const errors: string[] = [];
    const status = await main(["verify", "--validation", manifest], {
      log: (message: string) => logs.push(message),
      error: (message: string) => errors.push(message),
    });
    return { status, report: logs.join("\n"), errors: errors.join("\n") };
  };
  try {
    const missing = await run(join(dir, "nope.json"));
    assert.equal(missing.status, 2);
    assert.match(missing.errors, /cannot read the validation report/);

    const notJson = join(dir, "not-json.json");
    writeFileSync(notJson, "{ not json\n");
    const parse = await run(notJson);
    assert.equal(parse.status, 2);
    assert.match(parse.errors, /is not JSON/);

    const invalid = join(dir, "invalid.json");
    writeFileSync(invalid, readFileSync(join(DIR, "report.unknown-key.json"), "utf8"));
    const refused = await run(invalid);
    assert.equal(refused.status, 2);
    assert.match(refused.errors, /production-validation\.unknown-key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--validation --out writes the observed report, and refuses to overwrite an existing file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "validation-out-"));
  try {
    const observed = join(dir, "observed.json");
    const run = async (out: string) => {
      const logs: string[] = [];
      const errors: string[] = [];
      const status = await main(["verify", "--validation", REPORT, "--out", out], {
        log: (message: string) => logs.push(message),
        error: (message: string) => errors.push(message),
      });
      return { status, errors: errors.join("\n") };
    };
    assert.equal((await run(observed)).status, 0);
    assert.ok(existsSync(observed), "the observed report was written");
    assert.equal(readFileSync(observed, "utf8"), readFileSync(REPORT, "utf8"), "the observed report is the one it matched");
    // A second write to the same path is refused rather than overwriting.
    assert.equal((await run(observed)).status, 2, "an existing file is refused");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--validation is refused with the options it cannot combine with, and on any other command", async () => {
  const parse = (args: string[]) => {
    // parseArgs is re-exported through main's module; read the shape it rejects without running a build.
    return import("../src/cli/index.ts").then(({ parseArgs }) => parseArgs(args));
  };
  assert.equal("error" in (await parse(["verify", "dist", "--out", "x"])), true);
  assert.equal("error" in (await parse(["verify", "dist", "--validation", "r.json", "--hash", "0".repeat(64)])), true);
  assert.equal("error" in (await parse(["verify", "dist", "--validation", "r.json", "--runtime", "m.json"])), true);
  assert.equal("error" in (await parse(["build", "--validation", "r.json"])), true);
  // The valid shape parses to the options the CLI reads.
  const valid = await parse(["verify", "--validation", "r.json", "--out", "o.json"]);
  assert.ok("options" in valid && valid.options.command === "verify" && valid.options.validation === "r.json" && valid.options.out === "o.json");
});

test("the report is rooted at the report's own folder, so a run is independent of the working directory", async () => {
  // The same report, read from a fresh copy beside the sites, evaluates the same way, because a case's site is resolved
  // against the report rather than against `process.cwd()`.
  const parent = mkdtempSync(join(tmpdir(), "validation-root-"));
  try {
    const copy = join(parent, "copy.json");
    writeFileSync(copy, readFileSync(REPORT, "utf8"));
    // The sites are not beside the copy, so every case is `missing` and names the folder it looked for.
    const { logs, errors } = await (async () => {
      const out = { logs: [] as string[], errors: [] as string[] };
      const status = await main(["verify", "--validation", copy], { log: (m: string) => out.logs.push(m), error: (m: string) => out.errors.push(m) });
      assert.equal(status, 1, "a report whose sites are absent fails");
      return out;
    })();
    assert.match(logs.join("\n"), /missing/);
    assert.match(errors.join("\n"), /production-validation\.site-missing/);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the fixtures live under the package so the installed case can read them", () => {
  assert.ok(existsSync(join(ROOT, "test/fixtures/verified-change/production-validation/report.json")));
  assert.ok(existsSync(join(ROOT, "schema/production-validation.schema.json")));
});
