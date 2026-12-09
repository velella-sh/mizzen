# Acceptance ledger for 0.2.12

Every one of the 27 product scenarios in the 0.2.12 plan is shipped; none is deferred, so no scenario needs a deferral
reason. The plan has nine epics, each with three issues — a public contract, the implementation, and verification from
the installed package — for 27 rows. Each row names its issue, its stable acceptance id, and the committed test that
exercises it. `npm test` runs every test file below, so a deleted or renamed test fails this checkout. A row whose test
file is missing, or whose acceptance id does not belong to its key, fails `test/acceptance-ledger-0.2.12.test.ts`.

`release/scope.json` records these 27 scenarios with `release: "0.2.12"`, so the release gate in `scripts/acceptance.ts`
runs the shipped ones from the installed tarball and records each result. Six of the scenarios also carry a public CLI or
MCP acceptance case (`acc-0212-security-review`, `acc-0212-soak-reliability`, `acc-0212-independent-conformance`,
`acc-0212-migration-assurance`, `acc-0212-docs-acceptance`, `acc-0212-production-proof`); the rest are proven by their
committed test because the public entry point returns a report the CLI comparison already covers.

| Epic | Scenarios |
| --- | ---: |
| Comprehensive security review (`security-assurance`) | 3 |
| Performance budget enforcement (`performance-ratchet`) | 3 |
| Long-running reliability (`soak-reliability`) | 3 |
| API stability and deprecation (`api-freeze`) | 3 |
| Independent producer and consumer conformance (`independent-conformance`) | 3 |
| Lossless upgrades and migrations (`migration-assurance`) | 3 |
| Documentation acceptance (`docs-acceptance`) | 3 |
| CI checks for maintainability (`maintenance-gates`) | 3 |
| Validation on real sites and workflows (`production-proof`) | 3 |
| **Total** | **27** |

