# Acceptance ledger for 0.2.11

Every one of the 27 product scenarios in the 0.2.11 plan is shipped; none is deferred, so no scenario needs a deferral
reason. The plan has nine epics, each with three issues — a public contract, the implementation, and verification from
the installed package — for 27 rows. Each row names its issue, its stable acceptance id, and the committed test that
exercises it. `npm test` runs every test file below, so a deleted or renamed test fails this checkout. A row whose test
file is missing, or whose acceptance id does not belong to its key, fails `test/acceptance-ledger-0.2.11.test.ts`.

`release/scope.json` records these 27 scenarios with `release: "0.2.11"`, so the release gate in `scripts/acceptance.ts`
runs the shipped ones from the installed tarball and records each result. Six of the scenarios also carry a public CLI
acceptance case (`acc-0211-pipeline-boundaries`, `acc-0211-markdown-document`, `acc-0211-data-iterators`,
`acc-0211-artifact-store`, `acc-0211-cache-proof`, `acc-0211-runtime-matrix`); the rest are proven by their committed
test because the public entry point returns a report the CLI comparison already covers.

| Epic | Scenarios |
| --- | ---: |
| Explicit build stage boundaries (`pipeline-boundaries`) | 3 |
| Unified configuration resolution (`config-core`) | 3 |
| Unified Markdown document (`markdown-unification`) | 3 |
| Lazy data processing (`data-iterators`) | 3 |
| Content-addressed artifact storage (`artifact-store`) | 3 |
| Cache correctness (`cache-proof`) | 3 |
| Test decoupling and runtime (`test-architecture`) | 3 |
| Node and OS compatibility (`runtime-matrix`) | 3 |
| Dependency and package footprint (`dependency-diet`) | 3 |
| **Total** | **27** |

