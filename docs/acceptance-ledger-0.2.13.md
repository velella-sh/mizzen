# Acceptance ledger for 0.2.13

Every one of the 27 product scenarios in the 0.2.13 plan is shipped; none is deferred, so no scenario needs a deferral
reason. The plan has nine epics, each with three issues — a public contract, the implementation, and verification from
the installed package — for 27 rows. Each row names its issue, its stable acceptance id, and the committed test that
exercises it. `npm test` runs every test file below, so a deleted or renamed test fails this checkout. A row whose test
file is missing, or whose acceptance id does not belong to its key, fails `test/acceptance-ledger-0.2.13.test.ts`.

`release/scope.json` records these 27 scenarios with `release: "0.2.13"`, so the release gate in `scripts/acceptance.ts`
runs the shipped ones from the installed tarball and records each result. Eight of the scenarios also carry a public CLI
or MCP acceptance case (`acc-0213-real-profile-optimization`, `acc-0213-large-site-incremental`,
`acc-0213-gateway-efficiency`, `acc-0213-import-efficiency`, `acc-0213-actionable-observability`,
`acc-0213-recovery-assurance`, `acc-0213-external-compatibility-lab`, `acc-0213-upgrade-simplification`); the rest,
including the installed-package index and sync check `acc-0213-index-efficiency-3`, are proven by their committed test.

| Epic | Scenarios |
| --- | ---: |
| Real-profile optimization (`real-profile-optimization`) | 3 |
| Incremental builds at large scale (`large-site-incremental`) | 3 |
| MCP and session efficiency (`gateway-efficiency`) | 3 |
| Index and sync efficiency (`index-efficiency`) | 3 |
| Existing importer efficiency (`import-efficiency`) | 3 |
| Actionable observability (`actionable-observability`) | 3 |
| Recovery without state loss (`recovery-assurance`) | 3 |
| External consumer compatibility lab (`external-compatibility-lab`) | 3 |
| Low-touch upgrades (`upgrade-simplification`) | 3 |
| **Total** | **27** |

