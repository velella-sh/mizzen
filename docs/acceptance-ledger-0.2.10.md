# Acceptance ledger for 0.2.10

Every one of the 27 product scenarios in the 0.2.10 plan is shipped; none is deferred, so no scenario needs a deferral
reason. The plan has nine epics, each with three issues — a public contract, the implementation, and verification from
the installed package — for 27 rows. Each row names its issue, its stable acceptance id, and the committed test that
exercises it. `npm test` runs every test file below, so a deleted or renamed test fails this checkout. A row whose test
file is missing, or whose acceptance id does not belong to its key, fails `test/acceptance-ledger-0.2.10.test.ts`.

`release/scope.json` records these 27 scenarios with `release: "0.2.10"`, so the release gate in `scripts/acceptance.ts`
runs the shipped ones from the installed tarball and records each result. Four of the scenarios also carry a public CLI
acceptance case (`acc-0210-incremental-outputs`, `acc-0210-adoption-recipes`, `acc-0210-receipt-chain`,
`acc-0210-real-world-corpus`); the rest are proven by their committed test because the public entry point returns a
report the CLI comparison already covers.

| Epic | Scenarios |
| --- | ---: |
| Sandbox enforcement (`sandbox-enforcement`) | 3 |
| Incremental outputs (`incremental-outputs`) | 3 |
| Memory-efficient processing at scale (`streaming-scale`) | 3 |
| Public SDK entry points (`public-sdk`) | 3 |
| CLI architecture stabilization (`cli-foundation`) | 3 |
| Verifiable change-to-publish receipt chain (`receipt-chain`) | 3 |
| Documentation and release consistency (`docs-truth`) | 3 |
| Three getting-started workflows (`adoption-recipes`) | 3 |
| Validation on real-world sites and data (`real-world-corpus`) | 3 |
| **Total** | **27** |

