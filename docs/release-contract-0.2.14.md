# Public contract freeze for 0.2.14

Status: complete (`0214-contract-freeze`, epic [#2264](https://github.com/velella-sh/mizzen/issues/2264), work items
#2265, #2266, #2267). This record names what was frozen, how a later change is checked, and the evidence a reader can
rerun. The contract is [docs/contract-freeze.md](contract-freeze.md), the agent schema is
[docs/agent-schema.md](agent-schema.md), and the API half is [docs/api-freeze.md](api-freeze.md).

The freeze holds one rule: a change that is not compatible is refused unless the baseline announced it. Each area below
names the command that exercised it, and the result is what that command printed.

## What is frozen

`mizzen agent schema contract` prints the same seven entries the checked-in baseline holds:

| Surface | Id | Version | Contract |
| --- | --- | --- | --- |
| `api` | `snapshot` | 1 | The API snapshot document |
| `schema` | `api-snapshot` | 1 | `schema/api-snapshot.schema.json` |
| `schema` | `cli` | 1 | `schema/cli.schema.json` |
| `cli` | `surface` | 1 | The command registry behind `mizzen --help` |
| `theme` | `lateen` | 1.12 | The theme contract |
| `agent` | `schema` | 1 | `mizzen agent schema` |
| `stability` | `contract` | 1 | The public stability snapshot |

The baseline is `test/fixtures/verified-change/contract-freeze/contract-0.2.13.json`, paired with the 0.2.13 API
snapshot and an all-active stability snapshot. A candidate addition is compatible. A removal or a version change is
breaking, and passes only when the baseline entry is deprecated, names a replacement, and the candidate reached
`removeIn`; a theme minor bump is the one additive exception. Diagnostics are `contract.*`, positioned at the baseline
entry.

## Evidence

| Area | Command | Result |
| --- | --- | --- |
| Contract, schema, fixtures, every verdict | `node --test test/contract-freeze-spec.test.ts` | 11 tests pass |
| Release scope, baselines, agent schema entry points | `node --test test/release-contract-0.2.14.test.ts` | 4 tests pass |
| Installed tarball, twice | `node --test test/verified-change/contract-freeze.test.ts` | 1 test passes |
| The same case through the harness | `node scripts/acceptance.ts --case acc-0214-contract-freeze --mizzen bin/mizzen.ts` | pass |
| Types | `npm run typecheck` | no error |

`test/verified-change/contract-freeze.test.ts` is case `acc-0214-contract-freeze`: it packs and installs the tarball,
records its SHA-256, runs the scenario twice from the installed package, and checks the installed API snapshot against
the 0.2.13 baseline. The release workflow runs the same case through `scripts/acceptance.ts` as
`acc-0214-contract-freeze`.
