/**
 * The 0.2.13 acceptance ledger: 27 product scenarios — nine epics of three issues each — with a stable acceptance id and
 * a committed test. This check fails closed when a row is missing, duplicated, deferred without a reason, or names a
 * test that is not in the checkout, so a release claim can only point at a result that exists.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ledger = read("docs/acceptance-ledger-0.2.13.md");
const scope = JSON.parse(read("release/scope.json")) as { features: { id: string; case?: string; release?: string }[] };
const ROW = /^\| `([a-z0-9-]+-\d+)` [^|]* \| \[#(\d+)\]\(https:\/\/github\.com\/velella-sh\/mizzen\/issues\/(\d+)\) \| `([^`]+)` \| `(test\/[A-Za-z0-9_./-]+\.test\.ts)` \| (shipped|deferred)(?: \| ([^|]*))? \|$/;

interface Row {
  readonly key: string;
  readonly issue: number;
  readonly id: string;
  readonly file: string;
  readonly status: string;
  readonly reason?: string;
}

const rows: Row[] = ledger.split("\n").flatMap((line) => {
  const match = ROW.exec(line);
  return match === null ? [] : [{
    key: match[1]!,
    issue: Number(match[2]),
    id: match[4]!,
    file: match[5]!,
    status: match[6]!,
    ...(match[7] === undefined ? {} : { reason: match[7].trim() }),
  }];
});

/** The acceptance ids a row key may carry: its own, the installed-package case's shorter id, or the scope's case. */
function allowedIds(key: string): readonly string[] {
  const base = key.replace(/-\d+$/, "");
  const scoped = scope.features.find((feature) => feature.id === key && feature.release === "0.2.13")?.case;
  return [`acc-0213-${key}`, `acc-0213-${base}`, ...(scoped === undefined ? [] : [scoped])];
}

test("the ledger maps all 27 product scenarios, each once, to a committed test", () => {
  assert.equal(rows.length, 27);
  assert.equal(new Set(rows.map((row) => row.key)).size, 27, "a scenario key appears twice");
  assert.equal(new Set(rows.map((row) => row.issue)).size, 27, "an issue appears twice");
  for (const row of rows) {
    assert.ok(allowedIds(row.key).includes(row.id), `${row.key} has an unexpected acceptance id ${row.id}`);
    assert.ok(existsSync(new URL(`../${row.file}`, import.meta.url)), `${row.key} names a missing test ${row.file}`);
  }
});

test("every row is shipped, and every epic count adds up to 27", () => {
  for (const row of rows) {
    assert.equal(row.status, "shipped", `${row.key} is not shipped`);
    assert.equal(row.reason, undefined, `${row.key} is shipped but carries a deferral reason`);
  }
  const counts = [...ledger.matchAll(/^\| [^|]+ \(`([a-z0-9-]+)`\) \| (\d+) \|$/gm)].map((match) => Number(match[2]));
  assert.equal(counts.length, 9);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 27);
  assert.match(ledger, /\*\*Total\*\* \| \*\*27\*\*/);
});

test("every scenario issue is the roadmap's three issues: a contract, an implementation, and a package test", () => {
  const epics: Record<string, readonly number[]> = {
    "real-profile-optimization": [2217, 2218, 2219],
    "large-site-incremental": [2221, 2222, 2223],
    "gateway-efficiency": [2225, 2226, 2227],
    "index-efficiency": [2229, 2230, 2231],
    "import-efficiency": [2233, 2234, 2235],
    "actionable-observability": [2237, 2238, 2239],
    "recovery-assurance": [2241, 2242, 2243],
    "external-compatibility-lab": [2245, 2246, 2247],
    "upgrade-simplification": [2249, 2250, 2251],
  };
  for (const [epic, issues] of Object.entries(epics)) {
    const found = rows.filter((row) => row.key.startsWith(`${epic}-`)).map((row) => row.issue);
    assert.deepEqual([...found].sort((a, b) => a - b), issues, `${epic} does not list its three issues`);
  }
});
