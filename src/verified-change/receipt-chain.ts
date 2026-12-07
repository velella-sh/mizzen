/**
 * The Verifiable Change-to-Publish Receipt Chain (#2090): build, read, and verify one chain that links a verified
 * change to the checks that ran against it, the approval a person gave, and the publish proposal that follows.
 *
 * Every link is a derived SHA-256: a check hashes the change id, the target snapshot, its capability, status, and
 * output; the approval hashes the change, the snapshot, its decision, principal, policy, and the checks it covers; the
 * publish proposal hashes the change, the snapshot, the approval id, and the paths; and the chain hashes the whole
 * document. A consumer therefore proves the bindings instead of trusting them: editing a check's output, swapping a
 * snapshot, rejecting after approving, or publishing a path the change never touched breaks the id that covers it.
 *
 * The change is a `ChangeEnvelope`, validated by `parseChangeEnvelope`, so this module adds no second change format.
 * Reading, building, and verifying are local and deterministic: no clock, network, environment, file read, or producer
 * state decides a value, and lists are sorted so two producers write byte-identical canonical JSON.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { ErrorObject } from "ajv";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import type { ChangeEnvelope } from "../contracts/edit-transaction.ts";
import type {
  ReceiptChain,
  ReceiptChainApproval,
  ReceiptChainApprovalDecision,
  ReceiptChainCheck,
  ReceiptChainCheckStatus,
  ReceiptChainCreateResult,
  ReceiptChainInput,
  ReceiptChainParseResult,
  ReceiptChainProblem,
  ReceiptChainPublishProposal,
} from "../contracts/receipt-chain.ts";
import { RECEIPT_CHAIN_VERSION } from "../contracts/version.ts";
import { canonicalJson, sha256 } from "../data/lock.ts";
import { parseChangeEnvelope } from "../verified-change/envelope.ts";

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;
const schema = JSON.parse(
  readFileSync(new URL("../../schema/receipt-chain.schema.json", import.meta.url), "utf8"),
) as object;
const validateShape = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

/** The check statuses version 1 runs. */
const CHECK_STATUSES: readonly ReceiptChainCheckStatus[] = ["passed", "failed", "skipped", "unrun"];

/** The approval decisions version 1 records. */
const DECISIONS: readonly ReceiptChainApprovalDecision[] = ["approved", "rejected"];

/** The fields version 1 names on the chain itself, and nothing else. */
const CHAIN_KEYS = ["version", "id", "change", "checks", "approval", "publish"] as const;

/** True for a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a non-empty string after trimming. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** A relative path with forward slashes that stays inside the repository. */
function isRelativePath(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.startsWith("\\") && !/^[A-Za-z]:/u.test(path)
    && !path.includes("\\") && !path.split("/").includes("..");
}

/** Compares strings by code point so every platform sorts alike. */
function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A problem at one JSON Pointer. */
function at(path: string, code: string, message: string): ReceiptChainProblem {
  return { path, code, message };
}

