/**
 * The Debt Closure or Scheduling contract (#2284), checked against the fixtures the implementation and the installed
 * case read. The 0.2.14 ledger parses to exactly its bytes and closes against the repository's own `shortcut:` markers;
 * the published schema accepts the valid ledgers and refuses the invalid one; every refusal the reader and the review
 * can report is exercised with its code and location; and the release scope names the three children.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { DebtLedger } from "../src/contracts/debt.ts";
import { collectShortcutMarkers, parseDebtLedger, reviewDebt, reviewDebtAt, scanShortcutMarkers, serializeDebtLedger } from "../src/gates/debt.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIR = new URL("./fixtures/verified-change/debt-closure/", import.meta.url);

function read(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, DIR), "utf8")) as unknown;
}

function text(name: string): string {
  return readFileSync(new URL(name, DIR), "utf8");
}

function parsed(name: string): DebtLedger {
  const result = parseDebtLedger(read(name));
  assert.deepEqual(result.problems, []);
  assert.ok(result.ledger !== undefined);
  return result.ledger;
}

/** A pair of [path, code] for parse problems, or [path, line, column, code] for a review problem. */
function positions(problems: readonly { path: string; code: string; line?: number; column?: number }[]): (string | number)[][] {
  return problems.map((problem) =>
    problem.line === undefined ? [problem.path, problem.code] : [problem.path, problem.line, problem.column ?? 0, problem.code],
  );
}

test("the 0.2.14 ledger parses to its bytes and closes against the repository markers", () => {
  const ledger = parsed("ledger-0.2.14.json");
  assert.equal(ledger.package, "0.2.14");
  assert.deepEqual(ledger.scope, ["src", "test"]);
  assert.equal(ledger.entries.length, 22);
  assert.ok(ledger.entries.every((entry) => entry.status === "scheduled"), "every recorded debt is scheduled");
  assert.ok(ledger.entries.every((entry) => entry.owner !== undefined && entry.rationale !== undefined), "every scheduled debt has an owner and rationale");
  assert.equal(serializeDebtLedger(ledger), text("ledger-0.2.14.json"));

  const markers = collectShortcutMarkers(ROOT, ledger.scope);
  assert.equal(markers.length, ledger.entries.length, "the ledger records every marker in scope");
  const report = reviewDebt(ledger, markers);
  assert.equal(report.outcome, "closed");
  assert.deepEqual(report.problems, []);
  assert.equal(report.entries.length, ledger.entries.length);
  assert.ok(report.entries.every((entry) => entry.outcome === "scheduled"));
  assert.deepEqual(reviewDebt(ledger, markers), report, "the same input gives the same report");
  assert.deepEqual(parseDebtLedger(JSON.parse(serializeDebtLedger(ledger)) as unknown).ledger, ledger);
});

