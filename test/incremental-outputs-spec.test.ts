/**
 * The Incremental Outputs contract, checked against the fixtures the implementation and the installed case read. A
 * narrow plan names only the outputs one change rebuilt, with the shortest chain to each changed input; a complete plan
 * lists every output and the reason the whole site ran; the invalid fixture pins one positioned problem for every shape
 * this version refuses. The valid fixtures are also validated against the published JSON schema, so a schema the
 * package ships and the fixtures a reader checks agree.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { INVALIDATION_PLAN_VERSION } from "../src/contracts/version.ts";
import type { InvalidationPlan } from "../src/contracts/invalidation.ts";
import { formatInvalidationReport, parseInvalidationPlan, planInvalidation, serializeInvalidationPlan } from "../src/pipeline/invalidation.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/incremental-outputs/", import.meta.url));

interface ExpectedCase {
  readonly id: string;
  readonly input: string;
  readonly plan: boolean;
  readonly complete?: boolean;
  readonly reasons?: readonly string[];
  readonly outputs?: readonly string[];
  readonly actions?: readonly string[];
  readonly collections?: readonly string[];
  readonly dependencies?: { readonly parsed: number; readonly persisted: number; readonly edges: number };
  readonly writes?: { readonly written: number; readonly reused: number; readonly deleted: number };
  readonly codes: readonly string[];
  readonly paths: readonly string[];
}

const EXPECTED = JSON.parse(readFileSync(join(DIR, "expected.json"), "utf8")) as {
  readonly version: number;
  readonly cases: readonly ExpectedCase[];
};

/** Reads one checked-in plan as JSON, keeping the shape a reader sees. */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), "utf8"));
}

test("the fixture set pins the version this release writes", () => {
  assert.equal(EXPECTED.version, INVALIDATION_PLAN_VERSION);
  assert.equal(EXPECTED.cases.length, 3);
  assert.deepEqual(EXPECTED.cases.map((entry) => entry.id), ["narrow", "complete", "invalid"]);
});

