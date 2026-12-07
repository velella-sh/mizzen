/**
 * acc-0210-sandbox-enforcement-1: the Versioned Sandbox Enforcement contract, checked against the fixtures the reader
 * and the verifier read. This test calls no implementation: it pins the fixture shapes and the exact code each refusal
 * must produce, so the note and the fixture cannot drift apart.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { SandboxEnforcement, SandboxProfile, SandboxReceipt } from "../src/contracts/permissions.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/sandbox-enforcement/", import.meta.url));

interface Expected {
  readonly version: number;
  readonly valid: {
    readonly receipt: string;
    readonly profile: string;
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

const METHODS = ["sandbox-exec", "bwrap"];

test("the expected result names the accepted receipt and every refusal the reader must produce", () => {
  const expected = fixture<Expected>("expected.json");
  assert.equal(expected.version, 1);
  assert.equal(expected.valid.receipt, "receipt.valid.json");
  assert.equal(expected.valid.profile, "profile.json");
  assert.deepEqual(expected.valid.problems, [], "the valid receipt has no problem");
  assert.deepEqual(expected.valid.verification, { ok: true, problems: [] });
  assert.deepEqual(expected.cases.map((entry) => entry.id).sort(), ["missing-enforcement", "unconfined", "unknown-key"]);
  for (const entry of [...expected.cases, { problems: expected.valid.problems }]) {
    for (const problem of entry.problems) assert.ok(problem.path === "" || problem.path.startsWith("/"), `${problem.code} is positioned`);
  }
});

test("the valid receipt and its profile are the version 1 shapes the record describes", () => {
  const expected = fixture<Expected>("expected.json");
  const profile = fixture<SandboxProfile>(expected.valid.profile);
  assert.equal(profile.version, 1);
  assert.deepEqual(profile.filesystem.write, ["out/**"]);
  assert.deepEqual(profile.network.allow, []);

  const receipt = fixture<SandboxReceipt>(expected.valid.receipt);
  assert.equal(receipt.version, 1);
  assert.equal(receipt.status, "ok");
  assert.equal(receipt.exitCode, 0);
  assert.deepEqual(receipt.command.slice(0, 2), ["/bin/sh", "-c"]);
  const enforcement = receipt.enforcement;
  assert.equal(enforcement.version, 1);
  assert.ok(METHODS.includes(enforcement.method), enforcement.method);
  assert.equal(enforcement.filesystem, "confined");
  assert.equal(enforcement.network, "closed");
  assert.equal(receipt.enforcement.network, "closed");
  for (const digest of [receipt.stdout, receipt.stderr]) {
    assert.match(digest.sha256, /^[0-9a-f]{64}$/u);
    assert.ok(Number.isInteger(digest.bytes) && digest.bytes >= 0);
  }
  for (const artifact of receipt.artifacts) {
    assert.ok(artifact.path !== "" && !artifact.path.startsWith("/") && !artifact.path.split("/").includes(".."));
    assert.match(artifact.sha256, /^[0-9a-f]{64}$/u);
  }
});

test("every invalid fixture changes exactly the field its case names, so a refusal has one reason", () => {
  const expected = fixture<Expected>("expected.json");
  const valid = fixture<SandboxReceipt>(expected.valid.receipt);
  const missing = fixture<Record<string, unknown>>("receipt.missing-enforcement.json");
  assert.equal("enforcement" in missing, false, "missing-enforcement drops only `enforcement`");
  const { enforcement: _omit, ...withoutEnforcement } = valid;
  assert.deepEqual(missing, { ...withoutEnforcement });

  const unknown = fixture<Record<string, unknown>>("receipt.unknown-key.json");
  const { confined: _extra, ...withoutExtra } = unknown;
  assert.deepEqual(withoutExtra, valid, "unknown-key adds only `confined`");
  assert.equal(unknown.confined, true);

  const unconfined = fixture<SandboxReceipt>("receipt.unconfined.json");
  assert.deepEqual({ ...unconfined, enforcement: valid.enforcement }, valid, "unconfined changes only the enforcement record");
  assert.notEqual(unconfined.enforcement, valid.enforcement as SandboxEnforcement | undefined);
  assert.equal(unconfined.enforcement.filesystem, "unconfined");
});
