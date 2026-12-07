// acc-0210-receipt-chain-1 and -2: the receipt-chain contract and its reader. The checked-in chain builds from the
// checked-in input, parses back, and is byte-identical across two builds; every link is a derived id, so a tampered
// check, a swapped snapshot, a rejected approval, a foreign publish path, and an unknown key are refused with a stable
// code and a JSON Pointer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ChangeEnvelope } from "../src/contracts/edit-transaction.ts";
import type { ReceiptChainInput } from "../src/contracts/receipt-chain.ts";
import { parseChangeEnvelope } from "../src/verified-change/envelope.ts";
import { createReceiptChain, parseReceiptChain, receiptChainJson } from "../src/verified-change/receipt-chain.ts";
import { canonicalJson, sha256 } from "../src/data/lock.ts";
import type { ReceiptChainApproval, ReceiptChainPublishProposal } from "../src/contracts/receipt-chain.ts";

const DIR = new URL("./fixtures/verified-change/receipt-chain/", import.meta.url);
const CHAIN = fileURLToPath(new URL("chain.json", DIR));
const INPUT = fileURLToPath(new URL("input.json", DIR));

/** The approval id a producer derives, mirrored here so a mutated-but-consistent approval reaches the semantic rules. */
function reapprove(value: ReceiptChainApproval): string {
  const { id: _id, ...body } = value;
  return sha256(canonicalJson({ domain: "mizzen-receipt-chain-approval", ...body }));
}

/** The publish id a producer derives. */
function republish(value: ReceiptChainPublishProposal): string {
  const { id: _id, ...body } = value;
  return sha256(canonicalJson({ domain: "mizzen-receipt-chain-publish", ...body }));
}

/** Reads one checked-in fixture value. */
function fixture<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/** The chain a producer builds from the checked-in input. */
function build(): ReturnType<typeof createReceiptChain> {
  return createReceiptChain(fixture<ReceiptChainInput>(INPUT));
}

/** A deep copy of the checked-in chain value. */
function chainValue(): Record<string, any> {
  return fixture<Record<string, any>>(CHAIN);
}

test("#2089 the checked-in chain verifies, and its text is canonical JSON with one trailing LF", () => {
  const parsed = parseReceiptChain(chainValue());
  assert.deepEqual(parsed.problems, []);
  assert.ok(parsed.chain);
  assert.equal(parsed.chain!.version, 1);
  const text = readFileSync(CHAIN, "utf8");
  assert.ok(text.endsWith("\n"));
  assert.equal(receiptChainJson(parsed.chain!), text);
});

test("#2089 the same input builds byte-identical chains, with every id derived", () => {
  const first = build();
  const second = build();
  assert.deepEqual(first.problems, []);
  assert.ok(first.chain && second.chain);
  assert.equal(receiptChainJson(first.chain!), receiptChainJson(second.chain!));
  // Reordering the input check list must not change the bytes: the builder sorts.
  const reordered = fixture<ReceiptChainInput>(INPUT);
  const reversed: ReceiptChainInput = { ...reordered, checks: [...reordered.checks].reverse() };
  assert.equal(receiptChainJson(createReceiptChain(reversed).chain!), receiptChainJson(first.chain!));
});

test("#2089 a changed check output is refused at its id with receipt-chain.check-id", () => {
  const value = chainValue();
  value.checks[0].output = "0".repeat(64);
  const parsed = parseReceiptChain(value);
  assert.equal(parsed.chain, undefined);
  const problem = parsed.problems.find((entry) => entry.code === "receipt-chain.check-id");
  assert.ok(problem, parsed.problems.map((entry) => entry.code).join(", "));
  assert.match(problem!.path, /^\/checks\/\d+\/id$/u);
});

test("#2089 a swap of the snapshot binding is refused with receipt-chain.binding", () => {
  const value = chainValue();
  value.checks[0].snapshot = "9".repeat(64);
  const codes = parseReceiptChain(value).problems.map((entry) => entry.code);
  assert.ok(codes.includes("receipt-chain.binding"), codes.join(", "));
});

test("#2089 an edited approval decision is refused at the approval id", () => {
  const value = chainValue();
  value.approval.decision = "rejected";
  const codes = parseReceiptChain(value).problems.map((entry) => entry.code);
  assert.ok(codes.includes("receipt-chain.approval-id"), codes.join(", "));
  assert.ok(codes.includes("receipt-chain.approval-decision"), codes.join(", "));
});