/** Escapes one JSON Pointer segment. */
function pointer(value: string): string {
  return value.replace(/~/gu, "~0").replace(/\//gu, "~1");
}

/** Every problem in path, then code order, so a reversed input gives the same list. */
function ordered(problems: readonly ReceiptChainProblem[]): readonly ReceiptChainProblem[] {
  return [...problems].sort((a, b) => byCode(a.path, b.path) || byCode(a.code, b.code));
}

/**
 * Resolves a schema failure into problems. A broken change is reported by its own parser, with the positioned reason
 * a person can act on, instead of the schema's generic "the change object is wrong" message.
 */
function shapeProblems(value: unknown): readonly ReceiptChainProblem[] {
  const problems = (validateShape.errors ?? []).map(problemFromAjv);
  if (!isRecord(value) || !("change" in value)) return problems;
  const parsed = parseChangeEnvelope(value.change);
  if (parsed.envelope !== undefined) return problems;
  const filtered = problems.filter((problem) => !problem.path.startsWith("/change"));
  for (const problem of parsed.problems) {
    filtered.push(at(`/change${problem.path}`, "receipt-chain.change", `${problem.code}: ${problem.message}`));
  }
  return filtered;
}

/** Refuses every key outside `allowed`, so a field a later version adds is refused rather than guessed. */
function onlyKeys(record: Record<string, unknown>, allowed: readonly string[], path: string, problems: ReceiptChainProblem[]): void {
  for (const key of Object.keys(record)) {
    if (allowed.includes(key)) continue;
    problems.push(at(`${path}/${pointer(key)}`, "receipt-chain.unknown-key", `Unknown field \`${key}\`; remove it or use a field version 1 names.`));
  }
}

/** True when two string lists are equal after both are sorted, so order alone is never a difference. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return canonicalJson([...a].sort(byCode)) === canonicalJson([...b].sort(byCode));
}

/** The bytes of a string or a byte array, hashed as content and never parsed. */
function bytesOf(content: string | Uint8Array): Uint8Array {
  return typeof content === "string" ? new TextEncoder().encode(content) : content;
}

/** The changed paths between the change's base and target snapshots, sorted. */
function changedPaths(change: ChangeEnvelope): readonly string[] {
  const paths: string[] = [];
  for (const path of Object.keys(change.target.files)) {
    if (change.base.files[path] !== change.target.files[path]) paths.push(path);
  }
  return paths.sort(byCode);
}

/** The derived id of one check. */
function checkIdOf(check: Omit<ReceiptChainCheck, "id">): string {
  return sha256(canonicalJson({
    domain: "mizzen-receipt-chain-check",
    change: check.change,
    snapshot: check.snapshot,
    capability: check.capability,
    status: check.status,
    output: check.output,
  }));
}

/** The derived id of the approval. */
function approvalIdOf(approval: Omit<ReceiptChainApproval, "id">): string {
  return sha256(canonicalJson({
    domain: "mizzen-receipt-chain-approval",
    change: approval.change,
    snapshot: approval.snapshot,
    decision: approval.decision,
    principal: approval.principal,
    policy: approval.policy,
    covers: approval.covers,
  }));
}

/** The derived id of the publish proposal. */
function publishIdOf(publish: Omit<ReceiptChainPublishProposal, "id">): string {
  return sha256(canonicalJson({
    domain: "mizzen-receipt-chain-publish",
    change: publish.change,
    snapshot: publish.snapshot,
    approval: publish.approval,
    paths: publish.paths,
  }));
}

/** The derived id of the whole chain. */
function chainIdOf(chain: Omit<ReceiptChain, "id">): string {
  return sha256(canonicalJson({
    domain: "mizzen-receipt-chain",
    version: chain.version,
    change: chain.change,
    checks: chain.checks,
    approval: chain.approval,
    publish: chain.publish,
  }));
}

/** Translates one ajv finding into a stable code, a pointer, and a sentence to act on. */
function problemFromAjv(error: ErrorObject): ReceiptChainProblem {
  switch (error.keyword) {
    case "required": {
      const key = String(error.params.missingProperty ?? "");
      return at(`${error.instancePath}/${pointer(key)}`, "receipt-chain.missing", `Missing required field \`${key}\`.`);
    }
    case "additionalProperties": {
      const key = String(error.params.additionalProperty ?? "");
      return at(`${error.instancePath}/${pointer(key)}`, "receipt-chain.unknown-key", `Unknown field \`${key}\`; remove it or use a field version 1 names.`);
    }
    case "const":
      return at(error.instancePath, "receipt-chain.version", "Only receipt-chain version 1 is supported; set `version` to 1.");
    default:
      return at(error.instancePath, "receipt-chain.type", `\`${error.instancePath || "the chain"}\` is invalid: ${error.message ?? error.keyword}.`);
  }
}

/**
 * Reads an untrusted chain and proves every binding: the change re-parses, every derived id matches its body, the
 * checks are sorted and unique, the approval covers exactly the checks and every covered check passed, and the publish
 * proposal names the approval and only paths the change made.
 */
export function parseReceiptChain(value: unknown): ReceiptChainParseResult {
  if (!validateShape(value)) {
    return { problems: ordered(shapeProblems(value)) };
  }
  const record = value as Record<string, unknown>;
  const problems: ReceiptChainProblem[] = [];
  onlyKeys(record, CHAIN_KEYS, "", problems);

  const parsedChange = parseChangeEnvelope(record.change);
  if (parsedChange.envelope === undefined) {
    for (const problem of parsedChange.problems) {
      problems.push(at(`/change${problem.path}`, "receipt-chain.change", `${problem.code}: ${problem.message}`));
    }
    return { problems: ordered(problems) };
  }
  const change = parsedChange.envelope;
  const snapshot = change.target.id;

  const checks = readChecks(record.checks as readonly ReceiptChainCheck[], change.id, snapshot, problems);
  if (checks === undefined) return { problems: ordered(problems) };
  const approval = readApproval(record.approval as ReceiptChainApproval, change.id, snapshot, checks, problems);
  if (approval === undefined) return { problems: ordered(problems) };
  const publish = readPublish(record.publish as ReceiptChainPublishProposal, change.id, snapshot, approval, change, problems);
  if (publish === undefined) return { problems: ordered(problems) };
  const body = { version: RECEIPT_CHAIN_VERSION as 1, change, checks, approval, publish };
  const id = chainIdOf(body);
  if (record.id !== id) {
    problems.push(at("/id", "receipt-chain.digest", `The chain id is ${String(record.id)}, but its body hashes to ${id}; write the chain again instead of editing it.`));
  }
  if (problems.length > 0) return { problems: ordered(problems) };
  return { chain: { ...body, id }, problems: [] };
}

/**
 * Reads every check. The closed schema guarantees the shape, so this checks only what one field cannot say: the
 * change and snapshot bindings, each derived id, duplicate ids, and sort order.
 */
function readChecks(
  entries: readonly ReceiptChainCheck[],
  change: string,
  snapshot: string,
  problems: ReceiptChainProblem[],
): readonly ReceiptChainCheck[] | undefined {
  const checks: ReceiptChainCheck[] = [];
  const seen = new Set<string>();
  let valid = true;
  entries.forEach((entry, index) => {
    const path = `/checks/${index}`;
    if (entry.change !== change) {
      problems.push(at(`${path}/change`, "receipt-chain.binding", "Set `change` to the change envelope id; a check cannot attest another change."));
      valid = false;
    }
    if (entry.snapshot !== snapshot) {
      problems.push(at(`${path}/snapshot`, "receipt-chain.binding", "Set `snapshot` to the change's target snapshot id."));
      valid = false;
    }
    const body = { change, snapshot, capability: entry.capability, status: entry.status, output: entry.output };
    const id = checkIdOf(body);
    if (entry.id !== id) {
      problems.push(at(`${path}/id`, "receipt-chain.check-id", `The check id is ${entry.id}, but its body hashes to ${id}; write the check again instead of editing it.`));
      valid = false;
    }
    if (seen.has(id)) {
      problems.push(at(`${path}/id`, "receipt-chain.duplicate-id", "Two checks would share this id; keep one check."));
      valid = false;
    }
    seen.add(id);
    const previous = checks.at(-1)?.id;
    if (previous !== undefined && previous > id) {
      problems.push(at(`${path}/id`, "receipt-chain.unsorted", "Sort `checks` by id; an unsorted list has two byte forms."));
      valid = false;
    }
    checks.push({ id, ...body });
  });
  return valid ? checks : undefined;
}

/**
 * Reads the approval. The closed schema guarantees the shape; this checks the semantic rules: it must cover exactly
 * the chain's checks, be approved, every covered check must have passed, and its derived id must match.
 */
function readApproval(
  value: ReceiptChainApproval,
  change: string,
  snapshot: string,
  checks: readonly ReceiptChainCheck[] | undefined,
  problems: ReceiptChainProblem[],
): ReceiptChainApproval | undefined {
  const path = "/approval";
  const covers = value.covers;
  const sorted = [...covers].sort(byCode);
  let valid = true;
  if (value.change !== change) {
    problems.push(at(`${path}/change`, "receipt-chain.binding", "Set `change` to the change envelope id; an approval cannot cover another change."));
    valid = false;
  }
  if (value.snapshot !== snapshot) {
    problems.push(at(`${path}/snapshot`, "receipt-chain.binding", "Set `snapshot` to the change's target snapshot id."));
    valid = false;
  }
  if (canonicalJson(covers) !== canonicalJson(sorted)) {
    problems.push(at(`${path}/covers`, "receipt-chain.unsorted", "Sort `covers` by id; an unsorted list has two byte forms."));
    valid = false;
  }
  if (checks === undefined || !sameSet(covers, checks.map((check) => check.id))) {
    problems.push(at(`${path}/covers`, "receipt-chain.approval-covers", "`covers` must name exactly the chain's checks; an approval that skips one does not vouch for it."));
    valid = false;
  }
  const body = { change, snapshot, decision: value.decision, principal: value.principal, policy: value.policy, covers: sorted };
  const id = approvalIdOf(body);
  if (value.id !== id) {
    problems.push(at(`${path}/id`, "receipt-chain.approval-id", `The approval id is ${value.id}, but its body hashes to ${id}; write the approval again instead of editing it.`));
    valid = false;
  }
  if (body.decision === "rejected") {
    problems.push(at(`${path}/decision`, "receipt-chain.approval-decision", "The approval rejected the change; a chain that publishes needs an approved decision."));
    valid = false;
  }
  for (const [index, check] of (checks ?? []).entries()) {
    if (check.status === "passed") continue;
    problems.push(at(`/checks/${index}/status`, "receipt-chain.check-failed", `The covered check \`${check.capability}\` is ${check.status}; a publishable chain needs every covered check passed.`));
    valid = false;
  }
  return valid ? { id, ...body } : undefined;
}

/**
 * Reads the publish proposal. The closed schema guarantees the shape; this checks that it names the approval and only
 * paths the change made, and that its derived id and list order are right.
 */
function readPublish(
  value: ReceiptChainPublishProposal,
  change: string,
  snapshot: string,
  approval: ReceiptChainApproval | undefined,
  envelope: ChangeEnvelope,
  problems: ReceiptChainProblem[],
): ReceiptChainPublishProposal | undefined {
  const path = "/publish";
  const paths = value.paths;
  const sorted = [...paths].sort(byCode);
  let valid = true;
  if (value.change !== change) {
    problems.push(at(`${path}/change`, "receipt-chain.binding", "Set `change` to the change envelope id; a proposal cannot publish another change."));
    valid = false;
  }
  if (value.snapshot !== snapshot) {
    problems.push(at(`${path}/snapshot`, "receipt-chain.binding", "Set `snapshot` to the change's target snapshot id."));
    valid = false;
  }
  if (canonicalJson(paths) !== canonicalJson(sorted)) {
    problems.push(at(`${path}/paths`, "receipt-chain.unsorted", "Sort `paths` by code point; an unsorted list has two byte forms."));
    valid = false;
  }
  if (approval === undefined || value.approval !== approval.id) {
    problems.push(at(`${path}/approval`, "receipt-chain.publish-approval", "Set `approval` to the approval id; a proposal cannot publish what no approval allowed."));
    valid = false;
  }
  const changed = changedPaths(envelope);
  paths.forEach((entry, index) => {
    if (!changed.includes(entry)) {
      problems.push(at(`${path}/paths/${index}`, "receipt-chain.publish-path", `The change did not alter \`${entry}\`; publish only the paths the change made.`));
      valid = false;
    }
  });
  const body = { change, snapshot, approval: approval?.id ?? value.approval, paths: sorted };
  const id = publishIdOf(body);
  if (value.id !== id) {
    problems.push(at(`${path}/id`, "receipt-chain.publish-id", `The publish id is ${value.id}, but its body hashes to ${id}; write the proposal again instead of editing it.`));
    valid = false;
  }
  return valid ? { id, ...body } : undefined;
}

/** The chain as canonical JSON with one trailing LF; two producers give the same bytes. */
export function receiptChainJson(chain: ReceiptChain): string {
  return `${canonicalJson(chain)}\n`;
}

/**
 * Builds a chain from untrusted input. The change is parsed first, so a broken change returns its own positioned
 * problems. Every id and the snapshot binding are derived from the change, and every list is sorted, so the same
 * input gives byte-identical canonical bytes whatever order its arrays arrived in.
 */
export function createReceiptChain(value: unknown): ReceiptChainCreateResult {
  if (!isRecord(value)) {
    return { problems: [at("", "receipt-chain.type", "A chain input must be a JSON object.")] };
  }
  const input = value as unknown as ReceiptChainInput;
  const problems: ReceiptChainProblem[] = [];
  onlyKeys(value, ["version", "change", "checks", "approval", "publish"], "", problems);
  if (input.version !== RECEIPT_CHAIN_VERSION) {
    problems.push(at("/version", "receipt-chain.version", "Set version to 1; this release reads no other version."));
  }

  const parsedChange = parseChangeEnvelope(input.change);
  if (parsedChange.envelope === undefined) {
    for (const problem of parsedChange.problems) {
      problems.push(at(`/change${problem.path}`, "receipt-chain.change", `${problem.code}: ${problem.message}`));
    }
    return { problems: ordered(problems) };
  }
  const change = parsedChange.envelope;
  const snapshot = change.target.id;

  const checks = buildChecks(input.checks, change.id, snapshot, problems);
  const approval = checks === undefined ? undefined : buildApproval(input.approval, change.id, snapshot, checks, problems);
  const publish = approval === undefined || checks === undefined
    ? undefined
    : buildPublish(input.publish, change.id, snapshot, approval, change, problems);

  if (checks === undefined || approval === undefined || publish === undefined || problems.length > 0) {
    return { problems: ordered(problems) };
  }
  const body = { version: RECEIPT_CHAIN_VERSION as 1, change, checks, approval, publish };
  return { chain: { ...body, id: chainIdOf(body) }, problems: ordered(problems) };
}

/** Builds the checks, hashing each output; refuses an empty list or one without a capability. */
function buildChecks(
  value: unknown,
  change: string,
  snapshot: string,
  problems: ReceiptChainProblem[],
): readonly ReceiptChainCheck[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push(at("/checks", "receipt-chain.empty", "`checks` needs at least one check; a chain that ran nothing proves nothing."));
    return undefined;
  }
  const checks: ReceiptChainCheck[] = [];
  let valid = true;
  value.forEach((entry, index) => {
    const path = `/checks/${index}`;
    if (!isRecord(entry)) {
      problems.push(at(path, "receipt-chain.type", "A check must be an object with `capability`, `status`, and `output`."));
      valid = false;
      return;
    }
    onlyKeys(entry, ["capability", "status", "output"], path, problems);
    if (!isText(entry.capability)) {
      problems.push(at(`${path}/capability`, "receipt-chain.check", "A check needs a non-empty capability, such as `check.site`."));
      valid = false;
      return;
    }
    if (!CHECK_STATUSES.includes(entry.status as ReceiptChainCheckStatus)) {
      problems.push(at(`${path}/status`, "receipt-chain.check-status", `A check status must be one of ${CHECK_STATUSES.join(", ")}.`));
      valid = false;
      return;
    }
    if (typeof entry.output !== "string" && !(entry.output instanceof Uint8Array)) {
      problems.push(at(`${path}/output`, "receipt-chain.type", "A check output must be a string or a byte array."));
      valid = false;
      return;
    }
    const body = {
      change,
      snapshot,
      capability: entry.capability,
      status: entry.status as ReceiptChainCheckStatus,
      output: sha256(bytesOf(entry.output)),
    };
    checks.push({ id: checkIdOf(body), ...body });
  });
  if (!valid) return undefined;
  return [...checks].sort((a, b) => byCode(a.id, b.id));
}