test("the published schema accepts both valid ledgers and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/debt-ledger.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
  assert.equal(validate(read("ledger-0.2.14.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(read("ledger-valid.json")), true, JSON.stringify(validate.errors));
  assert.equal(validate(read("ledger-invalid.json")), false);

  const valid = parsed("ledger-valid.json");
  const scheduled = valid.entries.find((entry) => entry.status === "scheduled")!;
  for (const field of ["owner", "rationale"] as const) {
    const missing = { ...valid, entries: valid.entries.map((entry) => (entry.id === scheduled.id ? { ...scheduled, [field]: undefined } : entry)) };
    assert.equal(validate(missing), false, `the schema refuses a scheduled entry without ${field}`);
    assert.deepEqual(positions(parseDebtLedger(missing).problems), [[`/entries/1/${field}`, `debt.${field}`]]);
  }
  const traversing = { ...scheduled, path: "../src/sample.ts" };
  assert.equal(validate({ ...valid, entries: [traversing] }), false);
  assert.deepEqual(positions(parseDebtLedger({ ...valid, entries: [traversing] }).problems), [["/entries/0/path", "debt.path"]]);
  const dotted = { ...scheduled, path: "src/./sample.ts" };
  assert.equal(validate({ ...valid, entries: [dotted] }), false);
  const emptySegment = { ...scheduled, path: "src//sample.ts" };
  assert.equal(validate({ ...valid, entries: [emptySegment] }), false);
});

test("the invalid fixture gives one positioned problem for every shape and scope refusal", () => {
  const result = parseDebtLedger(read("ledger-invalid.json"));
  assert.equal(result.ledger, undefined);
  assert.deepEqual(positions(result.problems), [
    ["/entries/0/column", "debt.column"],
    ["/entries/0/extra", "debt.unknown-key"],
    ["/entries/0/id", "debt.id"],
    ["/entries/0/line", "debt.line"],
    ["/entries/0/owner", "debt.owner"],
    ["/entries/0/path", "debt.path"],
    ["/entries/0/rationale", "debt.rationale"],
    ["/entries/0/status", "debt.status"],
    ["/entries/1/owner", "debt.owner"],
    ["/entries/2/rationale", "debt.rationale"],
    ["/entries/4", "debt.type"],
    ["/extra", "debt.unknown-key"],
    ["/package", "debt.package"],
    ["/scope/1", "debt.scope"],
    ["/scope/2", "debt.scope"],
    ["/scope/3", "debt.scope"],
    ["/version", "debt.version"],
  ]);
});

test("duplicates, non-objects, and an entry outside the scope are refused", () => {
  const valid = parsed("ledger-valid.json");
  const duplicate = { ...valid, entries: [...valid.entries, valid.entries[0]!] };
  assert.deepEqual(positions(parseDebtLedger(duplicate).problems), [
    ["/entries/2", "debt.duplicate-entry"],
    ["/entries/2/id", "debt.duplicate-id"],
  ]);
  assert.deepEqual(positions(parseDebtLedger("x").problems), [["", "debt.type"]]);
  assert.deepEqual(positions(parseDebtLedger({ ...valid, entries: "x" }).problems), [["/entries", "debt.type"]]);
  assert.deepEqual(positions(parseDebtLedger({ ...valid, scope: [] }).problems), [["/scope", "debt.scope"]]);
  const outside = { ...valid, entries: [{ ...valid.entries[0]!, path: "docs/sample.ts" }] };
  assert.deepEqual(positions(parseDebtLedger(outside).problems), [["/entries/0/path", "debt.scope"]]);
  const dotted = { ...valid, entries: [{ ...valid.entries[0]!, path: "src/./sample.ts" }] };
  assert.deepEqual(positions(parseDebtLedger(dotted).problems), [["/entries/0/path", "debt.path"]]);
  const emptySegment = { ...valid, entries: [{ ...valid.entries[0]!, path: "src//sample.ts" }] };
  assert.deepEqual(positions(parseDebtLedger(emptySegment).problems), [["/entries/0/path", "debt.path"]]);
  assert.deepEqual(positions(parseDebtLedger({ ...valid, "a/b": true }).problems), [["/a~1b", "debt.unknown-key"]]);
  const escaped = { ...valid, entries: [{ ...valid.entries[0]!, "x~y": 1 }] };
  assert.deepEqual(positions(parseDebtLedger(escaped).problems), [["/entries/0/x~0y", "debt.unknown-key"]]);
});

test("a scheduled marker and a resolved marker close when the source agrees", () => {
  const markers = scanShortcutMarkers(text("sample.ts.txt"), "src/sample.ts");
  assert.deepEqual(markers.map((marker) => [marker.path, marker.line, marker.column]), [["src/sample.ts", 2, 4]]);
  const report = reviewDebt(parsed("ledger-valid.json"), markers);
  assert.equal(report.outcome, "closed");
  assert.deepEqual(report.problems, []);
  assert.deepEqual(
    report.entries.map(({ id, status, outcome }) => ({ id, status, outcome })),
    [
      { id: "sample-cache", status: "scheduled", outcome: "scheduled" },
      { id: "removed-shortcut", status: "resolved", outcome: "resolved" },
    ].sort((a, b) => (a.id < b.id ? -1 : 1)),
  );
});

test("a marker the ledger does not record is a hidden shortcut at its source location", () => {
  const markers = scanShortcutMarkers(text("sample.ts.txt"), "src/sample.ts");
  const report = reviewDebt({ ...parsed("ledger-valid.json"), entries: [] }, markers);
  assert.equal(report.outcome, "open");
  assert.deepEqual(positions(report.problems), [["src/sample.ts", 2, 4, "debt.hidden-shortcut"]]);
});

test("a scheduled entry without its marker and a resolved entry that still has one are refused", () => {
  const ledger = parsed("ledger-valid.json");
  const missing = reviewDebt(ledger, []);
  assert.equal(missing.outcome, "open");
  assert.deepEqual(positions(missing.problems), [["src/sample.ts", 2, 4, "debt.missing-shortcut"]]);
  assert.equal(missing.entries.find((entry) => entry.id === "sample-cache")?.outcome, "open");

  const markers = scanShortcutMarkers(text("sample.ts.txt"), "src/sample.ts");
  const resolved = { ...ledger, entries: ledger.entries.map((entry) => (entry.status === "scheduled" ? { ...entry, status: "resolved" as const } : entry)) };
  const stillThere = reviewDebt(resolved, markers);
  assert.equal(stillThere.outcome, "open");
  assert.deepEqual(positions(stillThere.problems), [["src/sample.ts", 2, 4, "debt.resolved-shortcut"]]);
});

test("the scanner finds real comments in .ts code and ignores prose, strings, templates, and regex bodies", () => {
  const lines = [
    'const a = "// shortcut: not a comment";',
    "  // shortcut: inline comment line",
    "/*",
    " * shortcut: block comment line",
    " * a shortcut: in prose",
    " */",
    "/* shortcut: opener */",
    "const inline = 1; // shortcut: trailing comment",
    "const template = `line one",
    "// shortcut: inside template",
    "line three`;",
    "const afterSubstitution = `a ${x} b`; // shortcut: closes a substitution",
    "const nested = `value: ${",
    "  // shortcut: inside interpolation",
    "  count",
    "}`;",
    "const y = x++ / 2; // shortcut: after postfix increment",
    "const q = value! / count; // shortcut: after non-null assertion",
    "const r = /'/; // shortcut: after regex literal",
    "const x = foo as Array<Bar> /* shortcut: after generic */;",
    "const q2 = value > // shortcut: after comparison",
    "const bigger = left > right",
    "// shortcut: after a greater-than line",
    "/** shortcut: doc */",
    "/*",
    "shortcut: bare",
    "*/",
    "if (ok) /'/.test(s); // shortcut: after if regex",
    'else /`/.test(s); // shortcut: after else regex',
    "while (ok) /'/.test(s); // shortcut: after while regex",
    'if (x === "(") /`/.test(s); // shortcut: after string paren regex',
    "// helper",
    "/`/.test(s); // shortcut: after comment regex",
  ];
  assert.deepEqual(
    scanShortcutMarkers(lines.join("\n"), "src/example.ts").map((marker) => [marker.line, marker.column]),
    [
      [2, 6],
      [4, 4],
      [7, 4],
      [8, lines[7]!.indexOf("shortcut:") + 1],
      [12, lines[11]!.indexOf("shortcut:") + 1],
      [14, lines[13]!.indexOf("shortcut:") + 1],
      [17, lines[16]!.indexOf("shortcut:") + 1],
      [18, lines[17]!.indexOf("shortcut:") + 1],
      [19, lines[18]!.indexOf("shortcut:") + 1],
      [20, lines[19]!.indexOf("shortcut:") + 1],
      [21, lines[20]!.indexOf("shortcut:") + 1],
      [23, lines[22]!.indexOf("shortcut:") + 1],
      [24, lines[23]!.indexOf("shortcut:") + 1],
      [26, lines[25]!.indexOf("shortcut:") + 1],
      [28, lines[27]!.indexOf("shortcut:") + 1],
      [29, lines[28]!.indexOf("shortcut:") + 1],
      [30, lines[29]!.indexOf("shortcut:") + 1],
      [31, lines[30]!.indexOf("shortcut:") + 1],
      [33, lines[32]!.indexOf("shortcut:") + 1],
    ],
  );
});

test("the scanner reads JSX comments and text in .tsx files", () => {
  const lines = [
    "const view = <div>{/* shortcut: keep x */}</div>;",
    "const view2 = <p>Don't</p>; // shortcut: after JSX apostrophe",
    "const view3 = <p>// shortcut: shown</p>;",
    "const view4 = <p>see // shortcut: shown</p>;",
    "const view5 = <p>see /* shortcut: shown */</p>;",
    "// shortcut: after JSX text",
    'const prop = <div title={/* shortcut: attr */ "x"} />;',
    "const handler = <div onClick={() => {",
    "  // shortcut: attr line",
    "  go();",
    "}} />;",
    "const f = <T,>(x: T) => x; // shortcut: one",
    "const g = 1; // shortcut: two",
    "const generic = <T extends unknown>(x: T) => x; // shortcut: three",
    "const f2 = <T,>(x: T): T => x; // shortcut: with return type",
    "const g2 = <T extends object>(x: T): T => x; // shortcut: constrained return type",
    "const v = <div>(x) => y</div>; // shortcut: child arrow text",
    'const prop2 = <div title={/* don\'t */ "x"} />; // shortcut: apostrophe in prop comment',
    "const prop3 = <div title={/'/} />; // shortcut: regex in prop",
    "const f3 = <T,>(x: T) => x; // shortcut: before Table",
    "const viewTable = <Table><tr /></Table>; // shortcut: table",
    "const v2 = <p>see <br /> // shortcut: shown</p>;",
    'const attrComment = <div /* shortcut: attr */ title="x" />; // shortcut: after',
    'const attrApostrophe = <div /* don\'t */ title={/* shortcut: reason */ "x"} />;',
    "const f4 = <T,>(x: T) => x; // shortcut: before string",
    'const s = "</T>";',
    "const f5 = <T extends unknown>(x: T) => x; // shortcut: before comment",
    "// </T is closing",
    "const f6 = <T extends Array<string>>(x: T) => x; // shortcut: nested type arg",
    'const a = <Component<Props> value="x" />; // shortcut: generic jsx',
    "const f7 = <T extends unknown>(x: T) => x; // shortcut: same name arrow",
    "const viewSameName = <T>hello</T>; // shortcut: same name jsx",
    "const list = [<T extends unknown>(x: T) => x, <T>hi</T>]; // shortcut: real",
    "const f = <T extends unknown>(x: T) => x, v = <T>hi</T>; // shortcut: real",
    "const viewNote = /* note */ <p>see // shortcut: shown</p>; // shortcut: real",
  ];
  assert.deepEqual(
    scanShortcutMarkers(lines.join("\n"), "src/example.tsx").map((marker) => [marker.line, marker.column]),
    [
      [1, lines[0]!.indexOf("shortcut:") + 1],
      [2, lines[1]!.indexOf("shortcut:") + 1],
      [6, lines[5]!.indexOf("shortcut:") + 1],
      [7, lines[6]!.indexOf("shortcut:") + 1],
      [9, lines[8]!.indexOf("shortcut:") + 1],
      [12, lines[11]!.indexOf("shortcut:") + 1],
      [13, lines[12]!.indexOf("shortcut:") + 1],
      [14, lines[13]!.indexOf("shortcut:") + 1],
      [15, lines[14]!.indexOf("shortcut:") + 1],
      [16, lines[15]!.indexOf("shortcut:") + 1],
      [17, lines[16]!.indexOf("shortcut:") + 1],
      [18, lines[17]!.indexOf("shortcut:") + 1],
      [19, lines[18]!.indexOf("shortcut:") + 1],
      [20, lines[19]!.indexOf("shortcut:") + 1],
      [21, lines[20]!.indexOf("shortcut:") + 1],
      [23, lines[22]!.indexOf("shortcut:") + 1],
      [23, lines[22]!.indexOf("shortcut:", lines[22]!.indexOf("shortcut:") + 1) + 1],
      [24, lines[23]!.indexOf("shortcut:") + 1],
      [25, lines[24]!.indexOf("shortcut:") + 1],
      [27, lines[26]!.indexOf("shortcut:") + 1],
      [29, lines[28]!.indexOf("shortcut:") + 1],
      [30, lines[29]!.indexOf("shortcut:") + 1],
      [31, lines[30]!.indexOf("shortcut:") + 1],
      [32, lines[31]!.indexOf("shortcut:") + 1],
      [33, lines[32]!.indexOf("shortcut:") + 1],
      [34, lines[33]!.indexOf("shortcut:") + 1],
      [35, lines[34]!.lastIndexOf("shortcut:") + 1],
    ],
  );
});

test("a scope root that is not a directory is reported as debt.scope before scanning", () => {
  const ledger: DebtLedger = { version: 1, package: "0.2.14", scope: ["srcc"], entries: [] };
  const report = reviewDebtAt(ROOT, ledger);
  assert.equal(report.outcome, "open");
  assert.deepEqual(report.problems.map((problem) => [problem.path, problem.line, problem.column, problem.code]), [["srcc", 1, 1, "debt.scope"]]);
  const fileScope: DebtLedger = { ...ledger, scope: ["package.json"] };
  assert.deepEqual(reviewDebtAt(ROOT, fileScope).problems.map((problem) => [problem.path, problem.code]), [["package.json", "debt.scope"]]);
});

test("collectShortcutMarkers reads hidden subdirectories under a scope root", () => {
  const dir = mkdtempSync(join(tmpdir(), "mizzen-debt-hidden-"));
  try {
    mkdirSync(join(dir, "src", ".hidden"), { recursive: true });
    writeFileSync(join(dir, "src", ".hidden", "a.ts"), "// shortcut: hidden\n");
    assert.deepEqual(
      collectShortcutMarkers(dir, ["src"]).map((marker) => [marker.path, marker.line, marker.column]),
      [["src/.hidden/a.ts", 1, 4]],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("overlapping scope roots report each hidden marker once", () => {
  const ledger: DebtLedger = { version: 1, package: "0.2.14", scope: ["src", "src/data"], entries: [] };
  const markers = collectShortcutMarkers(ROOT, ledger.scope);
  const locations = markers.map((marker) => `${marker.path}:${marker.line}:${marker.column}`);
  assert.equal(new Set(locations).size, locations.length, "collection deduplicates overlapping roots");
  const report = reviewDebt(ledger, markers);
  assert.equal(report.outcome, "open");
  assert.equal(new Set(report.problems.map((found) => `${found.path}:${found.line}:${found.column}`)).size, report.problems.length);
});

test("the debt script exits 0 on the release ledger and 1 on parse and review failures", () => {
  const run = (args: string[]) => spawnSync(process.execPath, [join(ROOT, "scripts/debt.ts"), ...args], { cwd: ROOT, encoding: "utf8" });
  const clean = run([]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /22 debts reviewed, outcome closed, 0 problems/);
  const invalid = run(["test/fixtures/verified-change/debt-closure/ledger-invalid.json"]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /debt\.version/);
  const open = run(["test/fixtures/verified-change/debt-closure/ledger-valid.json"]);
  assert.equal(open.status, 1);
  assert.match(open.stderr, /debt\.missing-shortcut src\/sample\.ts:2:4/);
  const dir = mkdtempSync(join(tmpdir(), "mizzen-debt-scope-"));
  try {
    const ledger = join(dir, "ledger.json");
    writeFileSync(ledger, JSON.stringify({ version: 1, package: "0.2.14", scope: ["srcc"], entries: [] }));
    const badScope = run([ledger]);
    assert.equal(badScope.status, 1);
    assert.match(badScope.stderr, /debt\.scope srcc:1:1/);
    assert.doesNotMatch(badScope.stderr, /Error/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the release scope names the three debt-closure children as shipped", () => {
  const scope = JSON.parse(readFileSync(new URL("../release/scope.json", import.meta.url), "utf8")) as {
    features: readonly { id: string; status: string; release: string; epic: number; issue?: number; test?: string; case?: string }[];
  };
  const features = scope.features.filter((feature) => feature.epic === 2284);
  assert.deepEqual(
    features.map((feature) => [feature.id, feature.issue, feature.release, feature.status]),
    [
      ["debt-closure-1", 2285, "0.2.14", "shipped"],
      ["debt-closure-2", 2286, "0.2.14", "shipped"],
      ["debt-closure-3", 2287, "0.2.14", "shipped"],
    ],
  );
  for (const feature of features) assert.ok(feature.test !== undefined || feature.case !== undefined, `${feature.id} names its test`);
});