test("#2089 a publish path the change never made is refused, and so is a foreign approval", () => {
  const value = chainValue();
  value.publish.paths = ["docs/other.md"];
  value.publish.id = "0".repeat(64);
  const codes = parseReceiptChain(value).problems.map((entry) => entry.code);
  assert.ok(codes.includes("receipt-chain.publish-path"), codes.join(", "));
  assert.ok(codes.includes("receipt-chain.publish-id"), codes.join(", "));
});

test("#2089 an unknown key and a wrong version are refused with a pointer and a stable code", () => {
  const extra = chainValue();
  extra.approval.reviewer = "someone";
  extra.approval.id = "0".repeat(64);
  const extraCodes = parseReceiptChain(extra).problems;
  assert.ok(extraCodes.some((entry) => entry.code === "receipt-chain.unknown-key" && entry.path === "/approval/reviewer"), JSON.stringify(extraCodes));

  const version = chainValue();
  version.version = 2;
  const versionCodes = parseReceiptChain(version).problems;
  assert.ok(versionCodes.some((entry) => entry.code === "receipt-chain.version" && entry.path === "/version"), JSON.stringify(versionCodes));

  const missing = chainValue();
  delete missing.approval.covers;
  missing.approval.id = "0".repeat(64);
  assert.ok(parseReceiptChain(missing).problems.some((entry) => entry.code === "receipt-chain.missing" && entry.path === "/approval/covers"));
});

test("#2089 an empty check list, a rejected build, and a failing check are refused at build time", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const empty = createReceiptChain({ ...base, checks: [] });
  assert.deepEqual(empty.problems.map((entry) => entry.code), ["receipt-chain.empty"]);

  const rejected = createReceiptChain({ ...base, approval: { decision: "rejected", principal: "a", policy: "p" } });
  assert.ok(rejected.chain === undefined);
  assert.ok(rejected.problems.some((entry) => entry.code === "receipt-chain.approval-decision"));

  const failing = createReceiptChain({ ...base, checks: [{ capability: "check.site", status: "failed", output: "boom" }] });
  assert.ok(failing.chain === undefined);
  assert.ok(failing.problems.some((entry) => entry.code === "receipt-chain.check-failed"));
});

test("#2089 a broken change returns its own positioned problems, not a chain", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const broken = createReceiptChain({ ...base, change: { version: 1 } });
  assert.ok(broken.chain === undefined);
  assert.ok(broken.problems.some((entry) => entry.code === "receipt-chain.change"), broken.problems.map((entry) => entry.code).join(", "));
});

test("#2089 the change in the chain is the parsed envelope, with a derived id", () => {
  const built = build().chain!;
  const envelope = parseChangeEnvelope(built.change);
  assert.deepEqual(envelope.problems, []);
  assert.ok(envelope.envelope);
  const expected: ChangeEnvelope = envelope.envelope!;
  assert.equal(built.change.id, expected.id);
});

test("#2089 a byte-array output hashes to the same value the text does", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const fromText = createReceiptChain({ ...base, checks: [{ capability: "check.site", status: "passed", output: "site ok\n" }] }).chain!;
  const fromBytes = createReceiptChain({ ...base, checks: [{ capability: "check.site", status: "passed", output: new TextEncoder().encode("site ok\n") }] }).chain!;
  assert.equal(fromBytes.checks[0]!.output, fromText.checks[0]!.output);
  assert.equal(receiptChainJson(fromBytes), receiptChainJson(fromText));
});

test("#2089 unknown keys and an unknown top-level version are refused at build time", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const extra = createReceiptChain({ ...base, extra: true } as unknown);
  assert.ok(extra.problems.some((entry) => entry.code === "receipt-chain.unknown-key" && entry.path === "/extra"), JSON.stringify(extra.problems));

  const badVersion = createReceiptChain({ ...base, version: 2 } as unknown);
  assert.ok(badVersion.problems.some((entry) => entry.code === "receipt-chain.version" && entry.path === "/version"));

  const checkExtra = createReceiptChain({ ...base, checks: [{ capability: "check.site", status: "passed", output: "ok", extra: 1 }] } as unknown);
  assert.ok(checkExtra.problems.some((entry) => entry.code === "receipt-chain.unknown-key" && entry.path === "/checks/0/extra"));
});

test("#2089 a publish path that escapes the repository is refused with receipt-chain.publish-path", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const escaping = createReceiptChain({ ...base, publish: { paths: ["../secret.md"] } });
  assert.ok(escaping.chain === undefined);
  assert.ok(escaping.problems.some((entry) => entry.code === "receipt-chain.publish-path" && entry.path === "/publish/paths/0"));
});