/** Builds the approval, covering every check; refuses a rejected decision or a check that did not pass. */
function buildApproval(
  value: unknown,
  change: string,
  snapshot: string,
  checks: readonly ReceiptChainCheck[],
  problems: ReceiptChainProblem[],
): ReceiptChainApproval | undefined {
  if (!isRecord(value)) {
    problems.push(at("/approval", "receipt-chain.type", "`approval` must be an object with `decision`, `principal`, and `policy`."));
    return undefined;
  }
  onlyKeys(value, ["decision", "principal", "policy"], "/approval", problems);
  let valid = true;
  if (!DECISIONS.includes(value.decision as ReceiptChainApprovalDecision)) {
    problems.push(at("/approval/decision", "receipt-chain.approval", `An approval decision must be one of ${DECISIONS.join(", ")}.`));
    valid = false;
  }
  if (!isText(value.principal)) {
    problems.push(at("/approval/principal", "receipt-chain.approval", "An approval needs a non-empty `principal`."));
    valid = false;
  }
  if (!isText(value.policy)) {
    problems.push(at("/approval/policy", "receipt-chain.approval", "An approval needs a non-empty `policy`."));
    valid = false;
  }
  if (!valid) return undefined;
  const principal = value.principal as string;
  const policy = value.policy as string;
  const body = {
    change,
    snapshot,
    decision: value.decision as ReceiptChainApprovalDecision,
    principal,
    policy,
    covers: checks.map((check) => check.id).sort(byCode),
  };
  if (body.decision === "rejected") {
    problems.push(at("/approval/decision", "receipt-chain.approval-decision", "The approval rejected the change; a chain that publishes needs an approved decision."));
    return undefined;
  }
  let everyPassed = true;
  checks.forEach((check, index) => {
    if (check.status === "passed") return;
    everyPassed = false;
    problems.push(at(`/checks/${index}/status`, "receipt-chain.check-failed", `The covered check \`${check.capability}\` is ${check.status}; a publishable chain needs every covered check passed.`));
  });
  if (!everyPassed) return undefined;
  return { id: approvalIdOf(body), ...body };
}

