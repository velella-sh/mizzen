# Acceptance ledger for 0.2.14

Every one of the 27 product scenarios in the 0.2.14 plan is shipped; none is deferred, so no scenario needs a deferral
reason. The plan has nine epics, each with three issues — a public contract, the implementation, and verification from
the installed package — for 27 rows. Each row names its issue, its stable acceptance id, and the committed test that
exercises it. `npm test` runs every test file below, so a deleted or renamed test fails this checkout. A row whose test
file is missing, or whose acceptance id does not belong to its key, fails `test/acceptance-ledger-0.2.14.test.ts`.

`release/scope.json` records these 27 scenarios with `release: "0.2.14"`, so the release gate in `scripts/acceptance.ts`
validates every scenario and runs the six that carry a public CLI acceptance case from the installed tarball, recording
each result. Those six are `acc-0214-final-security-review`, `acc-0214-final-performance-baseline`,
`acc-0214-contract-freeze`, `acc-0214-maintenance-playbooks`, `acc-0214-determinism-certification`, and
`acc-0214-stability-candidate`; the other 21, including deprecation closure, support policy, and debt closure, are proven
by their committed test.

| Epic | Scenarios |
| --- | ---: |
| Final security review (`final-security-review`) | 3 |
| Official performance baseline (`final-performance-baseline`) | 3 |
| Public contract freeze (`contract-freeze`) | 3 |
| Deprecation closure (`deprecation-closure`) | 3 |
| Deterministic output certification (`determinism-certification`) | 3 |
| Operations and maintenance playbooks (`maintenance-playbooks`) | 3 |
| Support and backport policy (`support-policy`) | 3 |
| Debt closure (`debt-closure`) | 3 |
| Stability candidate (`stability-candidate`) | 3 |
| **Total** | **27** |

