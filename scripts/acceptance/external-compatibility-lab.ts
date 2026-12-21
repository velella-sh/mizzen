/**
 * `acc-0213-external-compatibility-lab`: the conformance report and compatibility matrix, run from the installed CLI in
 * one temporary folder.
 *
 * The scenario copies the checked-in compatibility input into a clean project, runs `mizzen compat` twice in both
 * formats, and requires byte-identical output. A complete input passes with exit `0`; an incompatible consumer is a
 * real incompatibility, named by a stable code and source position, that exits `1`; and an unusable input exits `2`.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseContext } from "./cases.ts";

const FIXTURE = fileURLToPath(new URL("../../test/fixtures/verified-change/external-compatibility-lab/", import.meta.url));

/** The checked-in case files the scenario installs into the clean project. */
const FILES = ["valid.json", "incompatible.json", "invalid-top.json"];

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

export function acceptExternalCompatibilityLab({ dir, mizzen }: CaseContext): string {
  const cases = install(dir);
  const ctx: CaseContext = { dir, mizzen };
  const valid = join(cases, "valid.json");
  const incompatible = join(cases, "incompatible.json");

  // Run the whole scenario once and return the bytes it printed, so a second run can be compared.
  const once = (base: string): string => {
    mkdirSync(base, { recursive: true });
    const json = run(ctx, ["compat", valid, "--format", "json"], base);
    const report = JSON.parse(json) as {
      readonly version: number;
      readonly passed: boolean;
      readonly summary: { readonly compatible: number; readonly incompatible: number; readonly skipped: number };
      readonly versions: readonly {
        readonly mizzen: string;
        readonly cells: readonly { readonly consumer: string; readonly outcome: string }[];
      }[];
    };
    assert.equal(report.version, 1, "the report is not version 1");
    assert.equal(report.passed, true, "the complete input did not pass");
    assert.deepEqual(report.summary, { compatible: 6, incompatible: 0, skipped: 2 }, "the summary is wrong");
    assert.deepEqual(report.versions.map((row) => row.mizzen), ["0.2.11", "0.2.12"], "a version is missing");
    assert.ok(
      report.versions.every((row) => row.cells.some((cell) => cell.consumer === "lateen" && cell.outcome === "compatible")),
      "a theme cell is not compatible",
    );

    const markdown = run(ctx, ["compat", valid], base);
    assert.match(markdown, /6 compatible, 0 incompatible, 2 skipped\./u);
    assert.match(markdown, /## Incompatibilities/u);
    return `${json}${markdown}`;
  };

  const first = once(join(dir, "run-1"));
  const second = once(join(dir, "run-2"));
  assert.equal(second, first, "two runs of the external-compatibility scenario printed different bytes");

  // An incompatible consumer is a real incompatibility: exit 1 and a stable code with its declaration's position.
  const failing = ctx.mizzen(["compat", incompatible, "--format", "json"], dir);
  assert.equal(failing.status, 1, "an incompatible input did not exit 1");
  const report = JSON.parse(failing.stdout) as {
    readonly passed: boolean;
    readonly summary: { readonly incompatible: number };
    readonly versions: readonly { readonly cells: readonly { readonly consumer: string; readonly reasons: readonly { readonly code: string }[] }[] }[];
  };
  assert.equal(report.passed, false, "an incompatible report passed");
  assert.equal(report.summary.incompatible, 3, "the incompatible count is wrong");
  const producer = report.versions[0]?.cells.find((cell) => cell.consumer === "docs-producer");
  assert.ok(producer?.reasons.some((reason) => reason.code === "external-compatibility.envelope"), "the envelope clash is not named");

  // An unusable input is refused with exit 2 and the problem that names it.
  assert.match(refused(ctx, ["compat", join(cases, "invalid-top.json")], dir), /external-compatibility\.version/u);

  return `three consumers (one theme, one producer, one consumer) tested against two Mizzen versions twice with identical bytes; an incompatible release and an unusable input each failed when they should (${first.length} bytes identical)`;
}
