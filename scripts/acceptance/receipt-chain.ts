/**
 * `acc-0210-receipt-chain`: the two public entry points that expose the change-to-publish receipt chain, run from the
 * installed CLI in one temporary folder.
 *
 * The scenario copies the checked-in chain, its conformance manifest, and its trace into a clean project, then runs
 * `mizzen conformance` and `mizzen trace replay --chain` twice. Both runs must print the same bytes and exit `0`, a
 * tampered chain must fail conformance, and a chain paired with a trace that recorded another run must fail the
 * pairing — which is the epic's promise that an independent consumer verifies the chain offline.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseContext } from "./cases.ts";

const FIXTURE = fileURLToPath(new URL("../../test/fixtures/verified-change/receipt-chain/", import.meta.url));

/** Copies the checked-in cases into `dir/cases` and returns that folder. */
function install(dir: string): string {
  const cases = join(dir, "cases");
  mkdirSync(cases, { recursive: true });
  for (const name of ["chain.json", "tampered-chain.json", "version-mismatch.json", "invalid-chain.json", "chain-conformance.json", "trace.json", "other-trace.json"]) {
    writeFileSync(join(cases, name), readFileSync(join(FIXTURE, name)));
  }
  return cases;
}

/** Runs one command that must succeed and returns its stdout. */
function run(ctx: CaseContext, args: readonly string[], cwd: string): string {
  const result = ctx.mizzen(args, cwd);
  assert.equal(result.status, 0, `${args.join(" ")} exited ${result.status}\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

/** Runs one command that must fail and returns its stderr. */
function refused(ctx: CaseContext, args: readonly string[], cwd: string): string {
  const result = ctx.mizzen(args, cwd);
  assert.notEqual(result.status, 0, `${args.join(" ")} was expected to fail\n${result.stdout}${result.stderr}`);
  return `${result.stdout}${result.stderr}`;
}

export function acceptReceiptChain({ dir, mizzen }: CaseContext): string {
  const cases = install(dir);
  const ctx: CaseContext = { dir, mizzen };

  // Run the whole scenario once and return the bytes it printed.
  const once = (base: string): string => {
    mkdirSync(base, { recursive: true });
    const manifest = join(cases, "chain-conformance.json");
    const conformance = run(ctx, ["conformance", manifest, "--format", "json"], base);
    const conformanceText = JSON.parse(conformance) as { readonly passed: boolean; readonly cases: readonly { readonly id: string; readonly status: string }[] };
    assert.equal(conformanceText.passed, true, "the chain conformance run did not pass");
    assert.ok(conformanceText.cases.every((entry) => entry.status === "passed"), "a chain case did not pass");

    const replay = run(ctx, ["trace", "replay", join(cases, "trace.json"), "--chain", join(cases, "chain.json")], base);
    assert.match(replay, /replay ok/u);
    assert.match(replay, /receipt chain [0-9a-f]{64} verifies against trace [0-9a-f]{64}/u);
    assert.match(replay, /nothing was written/u);

    // A tampered chain fails when a manifest declares it valid, and a chain paired with another run fails the pairing.
    const forced = join(cases, "forced-valid.json");
    writeFileSync(forced, JSON.stringify({ version: 1, cases: [{ id: "forced", kind: "chain", expectation: "valid", fixture: "tampered-chain.json" }] }));
    assert.match(refused(ctx, ["conformance", forced], base), /failed/u);
    const wrongPairing = refused(ctx, ["trace", "replay", join(cases, "other-trace.json"), "--chain", join(cases, "chain.json")], base);
    assert.match(wrongPairing, /receipt-chain\.trace/u);
    return `${conformance}${replay}`;
  };

  const first = once(join(dir, "run-1"));
  const second = once(join(dir, "run-2"));
  assert.equal(second, first, "two runs of the receipt-chain scenario printed different bytes");

  return `conformance passed the four chain cases and trace replay verified the chain twice (${first.length} bytes identical)`;
}
