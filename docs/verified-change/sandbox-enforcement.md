# Sandbox enforcement

Status: version 1, specified for 0.2.10 (`0210-sandbox-enforcement`, #2074, #2075, #2076). This note fixes the public
contract; the enforcement planner compiles into the package as `dist/runtime/sandbox-enforcement.js`, the runner as
`dist/runtime/sandbox.js`, and the record ships from `@velella/mizzen/contracts` with `SANDBOX_ENFORCEMENT_VERSION`.

A sandbox profile is policy: it says what a run may write, read, reach, and spend, and the runner reports afterwards what
happened. That is not a boundary, because a command that ignores the profile still reaches the host. Enforcement is the
boundary: before the command starts, an operating-system control confines its writes to the run's folders and closes its
network. A receipt that names the control proves the boundary was applied; a host that cannot apply it refuses the run
instead of recording an unconfined result.

## Version boundary

- `SANDBOX_ENFORCEMENT_VERSION` is `1`, the only version this release writes and reads. A record with another version,
  an unknown field, or an unknown `method` is refused with a `sandbox.receipt-*` code.
- Version 1 confines writes and closes the network where the host can express it. It does not claim a read boundary:
  refusing host reads is not expressible in one stable profile on macOS, so the record says `filesystem: "confined"`
  (writes) rather than naming a read guarantee it did not get, and it says `network: "unavailable"` when the host forbids
  the network namespace rather than naming a boundary it did not get.
- Additive methods keep version 1. A change to what `confined` or `closed` means, or a new field a reader must trust,
  bumps the version.
- The contract types are `SandboxEnforcement`, `SandboxEnforcementMethod`, and `SandboxReceiptReadResult` in
  `src/contracts/permissions.ts`, type-only. The package entry stays `version` only and the public subpaths stay `.`,
  `./contracts`, `./reports`, and `./package.json`.

## Public entry point

`mizzen examples embeds run [dir] --name <name>` runs one locked example through the boundary and writes the receipt to
`.mizzen-interactive.json` and to stdout. `SandboxReceipt` is the record it writes; `readSandboxReceipt` reads one back
from untrusted JSON and `verifySandboxReceipt` checks it against observed output without rerunning the command.

## Enforcement record

A receipt carries exactly one `enforcement` record, written by the runner and read by the offline verifier.

| Field | Value | Meaning |
| --- | --- | --- |
| `version` | `1` | The enforcement contract version. |
| `method` | `sandbox-exec` or `bwrap` | The tool that applied the boundary: `sandbox-exec` on macOS, `bwrap` on Linux. |
| `filesystem` | `confined` | Writes outside the run's overlay, home, and temp folders are refused by the operating system. |
| `network` | `closed` or `unavailable` | `closed` when a rule leaves the run no network route; `unavailable` when the host forbids the namespace that rule lives in. |

The filesystem field is the boundary that fails closed: a host that cannot confine writes refuses the run, so a receipt
always records `filesystem: "confined"`. The network field is honest about what the host could express: `closed` where the
rule was applied, `unavailable` where the host forbids it. Both prove a confined run; only `closed` proves a closed
network, and a reader can tell them apart. A receipt whose `enforcement` is absent, unconfined, or names an unknown value
proves no confinement, and `verifySandboxReceipt` refuses it with `sandbox.unconfined`.

## What each platform applies

| Platform | Tool | Writes | Network | Enabled by |
| --- | --- | --- | --- | --- |
| macOS | `sandbox-exec` | `(deny file-write*)`, then `(allow file-write* (subpath <overlay\|home\|tmp>))` and the `/dev` write nodes | `(deny network*)` with no rule after it | A `sandbox-exec` that accepts a trivial profile. |
| Linux | `bwrap` | `--ro-bind / /` and `--bind <folder>` for the overlay, home, and temp folders | `--unshare-net`, or `network: "unavailable"` when the host forbids the namespace | A `bwrap` that starts for the current user. |
| other | — | The run is refused. | The run is refused. | Never. |

The boundary is probed with a real launch, not `--version`: a host may have the binary but forbid the user namespaces
`bwrap` needs. The network namespace is probed separately, because a hosted runner such as GitHub Actions allows the
filesystem sandbox but refuses `--unshare-net` with `RTM_NEWADDR: Operation not permitted`; that host still confines
writes and records `network: "unavailable"`.

## Fail-closed rule

A run starts only when the filesystem boundary is applied. These end in a `denied` result with a stable code and no
receipt, because a run that did not start proves nothing:

| Code | When |
| --- | --- |
| `sandbox.enforcement-unavailable` | The host has no tool, or the tool cannot start under the flags this version uses for writes. |
| `sandbox.enforcement-unsupported` | The profile names a network destination, and this version enforces a closed network only. |

`sandbox.enforcement-unsupported` is the narrowing rule: a profile that opens `network.allow` is refused rather than run
with its destination silently closed. A later version that can open an exact destination keeps version 1 readable and
widens what it accepts.

## Diagnostics

A denied run is reported through the existing `ExampleError` on the locked example. The denial keeps its own stable code
and is positioned at the page's `example` key, because a denial has no runtime `file:line` to land on. A runtime failure
with its own `file:line:column` still reports `example.run-failed` at that position.

| Code | Position | Message |
| --- | --- | --- |
| `sandbox.enforcement-unavailable` | the page's `example` key | The host has no operating-system sandbox; the run is refused rather than unconfined. |
| `sandbox.enforcement-unsupported` | the page's `example` key | This host enforces a closed network only; a profile that names a destination is refused. |

## Fixture and expected results

`test/fixtures/verified-change/sandbox-enforcement/` holds one valid receipt, the profile it was recorded under, and one
invalid receipt per refusal reason:

| Fixture | Expected |
| --- | --- |
| `receipt.valid.json` | A version 1 receipt under a `sandbox-exec` boundary; the reader accepts it and the verifier passes it. |
| `profile.json` | The version 1 profile the receipt was recorded under. |
| `receipt.missing-enforcement.json` | The version 1 receipt without `enforcement`; refused with `sandbox.receipt-missing`. |
| `receipt.unknown-key.json` | The valid receipt plus one unknown field; refused with `sandbox.receipt-unknown-key`. |
| `receipt.unconfined.json` | The valid receipt whose `filesystem` is not `confined`; the reader refuses it and the verifier names `sandbox.unconfined`. |

`expected.json` lists every case with the exact `path` and `code` it must produce. `test/sandbox-enforcement-contract.test.ts`
checks the fixtures against this note without calling the implementation; `test/agent-ops/sandbox-enforcement-1.test.ts`
calls the reader and the verifier over the same fixtures.

## Conformance

A producer conforms when `readSandboxReceipt` accepts `receipt.valid.json`, refuses each invalid fixture with the exact
code in `expected.json`, and `verifySandboxReceipt` passes the valid receipt and refuses one without a boundary. A run
conforms when it writes a receipt that names the tool that confined it, and when a host without a tool returns `denied`
rather than a status it cannot prove.

## Verification

This epic ships before the 0.2.10 version cut, so `release/scope.json` does not yet name its cases; the release epic that
bumps `package.json` registers them, as `chore(release): prepare <version>` did for 0.2.9. Until then these are the
committed proofs, run against the compiled package (`acc-0210-sandbox-enforcement-3`) and the test sources:

| Case | What it proves | Committed proof |
| --- | --- | --- |
| `acc-0210-sandbox-enforcement-1` | The reader accepts the valid receipt and refuses each invalid one with the recorded `path` and `code`; the verifier refuses one without a boundary. | `test/agent-ops/sandbox-enforcement-1.test.ts`, `test/sandbox-enforcement-contract.test.ts` |
| `acc-0210-sandbox-enforcement-2` | The boundary is applied before the command, a write outside the workspace is refused, an offline run cannot connect, and a host without a tool is refused. | `test/agent-ops/sandbox-enforcement-2.test.ts` |
| `acc-0210-sandbox-enforcement-3` | The compiled package confines a real run twice with the same receipt and refuses a write outside the workspace, from a clean project outside the repository. | `test/verified-change/sandbox-enforcement.test.ts` |

`test/verified-change/sandbox-enforcement.test.ts` is the installed-package scenario issue #2076 records: it builds the
package into a temporary folder, runs the same command twice, and asserts the two receipts differ only in wall-clock time.
The candidate commit, Node version, and tarball SHA-256 are recorded by the release acceptance summary
(`scripts/acceptance.ts`) once the release epic registers the cases.
