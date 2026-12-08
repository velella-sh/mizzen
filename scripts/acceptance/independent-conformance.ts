/**
 * `acc-0212-independent-conformance`: the two public entry points that expose the independent producer and consumer,
 * run from the installed CLI in one temporary folder.
 *
 * The scenario copies the checked-in independent conformance cases into a clean project, runs `mizzen conformance`
 * twice in both formats, and requires byte-identical output that exits `0`. The cases prove a producer input and a
 * consumer bundle against an implementation written from the note rather than the engine's own parser: a valid change
 * and bundle, a tampered entry, a restricted bundle, a version mismatch, and an invalid producer input. A manifest that
 * declares a failing fixture valid must fail, so a check that agrees with itself cannot pass.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseContext } from "./cases.ts";

const FIXTURE = fileURLToPath(new URL("../../test/fixtures/verified-change/independent-conformance/", import.meta.url));

/** The checked-in case files the scenario installs into the clean project. */
const FILES = [
  "independent-conformance.json",
  "producer-valid.json",
  "producer-invalid.json",
  "consumer-valid.json",
  "consumer-tampered.json",
  "consumer-restricted.json",
  "consumer-version-mismatch.json",
];

/** Copies the checked-in cases into `dir/cases` and returns that folder. */
function install(dir: string): string {
  const cases = join(dir, "cases");
  mkdirSync(cases, { recursive: true });
  for (const name of FILES) writeFileSync(join(cases, name), readFileSync(join(FIXTURE, name)));
  return cases;
}

/** Runs one command that must succeed and returns its stdout. */
function run(ctx: CaseContext, args: readonly string[], cwd: string): string {
  const result = ctx.mizzen(args, cwd);
  assert.equal(result.status, 0, `${args.join(" ")} exited ${result.status}\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

/** Runs one command that must fail and returns everything it printed. */
function refused(ctx: CaseContext, args: readonly string[], cwd: string): string {
  const result = ctx.mizzen(args, cwd);
  assert.notEqual(result.status, 0, `${args.join(" ")} was expected to fail\n${result.stdout}${result.stderr}`);
  return `${result.stdout}${result.stderr}`;
}

export function acceptIndependentConformance({ dir, mizzen }: CaseContext): string {
  const cases = install(dir);
  const ctx: CaseContext = { dir, mizzen };
  const manifest = join(cases, "independent-conformance.json");

  // Run the whole scenario once and return the bytes it printed, so a second run can be compared.
  const once = (base: string): string => {
    mkdirSync(base, { recursive: true });
    const json = run(ctx, ["conformance", manifest, "--format", "json"], base);
    const report = JSON.parse(json) as {
      readonly version: number;
      readonly passed: boolean;
      readonly cases: readonly { readonly id: string; readonly kind: string; readonly status: string; readonly codes: readonly string[] }[];
    };
    assert.equal(report.version, 1, "the report is not version 1");
    assert.equal(report.passed, true, "the independent conformance run did not pass");
    assert.ok(report.cases.every((entry) => entry.status === "passed"), "an independent case did not pass");
    assert.deepEqual(
      report.cases.map((entry) => entry.kind).filter((kind, index, all) => all.indexOf(kind) === index).sort(),
      ["consumer", "producer"],
      "the report names both independent kinds",
    );
    assert.equal(
      report.cases.find((entry) => entry.id === "consumer-tampered")?.codes.includes("knowledge-bundle.content-mismatch"),
      true,
      "the tampered consumer case reports a content mismatch",
    );

    const markdown = run(ctx, ["conformance", manifest], base);
    assert.match(markdown, /Result: pass/u);
    assert.equal(markdown.includes("<!doctype html>"), false, "restricted entry bytes stay out of the report");
    return `${json}${markdown}`;
  };

  const first = once(join(dir, "run-1"));
  const second = once(join(dir, "run-2"));
  assert.equal(second, first, "two runs of the independent-conformance scenario printed different bytes");

  // A manifest that declares a failing fixture valid must fail the run.
  const forced = join(cases, "forced-valid.json");
  writeFileSync(forced, JSON.stringify({ version: 1, cases: [{ id: "forced", kind: "consumer", expectation: "valid", fixture: "consumer-tampered.json" }] }));
  assert.match(refused(ctx, ["conformance", forced], dir), /failed/u);

  // A producer input that the contract refuses, declared valid, must also fail.
  const forcedProducer = join(cases, "forced-producer.json");
  writeFileSync(forcedProducer, JSON.stringify({ version: 1, cases: [{ id: "forced", kind: "producer", expectation: "valid", fixture: "producer-invalid.json" }] }));
  assert.match(refused(ctx, ["conformance", forcedProducer], dir), /failed/u);

  return `six independent cases (two producer, four consumer) passed twice with identical bytes; a tampered bundle and an invalid producer input each failed when declared valid (${first.length} bytes identical)`;
}