## Final security review — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `final-security-review-1` Define the public contract and fixtures for final security review | [#2257](https://github.com/velella-sh/mizzen/issues/2257) | `acc-0214-final-security-review-1` | `test/security-review-spec.test.ts` | shipped |
| `final-security-review-2` Review the threat model, sandbox, providers, imports, and dependencies | [#2258](https://github.com/velella-sh/mizzen/issues/2258) | `acc-0214-final-security-review-2` | `test/release-security-0.2.14.test.ts` | shipped |
| `final-security-review-3` Verify final security review from the installed package | [#2259](https://github.com/velella-sh/mizzen/issues/2259) | `acc-0214-final-security-review` | `test/verified-change/final-security-review.test.ts` | shipped |

## Official performance baseline — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `final-performance-baseline-1` Define the public contract and fixtures for the official performance baseline | [#2261](https://github.com/velella-sh/mizzen/issues/2261) | `acc-0214-final-performance-baseline-1` | `test/performance-baseline-spec.test.ts` | shipped |
| `final-performance-baseline-2` Record and gate cold, warm, one-record, memory, search, and gateway baselines | [#2262](https://github.com/velella-sh/mizzen/issues/2262) | `acc-0214-final-performance-baseline-2` | `test/release-performance-0.2.14.test.ts` | shipped |
| `final-performance-baseline-3` Verify the official performance baseline from the installed package | [#2263](https://github.com/velella-sh/mizzen/issues/2263) | `acc-0214-final-performance-baseline` | `test/verified-change/final-performance-baseline.test.ts` | shipped |

## Public contract freeze — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `contract-freeze-1` Define the public contract and fixtures for the public contract freeze | [#2265](https://github.com/velella-sh/mizzen/issues/2265) | `acc-0214-contract-freeze-1` | `test/contract-freeze-spec.test.ts` | shipped |
| `contract-freeze-2` Freeze the API, schema, CLI, theme, agent, and stability contracts | [#2266](https://github.com/velella-sh/mizzen/issues/2266) | `acc-0214-contract-freeze-2` | `test/release-contract-0.2.14.test.ts` | shipped |
| `contract-freeze-3` Verify the public contract freeze from the installed package | [#2267](https://github.com/velella-sh/mizzen/issues/2267) | `acc-0214-contract-freeze` | `test/verified-change/contract-freeze.test.ts` | shipped |

## Deprecation closure — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `deprecation-closure-1` Define the public contract and fixtures for deprecation closure | [#2269](https://github.com/velella-sh/mizzen/issues/2269) | `acc-0214-deprecation-closure-1` | `test/deprecation-closure-spec.test.ts` | shipped |
| `deprecation-closure-2` Close every deprecated path with a replacement, removal release, and migration | [#2270](https://github.com/velella-sh/mizzen/issues/2270) | `acc-0214-deprecation-closure-2` | `test/deprecation-closure-spec.test.ts` | shipped |
| `deprecation-closure-3` Verify deprecation closure from the installed package | [#2271](https://github.com/velella-sh/mizzen/issues/2271) | `acc-0214-deprecation-closure` | `test/verified-change/deprecation-closure.test.ts` | shipped |

## Deterministic output certification — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `determinism-certification-1` Define the public contract and fixtures for deterministic output certification | [#2273](https://github.com/velella-sh/mizzen/issues/2273) | `acc-0214-determinism-certification-1` | `test/determinism-certification-spec.test.ts` | shipped |
| `determinism-certification-2` Certify recorded builds across operating systems, Node versions, locales, and time zones | [#2274](https://github.com/velella-sh/mizzen/issues/2274) | `acc-0214-determinism-certification-2` | `test/determinism-certification-spec.test.ts` | shipped |
| `determinism-certification-3` Verify deterministic output certification from the installed package | [#2275](https://github.com/velella-sh/mizzen/issues/2275) | `acc-0214-determinism-certification` | `test/verified-change/determinism-certification.test.ts` | shipped |

## Operations and maintenance playbooks — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `maintenance-playbooks-1` Define the public contract and fixtures for operations and maintenance playbooks | [#2277](https://github.com/velella-sh/mizzen/issues/2277) | `acc-0214-maintenance-playbooks-1` | `test/maintenance-playbooks-spec.test.ts` | shipped |
| `maintenance-playbooks-2` Publish executable development, regression, performance, incident, and release procedures | [#2278](https://github.com/velella-sh/mizzen/issues/2278) | `acc-0214-maintenance-playbooks-2` | `test/maintenance-playbooks.test.ts` | shipped |
| `maintenance-playbooks-3` Verify operations and maintenance playbooks from the installed package | [#2279](https://github.com/velella-sh/mizzen/issues/2279) | `acc-0214-maintenance-playbooks` | `test/verified-change/maintenance-playbooks.test.ts` | shipped |

## Support and backport policy — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `support-policy-1` Define the public contract and fixtures for the support and backport policy | [#2281](https://github.com/velella-sh/mizzen/issues/2281) | `acc-0214-support-policy-1` | `test/support-policy-spec.test.ts` | shipped |
| `support-policy-2` Publish the supported versions, security backports, Node range, and support period | [#2282](https://github.com/velella-sh/mizzen/issues/2282) | `acc-0214-support-policy-2` | `test/support-policy.test.ts` | shipped |
| `support-policy-3` Verify the support and backport policy from the installed package | [#2283](https://github.com/velella-sh/mizzen/issues/2283) | `acc-0214-support-policy` | `test/verified-change/support-policy.test.ts` | shipped |

## Debt closure — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `debt-closure-1` Define the public contract and fixtures for debt closure or scheduling | [#2285](https://github.com/velella-sh/mizzen/issues/2285) | `acc-0214-debt-closure-1` | `test/debt-closure-spec.test.ts` | shipped |
| `debt-closure-2` Resolve or schedule every remaining shortcut marker with an owner and rationale | [#2286](https://github.com/velella-sh/mizzen/issues/2286) | `acc-0214-debt-closure-2` | `test/debt-closure-spec.test.ts` | shipped |
| `debt-closure-3` Verify debt closure from the installed package | [#2287](https://github.com/velella-sh/mizzen/issues/2287) | `acc-0214-debt-closure` | `test/verified-change/debt-closure.test.ts` | shipped |

## Stability candidate — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `stability-candidate-1` Define the public contract and fixtures for the stability candidate in real operations | [#2289](https://github.com/velella-sh/mizzen/issues/2289) | `acc-0214-stability-candidate-1` | `test/stability-candidate-spec.test.ts` | shipped |
| `stability-candidate-2` Verify a built candidate against its soak report on real sites and continuous builds | [#2290](https://github.com/velella-sh/mizzen/issues/2290) | `acc-0214-stability-candidate-2` | `test/stability-candidate-spec.test.ts` | shipped |
| `stability-candidate-3` Verify the stability candidate from the installed package | [#2291](https://github.com/velella-sh/mizzen/issues/2291) | `acc-0214-stability-candidate` | `test/verified-change/stability-candidate.test.ts` | shipped |