test("#2089 a malformed input object and an empty approval are refused, never guessed", () => {
  assert.deepEqual(createReceiptChain(5).problems.map((entry) => entry.code), ["receipt-chain.type"]);
  const base = fixture<ReceiptChainInput>(INPUT);
  const emptyApproval = createReceiptChain({ ...base, approval: { decision: "approved", principal: "", policy: "p" } });
  assert.ok(emptyApproval.chain === undefined);
  assert.ok(emptyApproval.problems.some((entry) => entry.code === "receipt-chain.approval" && entry.path === "/approval/principal"));
});

test("#2089 a check with an invalid status or a non-text output is refused at build time", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const badStatus = createReceiptChain({ ...base, checks: [{ capability: "check.site", status: "maybe" as never, output: "ok" }] });
  assert.ok(badStatus.problems.some((entry) => entry.code === "receipt-chain.check-status" && entry.path === "/checks/0/status"));

  const badOutput = createReceiptChain({ ...base, checks: [{ capability: "check.site", status: "passed", output: 7 as never }] });
  assert.ok(badOutput.problems.some((entry) => entry.code === "receipt-chain.type" && entry.path === "/checks/0/output"));
});

test("#2089 the reader reports an unreadable change with its own parser's code", () => {
  const value = chainValue();
  delete value.change.scope;
  const problems = parseReceiptChain(value).problems;
  assert.ok(problems.some((entry) => entry.code.startsWith("receipt-chain.change")), JSON.stringify(problems));
});

test("#2089 a malformed check, approval, or publish object is refused without a chain", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const checkNotObject = createReceiptChain({ ...base, checks: ["nope"] } as unknown);
  assert.ok(checkNotObject.problems.some((entry) => entry.code === "receipt-chain.type" && entry.path === "/checks/0"));

  const approvalNotObject = createReceiptChain({ ...base, approval: "nope" } as unknown);
  assert.ok(approvalNotObject.problems.some((entry) => entry.code === "receipt-chain.type" && entry.path === "/approval"));

  const badDecision = createReceiptChain({ ...base, approval: { decision: "maybe", principal: "a", policy: "p" } } as unknown);
  assert.ok(badDecision.problems.some((entry) => entry.code === "receipt-chain.approval" && entry.path === "/approval/decision"));

  const emptyPolicy = createReceiptChain({ ...base, approval: { decision: "approved", principal: "a", policy: " " } });
  assert.ok(emptyPolicy.problems.some((entry) => entry.code === "receipt-chain.approval" && entry.path === "/approval/policy"));

  const publishNotObject = createReceiptChain({ ...base, publish: "nope" } as unknown);
  assert.ok(publishNotObject.problems.some((entry) => entry.code === "receipt-chain.type" && entry.path === "/publish"));

  const emptyPaths = createReceiptChain({ ...base, publish: { paths: [] } });
  assert.ok(emptyPaths.problems.some((entry) => entry.code === "receipt-chain.publish" && entry.path === "/publish/paths"));

  const duplicatePaths = createReceiptChain({ ...base, publish: { paths: ["docs/guide/install.md", "docs/guide/install.md"] } });
  assert.ok(duplicatePaths.problems.some((entry) => entry.code === "receipt-chain.duplicate-id" && entry.path === "/publish/paths"));
});

test("#2089 the reader refuses a chain id that differs, a wrong check binding, and a foreign approval snapshot", () => {
  const digest = chainValue();
  digest.id = "0".repeat(64);
  assert.ok(parseReceiptChain(digest).problems.some((entry) => entry.code === "receipt-chain.digest" && entry.path === "/id"));

  const foreignCheck = chainValue();
  foreignCheck.checks[0].change = "9".repeat(64);
  assert.ok(parseReceiptChain(foreignCheck).problems.some((entry) => entry.code === "receipt-chain.binding" && entry.path === "/checks/0/change"));

  const foreignApproval = chainValue();
  foreignApproval.approval.snapshot = "9".repeat(64);
  assert.ok(parseReceiptChain(foreignApproval).problems.some((entry) => entry.code === "receipt-chain.binding" && entry.path === "/approval/snapshot"));

  const foreignPublish = chainValue();
  foreignPublish.publish.change = "9".repeat(64);
  assert.ok(parseReceiptChain(foreignPublish).problems.some((entry) => entry.code === "receipt-chain.binding" && entry.path === "/publish/change"));
});