test("the published schema accepts both valid plans and refuses the invalid one", () => {
  const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
  const schema = JSON.parse(readFileSync(new URL("../schema/invalidation-plan.schema.json", import.meta.url), "utf8")) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  for (const entry of EXPECTED.cases.filter((candidate) => candidate.plan)) {
    const plan = fixture(entry.input);
    assert.equal(validate(plan), true, `${entry.input}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(validate(fixture("plan-invalid.json")), false, "the schema refuses the invalid plan");
});

test("each valid fixture parses to exactly the plan it records", () => {
  for (const entry of EXPECTED.cases.filter((candidate) => candidate.plan)) {
    const parsed = parseInvalidationPlan(fixture(entry.input));
    assert.deepEqual(parsed.problems, [], `${entry.input} parsed with problems`);
    const plan = parsed.plan as InvalidationPlan;
    assert.equal(plan.complete, entry.complete, `${entry.input}: complete`);
    assert.deepEqual(plan.reasons.map((reason) => reason.kind), entry.reasons, `${entry.input}: reasons`);
    assert.deepEqual(plan.outputs.map((output) => output.id), entry.outputs, `${entry.input}: outputs`);
    assert.deepEqual(plan.outputs.map((output) => output.action), entry.actions, `${entry.input}: actions`);
    assert.deepEqual(plan.collections.map((collection) => collection.id), entry.collections, `${entry.input}: collections`);
    // The additive blocks (#2220): a plan that carries them reads them back exactly, and a plan that omits them has none.
    assert.deepEqual(plan.dependencies, entry.dependencies, `${entry.input}: dependencies`);
    assert.deepEqual(plan.writes, entry.writes, `${entry.input}: writes`);
    // Every cause chain runs from its output to the changed input, and its one-line explanation says the same.
    for (const output of plan.outputs) {
      for (const cause of [...output.direct, ...output.transitive]) {
        assert.equal(cause.chain[0]!.id, output.id, `${entry.input}: a chain starts at its output`);
        assert.equal(cause.chain.at(-1)!.id, cause.node, `${entry.input}: a chain ends at the changed input`);
        assert.equal(cause.chain.map((step) => step.path).join(" → "), cause.explanation.slice(0, -(cause.kind.length + 3)));
      }
    }
  }
});

test("the invalid fixture gives one positioned problem for every shape this version refuses", () => {
  const parsed = parseInvalidationPlan(fixture("plan-invalid.json"));
  assert.equal(parsed.plan, undefined, "a shape problem stops the plan");
  const entry = EXPECTED.cases.find((candidate) => candidate.id === "invalid")!;
  // Problems are sorted by path then code, so the recorded lists are the reader's own order.
  assert.deepEqual(parsed.problems.map((problem) => problem.code), entry.codes);
  assert.deepEqual(parsed.problems.map((problem) => problem.path), entry.paths);
  for (const problem of parsed.problems) assert.notEqual(problem.message.trim(), "", `${problem.path} has a message`);
});

/** A minimal valid plan to bend one field at a time. */
function validPlan(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DIR, "plan-complete.json"), "utf8")) as Record<string, unknown>;
}

test("the additive dependency and write blocks are read back and round-trip through the serializer", () => {
  const parsed = parseInvalidationPlan(fixture("plan-narrow.json"));
  assert.deepEqual(parsed.problems, []);
  const plan = parsed.plan as InvalidationPlan;
  assert.deepEqual(plan.dependencies, { parsed: 1, persisted: 2, edges: 5 });
  assert.deepEqual(plan.writes, { written: 1, reused: 2, deleted: 0 });
  // The serializer writes the same blocks in a fixed order, so the bytes are the fixture's own.
  const round = parseInvalidationPlan(JSON.parse(serializeInvalidationPlan(plan)));
  assert.deepEqual(round.problems, []);
  assert.deepEqual(round.plan!.writes, plan.writes);
  assert.deepEqual(round.plan!.dependencies, plan.dependencies);

  // A plan without the blocks reads none, so a document written before they existed still parses.
  const older = validPlan();
  assert.deepEqual(parseInvalidationPlan(older).plan!.writes, undefined);
  assert.deepEqual(parseInvalidationPlan(older).plan!.dependencies, undefined);
});

test("the reader refuses a dependency or write block with an unknown key or a value that is not a count", () => {
  const badWrite = validPlan();
  badWrite["writes"] = { written: 1, reused: 2, deleted: 0, overwritten: 3 };
  const writeProblems = parseInvalidationPlan(badWrite).problems;
  assert.ok(writeProblems.some((problem) => problem.code === "invalidation-plan.writes" && problem.path === "/writes"), JSON.stringify(writeProblems));

  const badCount = validPlan();
  badCount["dependencies"] = { parsed: -1, persisted: 2, edges: 5 };
  const countProblems = parseInvalidationPlan(badCount).problems;
  assert.deepEqual(countProblems.map((problem) => [problem.code, problem.path]), [["invalidation-plan.dependencies", "/dependencies/parsed"]]);
});

test("the reader refuses a bad cause kind, a malformed reason or change, and a complete plan that says nothing", () => {
  // A cause whose kind is not one of the vocabulary is refused at its step.
  const badCause = validPlan();
  (badCause["outputs"] as { transitive: { kind: string }[] }[])[0]!.transitive[0]!.kind = "cosmic-rays";
  const causeProblems = parseInvalidationPlan(badCause).problems;
  assert.ok(causeProblems.some((problem) => problem.code === "invalidation-plan.cause" && problem.path === "/outputs/0/transitive/0/kind"), JSON.stringify(causeProblems));

  // A reason that is not { kind, detail } is a shape problem, not a guess.
  const badReason = validPlan();
  badReason["reasons"] = [{ kind: "theme", detail: "why", extra: true }];
  const reasonProblems = parseInvalidationPlan(badReason).problems;
  assert.ok(reasonProblems.some((problem) => problem.code === "invalidation-plan.reason" && problem.path === "/reasons/0"), JSON.stringify(reasonProblems));

  // A change that names a key version 1 does not is refused.
  const badChange = validPlan();
  badChange["changes"] = [{ kind: "changed", path: "alpha.md", surprise: 1 }];
  const changeProblems = parseInvalidationPlan(badChange).problems;
  assert.ok(changeProblems.some((problem) => problem.code === "invalidation-plan.change" && problem.path === "/changes/0"), JSON.stringify(changeProblems));

  // A complete plan with no reason is refused: a full build must say why.
  const silent = validPlan();
  silent["reasons"] = [];
  const silentProblems = parseInvalidationPlan(silent).problems;
  assert.deepEqual(silentProblems.map((problem) => problem.code), ["invalidation-plan.reason"]);
  assert.equal(silentProblems[0]!.path, "/reasons");

  // A value that is not an object at all is one problem on the document.
  assert.deepEqual(parseInvalidationPlan(null).problems.map((problem) => problem.code), ["invalidation-plan.type"]);
  assert.equal(parseInvalidationPlan([]).problems[0]!.path, "");
});

test("a graph with an unresolved directive forces a complete plan with a reason", () => {
  const graph = {
    nodes: [
      { id: "output:/", kind: "output" as const, path: "/" },
      { id: "file:index.md", kind: "page" as const, path: "index.md" },
    ],
    edges: [{ from: "output:/", to: "file:index.md" }],
    incomplete: ["a data directive that could not be resolved"],
  };
  const plan = planInvalidation({ graph });
  assert.equal(plan.complete, true, "an incomplete graph cannot narrow the rebuild");
  assert.equal(plan.reasons[0]!.kind, "unknown");
  assert.match(plan.reasons[0]!.detail, /could not be resolved/);
  assert.deepEqual(plan.outputs.map((output) => output.url), ["/"]);
});

test("a full reason makes every output rebuild, and an empty plan reports nothing", () => {
  const graph = {
    nodes: [
      { id: "output:/", kind: "output" as const, path: "/" },
      { id: "output:/alpha/", kind: "output" as const, path: "/alpha/" },
      { id: "file:index.md", kind: "page" as const, path: "index.md" },
    ],
    edges: [{ from: "output:/", to: "file:index.md" }],
  };
  const plan = planInvalidation({ graph, fullReason: { kind: "theme", detail: "A theme change touches every page." } });
  assert.equal(plan.complete, true);
  assert.deepEqual(plan.reasons, [{ kind: "theme", detail: "A theme change touches every page." }]);
  assert.deepEqual(plan.outputs.map((output) => output.url), ["/", "/alpha/"], "every output is listed");

  const empty = planInvalidation({ graph });
  assert.deepEqual(empty.outputs, []);
  assert.equal(formatInvalidationReport(empty), "", "a plan that rebuilds nothing reports nothing");
  assert.match(formatInvalidationReport(plan), /full build: A theme change touches every page\./);
});

test("the reader refuses a cause with no explanation or an empty chain", () => {
  const noExplanation = validPlan();
  const cause = (noExplanation["outputs"] as { transitive: Record<string, unknown>[] }[])[0]!.transitive[0]!;
  cause["explanation"] = "";
  const explanationProblems = parseInvalidationPlan(noExplanation).problems;
  assert.ok(explanationProblems.some((problem) => problem.code === "invalidation-plan.cause" && problem.path === "/outputs/0/transitive/0/explanation"));

  const noChain = validPlan();
  const another = (noChain["outputs"] as { transitive: { chain: unknown[] }[] }[])[0]!.transitive[0]!;
  another.chain = [];
  const chainProblems = parseInvalidationPlan(noChain).problems;
  assert.deepEqual(chainProblems.map((problem) => problem.path), ["/outputs/0/transitive/0/chain"]);

  const notACause = validPlan();
  (notACause["outputs"] as { direct: unknown[] }[])[0]!.direct = ["nope"];
  assert.ok(parseInvalidationPlan(notACause).problems.some((problem) => problem.code === "invalidation-plan.cause"));
});

test("equivalent plans whose changes differ only by from or node still sort deterministically", () => {
  const graph = {
    nodes: [{ id: "output:/", kind: "output" as const, path: "/" }],
    edges: [],
  };
  const plan = planInvalidation({
    graph,
    changes: [
      { kind: "changed", path: "a.md" },
      { kind: "deleted", path: "a.md" },
      { kind: "renamed", from: "z.md", to: "a.md" },
    ],
  });
  // Changes that share a path are ordered by their from, then kind, then node, so the order is stable.
  assert.deepEqual(plan.changes.map((change) => change.kind), ["changed", "deleted", "renamed"]);
});