## Explicit build stage boundaries — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `pipeline-boundaries-1` Define the public contract and fixtures | [#2127](https://github.com/velella-sh/mizzen/issues/2127) | `acc-0211-pipeline-boundaries-1` | `test/pipeline-boundaries-spec.test.ts` | shipped |
| `pipeline-boundaries-2` Write each stage's independent inputs and outputs | [#2128](https://github.com/velella-sh/mizzen/issues/2128) | `acc-0211-pipeline-boundaries-2` | `test/pipeline-boundaries-diagnose.test.ts` | shipped |
| `pipeline-boundaries-3` Verify from the installed package | [#2129](https://github.com/velella-sh/mizzen/issues/2129) | `acc-0211-pipeline-boundaries` | `test/verified-change/pipeline-boundaries.test.ts` | shipped |

## Unified configuration resolution — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `config-core-1` Define the public contract and fixtures | [#2130](https://github.com/velella-sh/mizzen/issues/2130) | `acc-0211-config-core-1` | `test/config-core-spec.test.ts` | shipped |
| `config-core-2` Resolve configuration from one schema | [#2131](https://github.com/velella-sh/mizzen/issues/2131) | `acc-0211-config-core-2` | `test/config-core-doctor.test.ts` | shipped |
| `config-core-3` Verify from the installed package | [#2132](https://github.com/velella-sh/mizzen/issues/2132) | `acc-0211-config-core-3` | `test/verified-change/config-core.test.ts` | shipped |

## Unified Markdown document — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `markdown-unification-1` Define the public contract and fixtures | [#2133](https://github.com/velella-sh/mizzen/issues/2133) | `acc-0211-markdown-unification-1` | `test/markdown-document-spec.test.ts` | shipped |
| `markdown-unification-2` Read one document for the twin and the HTML | [#2134](https://github.com/velella-sh/mizzen/issues/2134) | `acc-0211-markdown-unification-2` | `test/markdown-document-twin.test.ts` | shipped |
| `markdown-unification-3` Verify from the installed package | [#2135](https://github.com/velella-sh/mizzen/issues/2135) | `acc-0211-markdown-document` | `test/verified-change/markdown-document.test.ts` | shipped |

## Lazy data processing — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `data-iterators-1` Define the public contract and fixtures | [#2136](https://github.com/velella-sh/mizzen/issues/2136) | `acc-0211-data-iterators-1` | `test/data-iterators-spec.test.ts` | shipped |
| `data-iterators-2` Process records one at a time | [#2137](https://github.com/velella-sh/mizzen/issues/2137) | `acc-0211-data-iterators-2` | `test/data-iterators.test.ts` | shipped |
| `data-iterators-3` Verify from the installed package | [#2138](https://github.com/velella-sh/mizzen/issues/2138) | `acc-0211-data-iterators` | `test/verified-change/data-iterators.test.ts` | shipped |

## Content-addressed artifact storage — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `artifact-store-1` Define the public contract and fixtures | [#2139](https://github.com/velella-sh/mizzen/issues/2139) | `acc-0211-artifact-store-1` | `test/content-manifest-spec.test.ts` | shipped |
| `artifact-store-2` Reuse unchanged artifacts by content | [#2140](https://github.com/velella-sh/mizzen/issues/2140) | `acc-0211-artifact-store-2` | `test/content-manifest-build.test.ts` | shipped |
| `artifact-store-3` Verify from the installed package | [#2141](https://github.com/velella-sh/mizzen/issues/2141) | `acc-0211-artifact-store` | `test/verified-change/artifact-store.test.ts` | shipped |

## Cache correctness — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `cache-proof-1` Define the public contract and fixtures | [#2142](https://github.com/velella-sh/mizzen/issues/2142) | `acc-0211-cache-proof-1` | `test/cache-proof-spec.test.ts` | shipped |
| `cache-proof-2` Prove the cache under every hazard | [#2143](https://github.com/velella-sh/mizzen/issues/2143) | `acc-0211-cache-proof-2` | `test/cache-proof-diagnose.test.ts` | shipped |
| `cache-proof-3` Verify from the installed package | [#2144](https://github.com/velella-sh/mizzen/issues/2144) | `acc-0211-cache-proof` | `test/verified-change/cache-proof.test.ts` | shipped |

## Test decoupling and runtime — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `test-architecture-1` Define the public contract and fixtures | [#2145](https://github.com/velella-sh/mizzen/issues/2145) | `acc-0211-test-architecture-1` | `test/test-suites-spec.test.ts` | shipped |
| `test-architecture-2` Run the tiers independently | [#2146](https://github.com/velella-sh/mizzen/issues/2146) | `acc-0211-test-architecture-2` | `test/test-suites-run.test.ts` | shipped |
| `test-architecture-3` Verify from the installed package | [#2147](https://github.com/velella-sh/mizzen/issues/2147) | `acc-0211-test-architecture-3` | `test/verified-change/test-suites.test.ts` | shipped |

## Node and OS compatibility — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `runtime-matrix-1` Define the public contract and fixtures | [#2148](https://github.com/velella-sh/mizzen/issues/2148) | `acc-0211-runtime-matrix-1` | `test/runtime-matrix-spec.test.ts` | shipped |
| `runtime-matrix-2` Record and compare the matrix; canonicalize NFC | [#2149](https://github.com/velella-sh/mizzen/issues/2149) | `acc-0211-runtime-matrix-2` | `test/cli-verify-runtime.test.ts` | shipped |
| `runtime-matrix-3` Verify from the installed package | [#2150](https://github.com/velella-sh/mizzen/issues/2150) | `acc-0211-runtime-matrix` | `test/verified-change/runtime-matrix.test.ts` | shipped |

## Dependency and package footprint — 3

| Scenario | Issue | Acceptance id | Test | Status |
| --- | --- | --- | --- | --- |
| `dependency-diet-1` Define the public contract and fixtures | [#2151](https://github.com/velella-sh/mizzen/issues/2151) | `acc-0211-dependency-diet-1` | `test/dependency-diet-spec.test.ts` | shipped |
| `dependency-diet-2` Gate the footprint | [#2152](https://github.com/velella-sh/mizzen/issues/2152) | `acc-0211-dependency-diet-2` | `test/dependency-diet-check.test.ts` | shipped |
| `dependency-diet-3` Verify from the installed package | [#2153](https://github.com/velella-sh/mizzen/issues/2153) | `acc-0211-dependency-diet-3` | `test/verified-change/dependency-diet.test.ts` | shipped |
