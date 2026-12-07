/**
 * acc-0210-sandbox-enforcement-1: the reader and the verifier over the checked-in enforcement fixture. The reader must
 * accept the valid receipt, refuse each invalid one with exactly the recorded code, and the verifier must pass the
 * valid receipt and name `sandbox.unconfined` for one that does not record a boundary.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { SandboxReceipt } from "../../src/contracts/permissions.ts";
import { readSandboxReceipt, verifySandboxReceipt } from "../../src/runtime/sandbox.ts";

const DIR = fileURLToPath(new URL("../fixtures/verified-change/sandbox-enforcement/", import.meta.url));

interface Expected {
  readonly valid: {
    readonly receipt: string;
    readonly problems: readonly { readonly path: string; readonly code: string }[];
    readonly verification: { readonly ok: boolean; readonly problems: readonly { readonly path: string; readonly code: string }[] };
  };
  readonly cases: readonly {
    readonly id: string;
    readonly receipt: string;
    readonly problems: readonly { readonly path: string; readonly code: string }[];
    readonly verification?: { readonly ok: boolean; readonly problems: readonly { readonly path: string; readonly code: string }[] };
  }[];
}

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

/** The reader's problems as sorted `path code` pairs, so a set of codes never depends on report order. */
function codesOf(problems: readonly { readonly path: string; readonly code: string }[]): string[] {
  return problems.map((problem) => `${problem.path} ${problem.code}`).sort();
}

test("the reader accepts the checked-in receipt and returns it unchanged", () => {
  const expected = fixture<Expected>("expected.json");
  const value = fixture<unknown>(expected.valid.receipt);
  const read = readSandboxReceipt(value);
  assert.deepEqual(read.problems, expected.valid.problems);
  assert.deepEqual(read.receipt, value as SandboxReceipt);
});

test("the reader refuses each invalid receipt with exactly the recorded code and position", () => {
  const expected = fixture<Expected>("expected.json");
  for (const entry of expected.cases) {
    const read = readSandboxReceipt(fixture<unknown>(entry.receipt));
    assert.equal(read.receipt, undefined, `${entry.id} is refused whole`);
    assert.deepEqual(codesOf(read.problems), codesOf(entry.problems), entry.id);
  }
});

test("the verifier passes the valid receipt and refuses one that names no boundary", () => {
  const expected = fixture<Expected>("expected.json");
  const receipt = readSandboxReceipt(fixture<unknown>(expected.valid.receipt)).receipt!;
  assert.deepEqual(verifySandboxReceipt(receipt), expected.valid.verification);

  // The invalid receipt is refused by the reader, so a verifier is handed the value directly to prove it also refuses.
  const entry = expected.cases.find((candidate) => candidate.id === "unconfined")!;
  const unconfined = fixture<SandboxReceipt>(entry.receipt);
  const verification = verifySandboxReceipt(unconfined);
  assert.equal(verification.ok, entry.verification?.ok);
  assert.deepEqual(codesOf(verification.problems), codesOf(entry.verification?.problems ?? []));
});
