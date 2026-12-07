// The chain/trace pairing helper: sameOutcome maps the check vocabulary onto the trace's; an unparsable trace is a
// receipt-chain.trace problem; a chain whose check failed, whose approval was refused, or whose publish names a file
// the trace never edited is named at its path. The JSON writer is canonical and ends in one LF.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { TraceDocument } from "../src/contracts/trace.ts";
import { parseReceiptChain } from "../src/verified-change/receipt-chain.ts";
import { verifyReceiptChainAgainstTrace } from "../src/verified-change/receipt-chain-trace.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/receipt-chain/", import.meta.url));

/** Reads one checked-in fixture value. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${DIR}${name}`, "utf8")) as T;
}

/** The parsed chain, or a failure the test did not expect. */
function chain(): unknown {
  const parsed = parseReceiptChain(fixture("chain.json"));
  assert.deepEqual(parsed.problems, []);
  return parsed.chain;
}

test("a matching chain and trace pass with no problems", () => {
  const result = verifyReceiptChainAgainstTrace(chain(), [], fixture<TraceDocument>("trace.json"));
  assert.equal(result.ok, true);
  assert.match(result.chain, /^[0-9a-f]{64}$/u);
  assert.match(result.trace, /^[0-9a-f]{64}$/u);
  assert.deepEqual(result.problems, []);
});

test("an unparsable trace is reported with receipt-chain.trace at a /trace pointer", () => {
  const result = verifyReceiptChainAgainstTrace(chain(), [], { version: 99 });
  assert.equal(result.ok, false);
  assert.equal(result.trace, "");
  assert.ok(result.problems.some((entry) => entry.code === "receipt-chain.trace" && entry.path.startsWith("/trace")), JSON.stringify(result.problems));
});

test("a chain whose own problems exist is reported without touching the trace semantics", () => {
  const result = verifyReceiptChainAgainstTrace(undefined, [{ path: "/checks/0", code: "receipt-chain.check-id", message: "bad" }], fixture<TraceDocument>("trace.json"));
  assert.equal(result.ok, false);
  assert.equal(result.chain, "");
  assert.deepEqual(result.problems.map((entry) => entry.code), ["receipt-chain.check-id"]);
});

test("a failed check, a refused approval, and a foreign publish path are each named", () => {
  // A trace whose approval is refused and whose only edit is another file.
  const foreign = verifyReceiptChainAgainstTrace(chain(), [], fixture<TraceDocument>("other-trace.json"));
  assert.equal(foreign.ok, false);
  const codes = foreign.problems.map((entry) => entry.code);
  assert.ok(codes.includes("receipt-chain.trace-approval"), codes.join(", "));
  assert.ok(codes.includes("receipt-chain.trace-publish"), codes.join(", "));
  assert.ok(codes.includes("receipt-chain.trace-phase"), codes.join(", "));
});