test("#2089 the reader refuses duplicate checks, an unsorted cover list, and a generic type failure", () => {
  const duplicated = chainValue();
  duplicated.checks = [duplicated.checks[0], duplicated.checks[0]];
  assert.ok(parseReceiptChain(duplicated).problems.some((entry) => entry.code === "receipt-chain.duplicate-id"));

  const unsorted = chainValue();
  unsorted.approval.covers = [...unsorted.approval.covers].reverse();
  // Reversing changes the body, so the id is stale too; the sorted-list rule must still be named.
  assert.ok(parseReceiptChain(unsorted).problems.some((entry) => entry.code === "receipt-chain.unsorted"));

  // A value that is not a chain at all takes the schema's generic type path.
  assert.ok(parseReceiptChain({ version: 1 }).problems.length > 0);
});

test("#2089 createReceiptChain refuses an approval object with an unknown key", () => {
  const base = fixture<ReceiptChainInput>(INPUT);
  const extra = createReceiptChain({ ...base, approval: { decision: "approved", principal: "a", policy: "p", reviewer: "x" } } as unknown);
  assert.ok(extra.problems.some((entry) => entry.code === "receipt-chain.unknown-key" && entry.path === "/approval/reviewer"));
});

test("#2089 a chain whose approval names a foreign change, skips a check, or doubles one is refused", () => {
  // The approval id must be recomputed after each edit, so the approval-id check does not mask the semantic rule.
  const change = build().chain!;
  const checks = change.checks;
  const approvalBase = change.approval;

  const foreign = parseReceiptChain({ ...change, approval: { ...approvalBase, change: "9".repeat(64), id: reapprove({ ...approvalBase, change: "9".repeat(64) }) } });
  assert.ok(foreign.problems.some((entry) => entry.code === "receipt-chain.binding" && entry.path === "/approval/change"), JSON.stringify(foreign.problems));

  const skips = parseReceiptChain({ ...change, approval: { ...approvalBase, covers: [checks[0]!.id], id: reapprove({ ...approvalBase, covers: [checks[0]!.id] }) } });
  assert.ok(skips.problems.some((entry) => entry.code === "receipt-chain.approval-covers" && entry.path === "/approval/covers"), JSON.stringify(skips.problems));

  const doubles = parseReceiptChain({ ...change, approval: { ...approvalBase, covers: [checks[0]!.id, checks[0]!.id], id: reapprove({ ...approvalBase, covers: [checks[0]!.id, checks[0]!.id] }) } });
  // The closed schema owns duplicate detection (`uniqueItems`), so a repeated cover is a type problem there.
  assert.ok(doubles.problems.some((entry) => entry.path === "/approval/covers"), JSON.stringify(doubles.problems));

  const foreignSnapshot = parseReceiptChain({ ...change, approval: { ...approvalBase, snapshot: "9".repeat(64), id: reapprove({ ...approvalBase, snapshot: "9".repeat(64) }) } });
  assert.ok(foreignSnapshot.problems.some((entry) => entry.code === "receipt-chain.binding" && entry.path === "/approval/snapshot"));
});

test("#2089 a chain whose publish doubles a path or names another approval is refused", () => {
  const change = build().chain!;
  const publishBase = change.publish;
  const path = publishBase.paths[0]!;

  const doubled = parseReceiptChain({ ...change, publish: { ...publishBase, paths: [path, path], id: republish({ ...publishBase, paths: [path, path] }) } });
  // The closed schema owns duplicate detection (`uniqueItems`), so a repeated path is a type problem there.
  assert.ok(doubled.problems.some((entry) => entry.path === "/publish/paths"), JSON.stringify(doubled.problems));

  const foreignApproval = parseReceiptChain({ ...change, publish: { ...publishBase, approval: "9".repeat(64), id: republish({ ...publishBase, approval: "9".repeat(64) }) } });
  assert.ok(foreignApproval.problems.some((entry) => entry.code === "receipt-chain.publish-approval" && entry.path === "/publish/approval"), JSON.stringify(foreignApproval.problems));

  const foreignSnapshot = parseReceiptChain({ ...change, publish: { ...publishBase, snapshot: "9".repeat(64), id: republish({ ...publishBase, snapshot: "9".repeat(64) }) } });
  assert.ok(foreignSnapshot.problems.some((entry) => entry.code === "receipt-chain.binding" && entry.path === "/publish/snapshot"));
});