## Comprehensive security review — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `security-assurance-1` Define the contract, threat model, and fixtures | [#2167](https://github.com/velella-sh/mizzen/issues/2167) | `acc-0212-security-assurance-1` | `test/security-review-spec.test.ts` | shipped |
| `security-assurance-2` Run the review through `mizzen doctor` and withhold private blocks everywhere | [#2168](https://github.com/velella-sh/mizzen/issues/2168) | `acc-0212-security-assurance-2` | `test/security-review-doctor.test.ts` | shipped |
| `security-assurance-3` Verify from the installed package | [#2169](https://github.com/velella-sh/mizzen/issues/2169) | `acc-0212-security-review` | `test/verified-change/security-review.test.ts` | shipped |

## Performance budget enforcement — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `performance-ratchet-1` Define the ratchet contract and fixtures | [#2170](https://github.com/velella-sh/mizzen/issues/2170) | `acc-0212-performance-ratchet-1` | `test/benchmark-ratchet-spec.test.ts` | shipped |
| `performance-ratchet-2` Enforce the tightening rule and source locations | [#2171](https://github.com/velella-sh/mizzen/issues/2171) | `acc-0212-performance-ratchet-2` | `test/benchmark-ratchet-gate.test.ts` | shipped |
| `performance-ratchet-3` Verify from the installed package | [#2172](https://github.com/velella-sh/mizzen/issues/2172) | `acc-0212-performance-ratchet-3` | `test/verified-change/performance-ratchet.test.ts` | shipped |

## Long-running reliability — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `soak-reliability-1` Define the soak report contract and fixtures | [#2173](https://github.com/velella-sh/mizzen/issues/2173) | `acc-0212-soak-reliability-1` | `test/soak-spec.test.ts` | shipped |
| `soak-reliability-2` Run the soak and write its replayable trace | [#2174](https://github.com/velella-sh/mizzen/issues/2174) | `acc-0212-soak-reliability-2` | `test/soak-diagnose.test.ts` | shipped |
| `soak-reliability-3` Verify from the installed package | [#2175](https://github.com/velella-sh/mizzen/issues/2175) | `acc-0212-soak-reliability` | `test/verified-change/soak-reliability.test.ts` | shipped |

## API stability and deprecation — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `api-freeze-1` Define the snapshot contract and fixtures | [#2176](https://github.com/velella-sh/mizzen/issues/2176) | `acc-0212-api-freeze-1` | `test/api-snapshot-spec.test.ts` | shipped |
| `api-freeze-2` Freeze the exports and check compatibility | [#2177](https://github.com/velella-sh/mizzen/issues/2177) | `acc-0212-api-freeze-2` | `test/api-snapshot.test.ts` | shipped |
| `api-freeze-3` Verify from the installed artifact | [#2178](https://github.com/velella-sh/mizzen/issues/2178) | `acc-0212-api-freeze-3` | `test/verified-change/api-snapshot.test.ts` | shipped |

## Independent producer and consumer conformance — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `independent-conformance-1` Define the independent contract and fixtures | [#2179](https://github.com/velella-sh/mizzen/issues/2179) | `acc-0212-independent-conformance-1` | `test/independent-conformance-spec.test.ts` | shipped |
| `independent-conformance-2` Cross-check the independent implementation | [#2180](https://github.com/velella-sh/mizzen/issues/2180) | `acc-0212-independent-conformance-2` | `test/independent-conformance.test.ts` | shipped |
| `independent-conformance-3` Verify from the installed package | [#2181](https://github.com/velella-sh/mizzen/issues/2181) | `acc-0212-independent-conformance` | `test/verified-change/independent-conformance.test.ts` | shipped |

## Lossless upgrades and migrations — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `migration-assurance-1` Define the assurance contract and fixtures | [#2182](https://github.com/velella-sh/mizzen/issues/2182) | `acc-0212-migration-assurance-1` | `test/migration-assurance-spec.test.ts` | shipped |
| `migration-assurance-2` Prove an upgrade and a migration through the CLI | [#2183](https://github.com/velella-sh/mizzen/issues/2183) | `acc-0212-migration-assurance-2` | `test/migration-assurance-chain.test.ts` | shipped |
| `migration-assurance-3` Verify from the installed package | [#2184](https://github.com/velella-sh/mizzen/issues/2184) | `acc-0212-migration-assurance` | `test/verified-change/migration-assurance.test.ts` | shipped |

## Documentation acceptance — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `docs-acceptance-1` Define the manifest and report contract | [#2185](https://github.com/velella-sh/mizzen/issues/2185) | `acc-0212-docs-acceptance-1` | `test/docs-acceptance-spec.test.ts` | shipped |
| `docs-acceptance-2` Run the acceptance and surface it through `mizzen check site` | [#2186](https://github.com/velella-sh/mizzen/issues/2186) | `acc-0212-docs-acceptance-2` | `test/docs-acceptance-check.test.ts` | shipped |
| `docs-acceptance-3` Verify from the installed package | [#2187](https://github.com/velella-sh/mizzen/issues/2187) | `acc-0212-docs-acceptance` | `test/verified-change/docs-acceptance.test.ts` | shipped |

## CI checks for maintainability — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `maintenance-gates-1` Define the gates contract and fixtures | [#2188](https://github.com/velella-sh/mizzen/issues/2188) | `acc-0212-maintenance-gates-1` | `test/maintainability-spec.test.ts` | shipped |
| `maintenance-gates-2` Enforce boundaries, complexity, coverage, and dependencies | [#2189](https://github.com/velella-sh/mizzen/issues/2189) | `acc-0212-maintenance-gates-2` | `test/maintainability-check.test.ts` | shipped |
| `maintenance-gates-3` Verify from the installed package | [#2190](https://github.com/velella-sh/mizzen/issues/2190) | `acc-0212-maintenance-gates-3` | `test/verified-change/maintainability.test.ts` | shipped |

## Validation on real sites and workflows — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `production-proof-1` Define the production validation contract and fixtures | [#2191](https://github.com/velella-sh/mizzen/issues/2191) | `acc-0212-production-proof-1` | `test/production-validation-spec.test.ts` | shipped |
| `production-proof-2` Evaluate pinned sites through `mizzen verify --validation` | [#2192](https://github.com/velella-sh/mizzen/issues/2192) | `acc-0212-production-proof` | `test/production-validation.test.ts` | shipped |
| `production-proof-3` Verify from the installed package | [#2193](https://github.com/velella-sh/mizzen/issues/2193) | `acc-0212-production-proof` | `test/verified-change/production-proof.test.ts` | shipped |
