# Public contract freeze

Status: version 1, shipped in 0.2.14 (`0214-contract-freeze`, epic [#2264](https://github.com/velella-sh/mizzen/issues/2264)).
The contract is [src/contracts/contract-freeze.ts](../src/contracts/contract-freeze.ts), the reader and check are
[src/contract/freeze.ts](../src/contract/freeze.ts), the published shape is
[schema/contract-freeze.schema.json](../schema/contract-freeze.schema.json), and the frozen baseline is
`test/fixtures/verified-change/contract-freeze/contract-0.2.13.json`.

The freeze records every public contract a release promises - the API snapshot, the checked-in schema set, the CLI
surface, the theme surface, the agent schema, and the stability contract - by identity and version. A candidate release
is compared with the recorded baseline: an addition is compatible, and a removal or a version change must follow the
deprecation path the baseline announced. The document is deterministic and offline: every list is sorted, no clock is
read, and every refusal points at the JSON Pointer that justifies it.

## Version boundary

`CONTRACT_FREEZE_VERSION` is `1` in [src/contracts/version.ts](../src/contracts/version.ts). It is the version of the
document format, not of the contracts it records.

- Keeps version 1: adding a frozen entry (a new identity is an addition the check accepts), and changing a recorded
  contract version after the deprecation path below.
- Bumps the version: a new or renamed field, a new surface or state, a changed problem code or its meaning, and a
  changed check rule.

Each recorded contract keeps its own version boundary: `API_SNAPSHOT_VERSION`, `CLI_CONTRACT_VERSION`,
`AGENT_SCHEMA_VERSION`, `STABILITY_CONTRACT_VERSION`, and the theme's `THEME_CONTRACT_MAJOR.MINOR`. The freeze does not
replace them; it records them so one document answers "what does this release promise, and at which version?".

## Shape

```json
{
  "version": 1,
  "package": "0.2.13",
  "entries": [
    { "surface": "api", "id": "snapshot", "version": "1", "state": "active" },
    { "surface": "theme", "id": "lateen", "version": "1.12", "state": "deprecated", "replacement": "theme:next", "removeIn": "0.3.0" }
  ]
}
```

- `surface` is one of `api`, `schema`, `cli`, `theme`, `agent`, `stability`.
- `id` is the stable name within the surface; `surface:id` is the identity and appears once.
- `version` is the version a consumer reads the contract with: one number, or a theme's `major.minor`.
- `state` is `active` or `deprecated`; a deprecated entry names `removeIn`, the first release that may remove or change
  it, and should name a `replacement`.
- Entries are written sorted by surface then id.

## What the check promises

`checkContractFreeze(baseline, candidate)` reports added, removed, and changed contracts and refuses a breaking change
the baseline never announced.

- An entry only in the candidate is `added` and compatible.
- An entry whose version is unchanged is not reported.
- A removed entry or a changed version is breaking. It passes only when the baseline entry is `deprecated`, names a
  `replacement`, and the candidate package version is at or after `removeIn`.
- The theme is the one additive exception: a changed `major.minor` passes when the major is the same and the minor did
  not move backwards. A major bump follows the deprecation path like any other change.

The API snapshot side of the freeze keeps its own check: `checkApiCompatibility` in
[docs/api-freeze.md](api-freeze.md) refuses a removed export or a changed signature the stability baseline did not
announce. The freeze baseline pairs the 0.2.13 API snapshot with an all-active stability snapshot, so a later release
must either stay compatible or deprecate the identity first.

## Diagnostics

Every problem is `{ path, code, message }`; `path` is a JSON Pointer and `""` is the whole document.

| Code | Path | Meaning |
| --- | --- | --- |
| `contract.type` | the value | The document or an entry is not an object, or `entries` is not a list. |
| `contract.version` | `/version` | The document version is not 1. |
| `contract.package` | `/package` | The package is not a release version like `0.2.13`. |
| `contract.unknown-key` | `/<key>` | A field version 1 does not name; it is refused, never dropped. |
| `contract.surface` | `/entries/<i>/surface` | The surface is not one of the six. |
| `contract.id` | `/entries/<i>/id` | The id is empty or not a string. |
| `contract.entry-version` | `/entries/<i>/version` | The version is not one number or `major.minor`. |
| `contract.state` | `/entries/<i>/state` | The state is not `active` or `deprecated`. |
| `contract.replacement` | `/entries/<i>/replacement` | The replacement is empty or not a string. |
| `contract.remove-in` | `/entries/<i>/removeIn` | The removal version is malformed, or a deprecated entry has none. |
| `contract.duplicate-entry` | `/entries/<i>` | The identity appears more than once. |
| `contract.unannounced-breaking` | `/entries/<i>` | A removal or version change of an active entry. |
| `contract.missing-replacement` | `/entries/<i>` | A deprecated entry was removed or changed without naming a replacement. |
| `contract.early-removal` | `/entries/<i>` | The candidate is before the declared removal version. |

An invalid document returns problems and no freeze, never a partially valid one. The check returns every problem in
baseline order, and `passed` is true exactly when there are none.

## Unknown input

The reader is closed: an unknown top-level or entry field is `contract.unknown-key` at its path, an unknown surface is
`contract.surface`, an unknown state is `contract.state`, and a value of the wrong type is `contract.type`. Nothing is
guessed, defaulted, or silently dropped. `mizzen agent schema contract` prints the live document; an unknown command
name is refused by `mizzen agent schema` with `agent.schema-unknown` at `/name` and exit code 2, and more than one name
is `agent.usage` at `""`.

## Fixtures and tests

- `test/fixtures/verified-change/contract-freeze/contract-0.2.13.json` - the frozen baseline.
- `test/fixtures/verified-change/contract-freeze/contract-invalid.json` - one value for every refusal the reader has.
- `test/fixtures/verified-change/contract-freeze/api-snapshot-0.2.13.json` and `stability-0.2.13.json` - the API
  baseline the freeze pairs with.
- `test/contract-freeze-spec.test.ts` - parses the fixtures, validates them against the published schema, and exercises
  every check verdict.
- `test/release-contract-0.2.14.test.ts` - the release scope, the baselines, and the freeze against the constants.
- `test/verified-change/contract-freeze.test.ts` - case `acc-0214-contract-freeze`; packs and installs the tarball,
  records its SHA-256, runs the scenario twice, and checks the installed API snapshot against the baseline.

## Regenerating the baseline

The API baseline is a snapshot of the release the freeze protects, so it changes only when that release does. From a
built checkout of the baseline commit:

```bash
npm run build
node --input-type=module -e '
import { writeFileSync } from "node:fs";
import { snapshotPackage, serializeApiSnapshot } from "./dist/api/snapshot.js";
import { CLI_COMMANDS } from "./dist/cli/registry.js";
const snapshot = snapshotPackage(".", { commands: CLI_COMMANDS.map((c) => ({ phrase: c.phrase, args: c.args })) });
writeFileSync("api-snapshot.json", serializeApiSnapshot(snapshot));
'
```

The stability baseline is one all-active entry per snapshot identity. The freeze fixture is
`serializeContractFreeze(contractFreezeOf(<baseline version>))`; the release test fails if the checked-in file and the
version constants disagree, so the two cannot drift apart.
