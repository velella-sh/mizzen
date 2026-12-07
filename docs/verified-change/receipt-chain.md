# Verifiable Change-to-Publish Receipt Chain

Status: version 1, specified for 0.2.10 (`0210-receipt-chain`, #2069, #2089, #2090, #2091). This note fixes the
public contract; the reader and writer compile into the package as `dist/verified-change/receipt-chain.js`.

A chain is the one document a consumer reads to know that a change was checked, approved, and proposed for publishing,
and to verify that whole sequence offline without the producer's process, a network, a clock, or hidden state. It does
not add a second change format: the chain's `change` is a `ChangeEnvelope`, validated by the same `parseChangeEnvelope`
a consumer already calls. The checks, the approval, and the publish proposal are new records that link to the change
and to one another by derived hashes.

## Outcome

An independent consumer verifies the change, check, approval, and publish proposal chain offline: every link's derived
id matches its body, every binding names the right change and snapshot, every covered check passed, the approval is
`approved`, and the publish proposal names only paths the change made.

## Public entry points

- `mizzen conformance <manifest>` — a `chain` case kind runs the reader over a fixture and judges its expectation.
- `mizzen trace replay <trace.json> --chain <chain.json>` — verifies a chain against the trace that recorded the run.

## Version boundary

`RECEIPT_CHAIN_VERSION` is `1`, exported from `@velella/mizzen/contracts` and written as `version` on the chain. An
added field keeps version 1; a change to what a link means, to a digest rule, to the required-check rule, or to the
phase matching bumps it. An unknown key is refused with `receipt-chain.unknown-key` at its pointer instead of being
guessed or ignored.

## The chain

```ts
interface ReceiptChain {
  readonly version: 1;
  readonly id: string;                     // SHA-256 over the chain body without `id`
  readonly change: ChangeEnvelope;         // parsed by parseChangeEnvelope
  readonly checks: readonly ReceiptChainCheck[];      // sorted by id, at least one
  readonly approval: ReceiptChainApproval;
  readonly publish: ReceiptChainPublishProposal;
}

interface ReceiptChainCheck {
  readonly id: string;                     // SHA-256 of the check body
  readonly change: string;                 // the change envelope id
  readonly snapshot: string;               // the change's target snapshot id
  readonly capability: string;             // e.g. `check.site` or `test.install`
  readonly status: "passed" | "failed" | "skipped" | "unrun";
  readonly output: string;                 // lowercase SHA-256 of the check output
}

interface ReceiptChainApproval {
  readonly id: string;                     // SHA-256 of the approval body
  readonly change: string;
  readonly snapshot: string;
  readonly decision: "approved" | "rejected";
  readonly principal: string;
  readonly policy: string;
  readonly covers: readonly string[];      // the check ids, sorted; exactly the chain's checks
}

interface ReceiptChainPublishProposal {
  readonly id: string;                     // SHA-256 of the publish body
  readonly change: string;
  readonly snapshot: string;
  readonly approval: string;               // the approval id
  readonly paths: readonly string[];        // sorted; only paths the change made
}
```

Every id is derived, never authored. `createReceiptChain` hashes its input into the ids; `parseReceiptChain` recomputes
each one from the body and refuses a value that differs. Editing a check's output, swapping the snapshot, flipping the
decision, or naming a path the change never touched therefore breaks the id that covers it, and a consumer proves the
bindings instead of trusting them.

## Building

`createReceiptChain(value)` accepts:

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `change` | yes | The change envelope to chain; parsed with `parseChangeEnvelope`, so its own problems are returned with a `/change` prefix. |
| `checks` | yes | `[{ capability, status, output }]`; each output is a string or a byte array and is hashed as UTF-8 when it is a string. |
| `approval` | yes | `{ decision, principal, policy }`; the writer sets `change`, `snapshot`, and `covers`. |
| `publish` | yes | `{ paths }`; the writer sets `change`, `snapshot`, and `approval`. |

The writer returns exactly one of: a `ReceiptChain` with every id derived and every list sorted; or a list of
`{ path, code, message }` problems and no chain. Every list is sorted, so the same input gives byte-identical canonical
bytes whatever order its arrays arrived in. A rejected decision, a covered check that did not pass, a publish path the
change never made, and an empty check list each return no chain.

## Reading and verifying

`parseReceiptChain(value)` checks the version, every key, every shape, every derived id, the sort order, duplicate
ids, and the change and snapshot bindings, then the semantic rules:

- `covers` names exactly the chain's checks, so an approval that skips one does not vouch for it;
- the decision is `approved`, so a chain that publishes was not rejected;
- every covered check is `passed`; a `failed`, `skipped`, or `unrun` check fails the chain;
- the publish proposal names the approval and only paths the change made.

The reader reports every problem it finds before deciding, and returns the chain only when there are none, so a
consumer never uses a partial result. Problems use a JSON Pointer to the offending value, a stable code, and one
sentence that says what to write instead.

## Canonical representation

`receiptChainJson(chain)` is the text a producer writes and a consumer hashes: object keys sorted by code point at
every level, no insignificant whitespace, exactly one trailing LF, no timestamps, host names, or paths outside the
chain.

## Conformance

`mizzen conformance` runs a `chain` case: the manifest names the fixture and the expectation. The expectations are the
ones every conformance run uses.

| Expectation | Passes when |
| --- | --- |
| `valid` | the chain verifies and reports no problem |
| `invalid` | the reader refuses the chain with at least one problem |
| `tampered` | a refusal names a tamper code: `receipt-chain.digest`, `receipt-chain.check-id`, `receipt-chain.approval-id`, `receipt-chain.publish-id`, or `receipt-chain.binding` |
| `version-mismatch` | a refusal names `receipt-chain.version` |

A case that names `codes` must observe every named code, so a refusal for the wrong reason is not a pass. A missing
fixture and a case this build cannot execute are failures, never a silent pass.

## Verifying the chain against the trace

`mizzen trace replay <trace.json> --chain <chain.json>` runs the replay and then verifies the chain against the trace.
The two documents have different snapshot id spaces — a trace pins a task snapshot of content, data, config, and
tooling hashes, a change envelope pins a snapshot over file hashes — so the check never equates them. It links on what
they share:

- every chain check must have a trace `verify` event with the same capability and outcome (`passed` matches `ok`);
- the chain approval must have an `ok` trace `approval` event;
- the chain's publish paths must be files the trace edited;
- the trace must record an `edit`, a `verify`, an `approval`, and a `publish*` event.

Exit `0` only when the replay and the pairing both pass; `1` when either reports a problem; `2` for a usage error or an
unreadable file. `--json` prints `{ replay, chain, verification }`.

## Diagnostics

| Code | Reported at | When |
| --- | --- | --- |
| `receipt-chain.version` | `/version` | the chain is not version 1 |
| `receipt-chain.unknown-key` | the pointer | a field version 1 does not name |
| `receipt-chain.missing` | the pointer | a required field is absent |
| `receipt-chain.type` | the pointer | a value has the wrong JSON type or is not a SHA-256 |
| `receipt-chain.change` | `/change…` | the change envelope does not parse; the message keeps its own code |
| `receipt-chain.check-status` | `/checks/<i>/status` | a check status is not one of the four values |
| `receipt-chain.check` | `/checks/<i>/capability` | a check has no capability |
| `receipt-chain.check-id` | `/checks/<i>/id` | a check id differs from its body |
| `receipt-chain.check-failed` | `/checks/<i>/status` | a covered check is not `passed` |
| `receipt-chain.approval` | `/approval…` | a decision, principal, or policy is missing or malformed |
| `receipt-chain.approval-decision` | `/approval/decision` | the approval rejected the change |
| `receipt-chain.approval-id` | `/approval/id` | the approval id differs from its body |
| `receipt-chain.approval-covers` | `/approval/covers` | `covers` is empty or does not name exactly the chain's checks |
| `receipt-chain.publish` | `/publish…` | the paths are missing or malformed |
| `receipt-chain.publish-path` | `/publish/paths/<i>` | a path is not relative or the change never touched it |
| `receipt-chain.publish-approval` | `/publish/approval` | the publish proposal does not name the approval |
| `receipt-chain.publish-id` | `/publish/id` | the publish id differs from its body |
| `receipt-chain.binding` | a link's `change` or `snapshot` | a link names another change or snapshot |
| `receipt-chain.digest` | `/id` | the chain id differs from its body |
| `receipt-chain.duplicate-id` | the pointer | a check id or publish path is listed twice |
| `receipt-chain.unsorted` | the pointer | a list is not sorted, so there would be two byte forms |
| `receipt-chain.empty` | `/checks` | no check is recorded |

The closed schema owns duplicate detection (`uniqueItems`) and reports a repeated id or path as a `receipt-chain.type` problem at that pointer.

Pairing adds `receipt-chain.trace`, `receipt-chain.trace-phase`, `receipt-chain.trace-check`, `receipt-chain.trace-approval`,
and `receipt-chain.trace-publish`.

## Fixtures

`test/fixtures/verified-change/receipt-chain/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `input.json` | Builds to `chain.json` with the ids the reader recomputes |
| `chain.json` | A chain whose change verifies, whose two checks passed, whose approval is `approved`, and whose publish names the changed path |
| `tampered-chain.json` | A valid-shaped chain with one check output changed; refused at `/checks/0/id` with `receipt-chain.check-id` |
| `invalid-chain.json` | A chain missing `approval.covers`; refused at `/approval/covers` with `receipt-chain.missing` |
| `version-mismatch.json` | A chain whose version is 2; refused at `/version` with `receipt-chain.version` |
| `chain-conformance.json` | The version-1 manifest naming the four cases |
| `trace.json` | A trace that records an edit, the two verifies, an `ok` approval, and a publish proposal for the same path |
| `other-trace.json` | A trace that edited another file and refused its approval; pairs with `chain.json` only to fail |

`test/receipt-chain.test.ts` covers the reader and writer directly. `test/receipt-chain-cli.test.ts` covers both
public entry points. `test/verified-change/receipt-chain.test.ts` (`acc-0210-receipt-chain`) installs the packed tarball
into a clean project and runs `mizzen conformance` and `mizzen trace replay --chain` twice, confirming deterministic
results and recording the case id, commit, and tarball SHA-256.