## Sandbox enforcement — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `sandbox-enforcement-1` Define the public contract and fixtures | [#2074](https://github.com/velella-sh/mizzen/issues/2074) | `acc-0210-sandbox-enforcement-1` | `test/sandbox-enforcement-contract.test.ts` | shipped |
| `sandbox-enforcement-2` Apply the operating-system boundary | [#2075](https://github.com/velella-sh/mizzen/issues/2075) | `acc-0210-sandbox-enforcement-2` | `test/agent-ops/sandbox-enforcement-2.test.ts` | shipped |
| `sandbox-enforcement-3` Verify from the installed package | [#2076](https://github.com/velella-sh/mizzen/issues/2076) | `acc-0210-sandbox-enforcement-3` | `test/verified-change/sandbox-enforcement.test.ts` | shipped |

## Incremental outputs — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `incremental-outputs-1` Define the public contract and fixtures | [#2077](https://github.com/velella-sh/mizzen/issues/2077) | `acc-0210-incremental-outputs-1` | `test/incremental-outputs-spec.test.ts` | shipped |
| `incremental-outputs-2` Write only the affected outputs | [#2078](https://github.com/velella-sh/mizzen/issues/2078) | `acc-0210-incremental-outputs-2` | `test/incremental-outputs-diagnose.test.ts` | shipped |
| `incremental-outputs-3` Verify from the installed package | [#2079](https://github.com/velella-sh/mizzen/issues/2079) | `acc-0210-incremental-outputs` | `test/verified-change/incremental-outputs.test.ts` | shipped |

## Memory-efficient processing at scale — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `streaming-scale-1` Define the public contract and fixtures | [#2080](https://github.com/velella-sh/mizzen/issues/2080) | `acc-0210-streaming-scale-1` | `test/benchmark-contract.test.ts` | shipped |
| `streaming-scale-2` Process the site in bounded chunks | [#2081](https://github.com/velella-sh/mizzen/issues/2081) | `acc-0210-streaming-scale-2` | `test/output-related.test.ts` | shipped |
| `streaming-scale-3` Verify from the installed package | [#2082](https://github.com/velella-sh/mizzen/issues/2082) | `acc-0210-streaming-scale-3` | `test/verified-change/streaming-scale.test.ts` | shipped |

## Public SDK entry points — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `public-sdk-1` Define the public contract and fixtures | [#2083](https://github.com/velella-sh/mizzen/issues/2083) | `acc-0210-public-sdk-1` | `test/producer-sdk-spec.test.ts` | shipped |
| `public-sdk-2` Expose the producer and consumer subpaths | [#2084](https://github.com/velella-sh/mizzen/issues/2084) | `acc-0210-public-sdk-2` | `test/producer-sdk.test.ts` | shipped |
| `public-sdk-3` Verify from the installed package | [#2085](https://github.com/velella-sh/mizzen/issues/2085) | `acc-0210-public-sdk` | `test/verified-change/public-sdk.test.ts` | shipped |

## CLI architecture stabilization — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `cli-foundation-1` Define the public contract and fixtures | [#2086](https://github.com/velella-sh/mizzen/issues/2086) | `acc-0210-cli-foundation-1` | `test/cli-schema.test.ts` | shipped |
| `cli-foundation-2` Render from one shared registry | [#2087](https://github.com/velella-sh/mizzen/issues/2087) | `acc-0210-cli-foundation-2` | `test/cli-registry.test.ts` | shipped |
| `cli-foundation-3` Verify from the installed package | [#2088](https://github.com/velella-sh/mizzen/issues/2088) | `acc-0210-cli-foundation-3` | `test/verified-change/cli-foundation.test.ts` | shipped |

## Verifiable change-to-publish receipt chain — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `receipt-chain-1` Define the public contract and fixtures | [#2089](https://github.com/velella-sh/mizzen/issues/2089) | `acc-0210-receipt-chain-1` | `test/receipt-chain.test.ts` | shipped |
| `receipt-chain-2` Verify with conformance and trace replay | [#2090](https://github.com/velella-sh/mizzen/issues/2090) | `acc-0210-receipt-chain-2` | `test/receipt-chain-cli.test.ts` | shipped |
| `receipt-chain-3` Verify from the installed package | [#2091](https://github.com/velella-sh/mizzen/issues/2091) | `acc-0210-receipt-chain` | `test/verified-change/receipt-chain.test.ts` | shipped |

## Documentation and release consistency — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `docs-truth-1` Define the public contract and fixtures | [#2092](https://github.com/velella-sh/mizzen/issues/2092) | `acc-0210-docs-truth-1` | `test/docs-truth-spec.test.ts` | shipped |
| `docs-truth-2` Generate the tables and gate them | [#2093](https://github.com/velella-sh/mizzen/issues/2093) | `acc-0210-docs-truth-2` | `test/docs-truth-check.test.ts` | shipped |
| `docs-truth-3` Verify from the installed package | [#2094](https://github.com/velella-sh/mizzen/issues/2094) | `acc-0210-docs-truth-3` | `test/verified-change/docs-truth.test.ts` | shipped |

## Three getting-started workflows — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `adoption-recipes-1` Define the public contract and fixtures | [#2095](https://github.com/velella-sh/mizzen/issues/2095) | `acc-0210-adoption-recipes-1` | `test/adoption-recipes-spec.test.ts` | shipped |
| `adoption-recipes-2` Ship the starters and recipes | [#2096](https://github.com/velella-sh/mizzen/issues/2096) | `acc-0210-adoption-recipes-2` | `test/cli-init.test.ts` | shipped |
| `adoption-recipes-3` Verify from the installed package | [#2097](https://github.com/velella-sh/mizzen/issues/2097) | `acc-0210-adoption-recipes` | `test/verified-change/adoption-recipes.test.ts` | shipped |

## Validation on real-world sites and data — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `real-world-corpus-1` Define the public contract and fixtures | [#2098](https://github.com/velella-sh/mizzen/issues/2098) | `acc-0210-real-world-corpus-1` | `test/real-world-corpus-spec.test.ts` | shipped |
| `real-world-corpus-2` Measure the shipped importers | [#2099](https://github.com/velella-sh/mizzen/issues/2099) | `acc-0210-real-world-corpus-2` | `test/import-real-world-corpus.test.ts` | shipped |
| `real-world-corpus-3` Verify from the installed package | [#2100](https://github.com/velella-sh/mizzen/issues/2100) | `acc-0210-real-world-corpus-3` | `test/verified-change/real-world-corpus.test.ts` | shipped |
