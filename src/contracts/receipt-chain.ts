/**
 * The Verifiable Change-to-Publish Receipt Chain (#2069, #2089, #2090): one portable document that links a verified
 * change to the checks that ran against it, the approval a person gave, and the publish proposal that follows, so an
 * independent consumer can verify the whole chain offline.
 *
 * A chain adds no second change format. Its `change` is a `ChangeEnvelope`, validated by `parseChangeEnvelope`; its
 * checks, approval, and publish proposal are new records that bind to the change and to one another by derived hashes.
 * Every id is the SHA-256 of the record's canonical body, so editing any link breaks the id that covers it, and a
 * consumer that gets a chain back has proved the bindings, not trusted them.
 *
 * Reading, building, and verifying read no clock, network, environment, or producer state. `parseReceiptChain`,
 * `createReceiptChain`, and `receiptChainJson` live in `../verified-change/receipt-chain.ts`; the types here are
 * type-only and add no runtime export.
 */
import type { ChangeEnvelope } from "./edit-transaction.ts";

/** The receipt-chain format this release writes and reads. Only 1 exists. */
export type ReceiptChainVersion = 1;

/** How one check that ran against the change ended. `skipped` and `unrun` are never read as a pass. */
export type ReceiptChainCheckStatus = "passed" | "failed" | "skipped" | "unrun";

/** A person's answer to the approval request for a change. */
export type ReceiptChainApprovalDecision = "approved" | "rejected";

/** One check that ran against the change's target snapshot. */
export interface ReceiptChainCheck {
  /** SHA-256 over the change id, snapshot, capability, status, and output; computed, never authored. */
  readonly id: string;
  /** The change envelope id this check ran against. */
  readonly change: string;
  /** The change's target snapshot id, the bytes the check observed. */
  readonly snapshot: string;
  /** The stable check command or capability, such as `check.site` or `test.install`. */
  readonly capability: string;
  /** How the check ended. */
  readonly status: ReceiptChainCheckStatus;
  /** Lowercase SHA-256 of the check's output. */
  readonly output: string;
}

/** The approval that allowed the publish proposal, bound to the change and the checks it covers. */
export interface ReceiptChainApproval {
  /** SHA-256 over the change id, snapshot, decision, principal, policy, and covers; computed, never authored. */
  readonly id: string;
  /** The change envelope id the approval was made for. */
  readonly change: string;
  /** The change's target snapshot id the approval was made against. */
  readonly snapshot: string;
  /** Whether the change may publish. */
  readonly decision: ReceiptChainApprovalDecision;
  /** The person or service that answered. */
  readonly principal: string;
  /** The policy the answer was made under. */
  readonly policy: string;
  /** The check ids the approval covers, sorted by code point. A chain publishes only what every covered check passed. */
  readonly covers: readonly string[];
}

/** The publish proposal that follows from the approval, bound to the change, the snapshot, and the approval. */
export interface ReceiptChainPublishProposal {
  /** SHA-256 over the change id, snapshot, approval id, and paths; computed, never authored. */
  readonly id: string;
  /** The change envelope id the proposal publishes. */
  readonly change: string;
  /** The change's target snapshot id the proposal publishes. */
  readonly snapshot: string;
  /** The approval id the proposal depends on. */
  readonly approval: string;
  /** The repository-relative paths the proposal publishes, sorted by code point. */
  readonly paths: readonly string[];
}

/** The whole chain: a verified change, its checks, the approval, and the publish proposal. */
export interface ReceiptChain {
  readonly version: ReceiptChainVersion;
  /** SHA-256 over the chain without `id`; the same content gives the same id. */
  readonly id: string;
  /** The verified change, a `ChangeEnvelope`. */
  readonly change: ChangeEnvelope;
  /** Every check that ran against the change, sorted by id; at least one. */
  readonly checks: readonly ReceiptChainCheck[];
  /** The approval for the change. */
  readonly approval: ReceiptChainApproval;
  /** The publish proposal the approval allowed. */
  readonly publish: ReceiptChainPublishProposal;
}

/** One reason a chain or its input was refused. */
export interface ReceiptChainProblem {
  /** JSON Pointer to the offending value, such as `/checks/1/id`; `""` is the whole document. */
  readonly path: string;
  /** Stable identifier, such as `receipt-chain.binding`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** The result of reading an untrusted chain: the chain only when every check passed, otherwise every problem. */
export interface ReceiptChainParseResult {
  readonly chain?: ReceiptChain;
  readonly problems: readonly ReceiptChainProblem[];
}

/** One check a producer hands to the chain writer; its ids and snapshot are derived from the change. */
export interface ReceiptChainCheckInput {
  readonly capability: string;
  readonly status: ReceiptChainCheckStatus;
  /** The check's output; a string is hashed as UTF-8. */
  readonly output: string | Uint8Array;
}

/** The approval a producer hands to the chain writer; its id and covers are derived. */
export interface ReceiptChainApprovalInput {
  readonly decision: ReceiptChainApprovalDecision;
  readonly principal: string;
  readonly policy: string;
}

/** The publish proposal a producer hands to the chain writer; its id and snapshot are derived. */
export interface ReceiptChainPublishInput {
  readonly paths: readonly string[];
}

/** The unvalidated input a producer passes to `createReceiptChain`. */
export interface ReceiptChainInput {
  /** `RECEIPT_CHAIN_VERSION`; this release reads only 1. */
  readonly version: 1;
  /** The change to chain; parsed with `parseChangeEnvelope`, so a broken change returns its own problems. */
  readonly change: unknown;
  readonly checks: readonly ReceiptChainCheckInput[];
  readonly approval: ReceiptChainApprovalInput;
  readonly publish: ReceiptChainPublishInput;
}

/** The result of building: the chain only when every input value passed. */
export interface ReceiptChainCreateResult {
  readonly chain?: ReceiptChain;
  readonly problems: readonly ReceiptChainProblem[];
}
