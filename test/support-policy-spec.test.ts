/**
 * The Support and Backport Policy contract (`SUPPORT_POLICY_VERSION`, version 1): the closed support matrix, the
 * stable `support.*` diagnostics, the rendered `SECURITY.md` block, and the check against `package.json` and
 * `SECURITY.md`. The valid, invalid, and stale fixtures pin the outcome of each case, and the published schema agrees
 * with the reader.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { SupportMatrix, SupportProblem } from "../src/contracts/support-policy.ts";
import { SUPPORT_POLICY_VERSION } from "../src/contracts/version.ts";
import {
  checkSupportPolicy,
  parseSupportMatrix,
  renderSupportMatrix,
  serializeSupportMatrix,
  supportPolicyRows,
} from "../src/support/policy.ts";

const DIR = fileURLToPath(new URL("./fixtures/support-policy/", import.meta.url));
const READ = (name: string): string => readFileSync(`${DIR}${name}`, "utf8");

interface Expected {
  readonly validRows: readonly { readonly version: string; readonly released: string; readonly supportUntil: string; readonly securityUntil: string | null }[];
  readonly invalidMatrix: readonly { readonly path: string; readonly code: string }[];
  readonly staleSecurity: { readonly path: string; readonly code: string; readonly line: number; readonly column: number };
}

const EXPECTED = JSON.parse(READ("expected.json")) as Expected;

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
const schema = JSON.parse(readFileSync(new URL("../schema/support-matrix.schema.json", import.meta.url), "utf8")) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

function json(name: string): unknown {
  return JSON.parse(READ(name)) as unknown;
}

function parsed(name: string): SupportMatrix {
  const result = parseSupportMatrix(json(name));
  assert.deepEqual(result.problems, []);
  assert.ok(result.matrix !== undefined);
  return result.matrix;
}

function pairs(problems: readonly SupportProblem[]): { path: string; code: string }[] {
  return problems.map(({ path, code }) => ({ path, code }));
}

test("the contract version is 1, serializes canonically, and the schema is draft 2020-12", () => {
  assert.equal(SUPPORT_POLICY_VERSION, 1);
  assert.equal((schema as { $schema?: string }).$schema, "https://json-schema.org/draft/2020-12/schema");
  const matrix = parsed("matrix-valid.json");
  assert.equal(serializeSupportMatrix(matrix), READ("matrix-valid.json"));
  assert.deepEqual(validate(matrix), true, JSON.stringify(validate.errors));
});

test("the valid fixture parses, validates, computes its rows, and renders its SECURITY.md block", () => {
  const matrix = parsed("matrix-valid.json");
  assert.deepEqual(matrix.releases.map((release) => release.version), ["0.2.13", "0.2.12"]);
  const rows = supportPolicyRows(matrix);
  assert.deepEqual(rows, EXPECTED.validRows);
  assert.equal(renderSupportMatrix(matrix), READ("security-valid.md").replace("# Security policy\n\n", "").trimEnd());
});

test("the invalid fixture reports exactly the pinned paths and codes, each with a message", () => {
  const result = parseSupportMatrix(json("matrix-invalid.json"));
  assert.equal(result.matrix, undefined);
  assert.deepEqual(pairs(result.problems), EXPECTED.invalidMatrix);
  for (const problem of result.problems) assert.notEqual(problem.message.trim(), "");
});

test("the published schema refuses an unknown key, version, node range, empty releases, and bad release fields", () => {
  const valid = parsed("matrix-valid.json");
  assert.equal(validate({ ...valid, owner: "docs" }), false);
  assert.equal(validate({ ...valid, version: 2 }), false);
  assert.equal(validate({ ...valid, node: "24" }), false);
  assert.equal(validate({ ...valid, releases: [] }), false);
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "2026-13-01", securityBackport: true }] }), false);
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "2026-02-30", securityBackport: true }] }), false);
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "0000-01-01", securityBackport: true }] }), false);
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "2026-04-31", securityBackport: true }] }), false);
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "2024-02-29", securityBackport: true }] }), true, "a leap day is a real date");
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "2026-02-29", securityBackport: true }] }), false);
  assert.equal(validate({ ...valid, releases: [{ version: "0.2.13", released: "2026-12-13", securityBackport: "yes" }] }), false);
});

test("the reader refuses non-objects, bad months, empty releases, and duplicate versions", () => {
  const valid = parsed("matrix-valid.json");
  assert.deepEqual(pairs(parseSupportMatrix("x").problems), [{ path: "", code: "support.type" }]);
  assert.deepEqual(pairs(parseSupportMatrix({ ...valid, supportMonths: 0 }).problems), [{ path: "/supportMonths", code: "support.support-months" }]);
  assert.deepEqual(pairs(parseSupportMatrix({ ...valid, securityBackportMonths: 1.5 }).problems), [{ path: "/securityBackportMonths", code: "support.security-months" }]);
  assert.deepEqual(pairs(parseSupportMatrix({ ...valid, securityBackportMonths: 3 }).problems), [{ path: "/securityBackportMonths", code: "support.security-months" }]);
  assert.deepEqual(pairs(parseSupportMatrix({ ...valid, releases: [] }).problems), [{ path: "/releases", code: "support.releases" }]);
  const duplicate = { ...valid, releases: [...valid.releases, ...valid.releases] };
  assert.deepEqual(pairs(parseSupportMatrix(duplicate).problems), [
    { path: "/releases/2", code: "support.duplicate-version" },
    { path: "/releases/3", code: "support.duplicate-version" },
  ]);
  const combined = { ...valid, owner: "docs", releases: [...valid.releases, valid.releases[0]!] };
  assert.deepEqual(pairs(parseSupportMatrix(combined).problems), [
    { path: "/owner", code: "support.unknown-key" },
    { path: "/releases/2", code: "support.duplicate-version" },
  ]);
  const escaped = {
    ...valid,
    "a/b": true,
    releases: [{ ...valid.releases[0]!, "x~y": true }, ...valid.releases.slice(1)],
  };
  assert.deepEqual(pairs(parseSupportMatrix(escaped).problems), [
    { path: "/a~1b", code: "support.unknown-key" },
    { path: "/releases/0/x~0y", code: "support.unknown-key" },
  ]);
});

test("month arithmetic clamps to the last day of a shorter month", () => {
  const parsedMatrix = parseSupportMatrix({
    version: 1,
    node: ">=24",
    supportMonths: 1,
    securityBackportMonths: 2,
    releases: [{ version: "0.2.13", released: "2026-01-31", securityBackport: true }],
  });
  assert.deepEqual(parsedMatrix.problems, []);
  assert.ok(parsedMatrix.matrix !== undefined);
  assert.deepEqual(supportPolicyRows(parsedMatrix.matrix), [
    { version: "0.2.13", released: "2026-01-31", supportUntil: "2026-02-28", securityUntil: "2026-03-31" },
  ]);
});

test("the check passes the valid fixture and reports a stale block at its line", () => {
  const matrix = parsed("matrix-valid.json");
  const input = { packageVersion: "0.2.13", nodeEngine: ">=24", security: READ("security-valid.md") };
  const report = checkSupportPolicy(matrix, input);
  assert.equal(report.passed, true, JSON.stringify(report.problems));
  assert.deepEqual(report.releases, EXPECTED.validRows);
  assert.deepEqual(checkSupportPolicy(matrix, input), report, "the same input gives the same report");

  const stale = checkSupportPolicy(matrix, { ...input, security: READ("security-stale.md") });
  assert.equal(stale.passed, false);
  assert.deepEqual(
    stale.problems.map(({ path, code, line, column }) => ({ path, code, line, column })),
    [EXPECTED.staleSecurity],
  );
});

test("the check reports a missing block, a node mismatch, and an unlisted package version", () => {
  const matrix = parsed("matrix-valid.json");
  const base = { packageVersion: "0.2.13", nodeEngine: ">=24", security: READ("security-valid.md") };

  const missing = checkSupportPolicy(matrix, { ...base, security: "# Security policy\n" });
  assert.equal(missing.passed, false);
  assert.deepEqual(
    missing.problems.map(({ path, code, line, column }) => ({ path, code, line, column })),
    [{ path: "SECURITY.md", code: "support.security-block", line: 1, column: 1 }],
  );

  const duplicated = checkSupportPolicy(matrix, { ...base, security: `${base.security}\n${renderSupportMatrix(matrix)}\n` });
  assert.equal(duplicated.passed, false);
  assert.deepEqual(pairs(duplicated.problems), [{ path: "SECURITY.md", code: "support.security-block" }]);

  const node = checkSupportPolicy(matrix, { ...base, nodeEngine: ">=25" });
  assert.deepEqual(pairs(node.problems), [{ path: "/node", code: "support.node-mismatch" }]);

  const unlisted = checkSupportPolicy(matrix, { ...base, packageVersion: "0.3.0" });
  assert.deepEqual(pairs(unlisted.problems), [{ path: "/releases", code: "support.current-unlisted" }]);
});

test("the release scope names the three support-policy children as shipped", () => {
  const scope = JSON.parse(readFileSync(new URL("../release/scope.json", import.meta.url), "utf8")) as {
    features: readonly { id: string; status: string; release: string; epic: number; issue?: number; test?: string; case?: string }[];
  };
  const features = scope.features.filter((feature) => feature.epic === 2280);
  assert.deepEqual(
    features.map((feature) => [feature.id, feature.issue, feature.release, feature.status]),
    [
      ["support-policy-1", 2281, "0.2.14", "shipped"],
      ["support-policy-2", 2282, "0.2.14", "shipped"],
      ["support-policy-3", 2283, "0.2.14", "shipped"],
    ],
  );
  for (const feature of features) assert.ok(feature.test !== undefined || feature.case !== undefined, `${feature.id} names its test`);
});