/** Builds the publish proposal, refusing a path the change never made. */
function buildPublish(
  value: unknown,
  change: string,
  snapshot: string,
  approval: ReceiptChainApproval,
  envelope: ChangeEnvelope,
  problems: ReceiptChainProblem[],
): ReceiptChainPublishProposal | undefined {
  if (!isRecord(value)) {
    problems.push(at("/publish", "receipt-chain.type", "`publish` must be an object with `paths`."));
    return undefined;
  }
  onlyKeys(value, ["paths"], "/publish", problems);
  if (!Array.isArray(value.paths) || value.paths.length === 0 || !value.paths.every((entry) => typeof entry === "string")) {
    problems.push(at("/publish/paths", "receipt-chain.publish", "`paths` must list at least one repository-relative path."));
    return undefined;
  }
  const changed = changedPaths(envelope);
  let valid = true;
  value.paths.forEach((entry: string, index) => {
    if (!isRelativePath(entry)) {
      problems.push(at(`/publish/paths/${index}`, "receipt-chain.publish-path", "A publish path must be relative, use forward slashes, and have no `..` segment."));
      valid = false;
    } else if (!changed.includes(entry)) {
      problems.push(at(`/publish/paths/${index}`, "receipt-chain.publish-path", `The change did not alter \`${entry}\`; publish only the paths the change made.`));
      valid = false;
    }
  });
  const paths = [...new Set(value.paths as readonly string[])].sort(byCode);
  if (paths.length !== value.paths.length) {
    problems.push(at("/publish/paths", "receipt-chain.duplicate-id", "A `paths` list names one path twice; keep one copy."));
    valid = false;
  }
  if (!valid) return undefined;
  const body = { change, snapshot, approval: approval.id, paths };
  return { id: publishIdOf(body), ...body };
}