## Real-profile optimization — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `real-profile-optimization-1` Define the public contract and fixtures | [#2217](https://github.com/velella-sh/mizzen/issues/2217) | `acc-0213-real-profile-optimization-1` | `test/build-profile-spec.test.ts` | shipped |
| `real-profile-optimization-2` Implement it | [#2218](https://github.com/velella-sh/mizzen/issues/2218) | `acc-0213-real-profile-optimization-2` | `test/build-profile-diagnose.test.ts` | shipped |
| `real-profile-optimization-3` Verify from the installed package | [#2219](https://github.com/velella-sh/mizzen/issues/2219) | `acc-0213-real-profile-optimization` | `test/verified-change/real-profile-optimization.test.ts` | shipped |

## Incremental builds at large scale — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `large-site-incremental-1` Define the public contract and fixtures | [#2221](https://github.com/velella-sh/mizzen/issues/2221) | `acc-0213-large-site-incremental-1` | `test/incremental-outputs-spec.test.ts` | shipped |
| `large-site-incremental-2` Implement it | [#2222](https://github.com/velella-sh/mizzen/issues/2222) | `acc-0213-large-site-incremental-2` | `test/incremental-large.test.ts` | shipped |
| `large-site-incremental-3` Verify from the installed package | [#2223](https://github.com/velella-sh/mizzen/issues/2223) | `acc-0213-large-site-incremental` | `test/verified-change/large-site-incremental.test.ts` | shipped |

## MCP and session efficiency — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `gateway-efficiency-1` Define the public contract and fixtures | [#2225](https://github.com/velella-sh/mizzen/issues/2225) | `acc-0213-gateway-efficiency-1` | `test/session-benchmark-spec.test.ts` | shipped |
| `gateway-efficiency-2` Implement it | [#2226](https://github.com/velella-sh/mizzen/issues/2226) | `acc-0213-gateway-efficiency-2` | `test/mcp-benchmark.test.ts` | shipped |
| `gateway-efficiency-3` Verify from the installed package | [#2227](https://github.com/velella-sh/mizzen/issues/2227) | `acc-0213-gateway-efficiency` | `test/verified-change/session-benchmark.test.ts` | shipped |

## Index and sync efficiency — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `index-efficiency-1` Define the public contract and fixtures | [#2229](https://github.com/velella-sh/mizzen/issues/2229) | `acc-0213-index-efficiency-1` | `test/index-efficiency-spec.test.ts` | shipped |
| `index-efficiency-2` Implement it | [#2230](https://github.com/velella-sh/mizzen/issues/2230) | `acc-0213-index-efficiency-2` | `test/index-efficiency-build.test.ts` | shipped |
| `index-efficiency-3` Verify from the installed package | [#2231](https://github.com/velella-sh/mizzen/issues/2231) | `acc-0213-index-efficiency-3` | `test/verified-change/index-efficiency.test.ts` | shipped |

## Existing importer efficiency — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `import-efficiency-1` Define the public contract and fixtures | [#2233](https://github.com/velella-sh/mizzen/issues/2233) | `acc-0213-import-efficiency-1` | `test/import-efficiency-spec.test.ts` | shipped |
| `import-efficiency-2` Implement it | [#2234](https://github.com/velella-sh/mizzen/issues/2234) | `acc-0213-import-efficiency-2` | `test/import-efficiency-cli.test.ts` | shipped |
| `import-efficiency-3` Verify from the installed package | [#2235](https://github.com/velella-sh/mizzen/issues/2235) | `acc-0213-import-efficiency` | `test/verified-change/import-efficiency.test.ts` | shipped |

## Actionable observability — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `actionable-observability-1` Define the public contract and fixtures | [#2237](https://github.com/velella-sh/mizzen/issues/2237) | `acc-0213-actionable-observability-1` | `test/actionable-spec.test.ts` | shipped |
| `actionable-observability-2` Implement it | [#2238](https://github.com/velella-sh/mizzen/issues/2238) | `acc-0213-actionable-observability-2` | `test/actionable-build.test.ts` | shipped |
| `actionable-observability-3` Verify from the installed package | [#2239](https://github.com/velella-sh/mizzen/issues/2239) | `acc-0213-actionable-observability` | `test/verified-change/actionable-observability.test.ts` | shipped |

## Recovery without state loss — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `recovery-assurance-1` Define the public contract and fixtures | [#2241](https://github.com/velella-sh/mizzen/issues/2241) | `acc-0213-recovery-assurance-1` | `test/recovery-spec.test.ts` | shipped |
| `recovery-assurance-2` Implement it | [#2242](https://github.com/velella-sh/mizzen/issues/2242) | `acc-0213-recovery-assurance-2` | `test/recovery.test.ts` | shipped |
| `recovery-assurance-3` Verify from the installed package | [#2243](https://github.com/velella-sh/mizzen/issues/2243) | `acc-0213-recovery-assurance` | `test/verified-change/recovery-assurance.test.ts` | shipped |

## External consumer compatibility lab — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `external-compatibility-lab-1` Define the public contract and fixtures | [#2245](https://github.com/velella-sh/mizzen/issues/2245) | `acc-0213-external-compatibility-lab-1` | `test/external-compatibility-lab-spec.test.ts` | shipped |
| `external-compatibility-lab-2` Implement it | [#2246](https://github.com/velella-sh/mizzen/issues/2246) | `acc-0213-external-compatibility-lab-2` | `test/external-compatibility-lab.test.ts` | shipped |
| `external-compatibility-lab-3` Verify from the installed package | [#2247](https://github.com/velella-sh/mizzen/issues/2247) | `acc-0213-external-compatibility-lab` | `test/verified-change/external-compatibility-lab.test.ts` | shipped |

## Low-touch upgrades — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `upgrade-simplification-1` Define the public contract and fixtures | [#2249](https://github.com/velella-sh/mizzen/issues/2249) | `acc-0213-upgrade-simplification-1` | `test/upgrade-report-spec.test.ts` | shipped |
| `upgrade-simplification-2` Implement it | [#2250](https://github.com/velella-sh/mizzen/issues/2250) | `acc-0213-upgrade-simplification-2` | `test/upgrade-report-doctor.test.ts` | shipped |
| `upgrade-simplification-3` Verify from the installed package | [#2251](https://github.com/velella-sh/mizzen/issues/2251) | `acc-0213-upgrade-simplification` | `test/verified-change/upgrade-report.test.ts` | shipped |
