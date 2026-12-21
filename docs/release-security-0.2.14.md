# Final security review for 0.2.14

Status: complete (`0214-final-security-review`, epic #2256, work items #2257, #2258, #2259). This record names the five
areas the epic asked for, what was reviewed, and the evidence a reader can rerun. The public contract is
[docs/security-review.md](security-review.md); the dependency budget is [docs/dependency-diet.md](dependency-diet.md).

The review holds one rule: a scenario that was skipped, or an input that was missing, is not a success. Each area below
therefore names the command that exercised it, and the result is what that command printed.

## Threat model

The model lives in `src/security/review.ts` and ships as `SecurityReviewReport.threatModel`: five protected assets
(`published-bytes`, `private-content`, `credentials`, `host-filesystem`, `host-network`), four trust boundaries
(`untrusted-content`, `untrusted-provider`, `untrusted-dependency`, `untrusted-command`), and four assumptions that
mark where the guarantees stop.

Version 2 of the contract adds one check, `dependency-audit`, to the `untrusted-dependency` boundary beside
`tarball-files`. The boundary set, the asset set, and the assumptions are unchanged. No boundary was left unguarded.
`redaction` is an engine invariant rather than a guard of one boundary, which is why it is not listed under one.

## Sandbox

Reviewed `src/runtime/sandbox-enforcement.ts`. The filesystem boundary fails closed: a host that cannot confine a run's
writes refuses to run instead of running unconfined, and a probe reports `skipped` with the reason rather than a
boundary that was not obtained. On Linux the network namespace may be unavailable, and the report says so; on macOS the
`sandbox-exec` profile denies writes and the network together. Host reads are documented as allowed. No blocking finding.

## Providers

The provider boundary is exercised in memory: an answer provider that returns text without a citation is refused as
`unsupported-answer`/`unknown`, and the canary text never becomes a published claim. No blocking finding.

## Imports

Reviewed `src/import/generate.ts`. Every mapped destination passes `safeDestination` before anything is written, and an
escaping path is refused as `import.invalid-destination` at the source file, with the destination left empty. The guard
was correct but had no test; `test/import-generate.test.ts` now pins the refusal and that nothing is written beside the
destination. That missing regression test was the one blocking finding, and it is fixed here.

## Dependencies

`npm audit` and `npm pack --dry-run` are the public entry points. At this commit the tree carries no advisory and the
tarball stays within `footprint/budget.json`, so `npm run footprint` reports no finding. The `dependency-audit` check
turns a measured `DependencyFootprintReport` into a security check: it is `not-applicable` when the caller has no
footprint (as in `mizzen doctor`), `passed` inside the budget, and `failed` at `package-lock.json` with the advisories
named when a severity is over its allowance.

## Evidence

| Area | Command | Result |
| --- | --- | --- |
| Threat model, sandbox, providers, imports, dependencies | `node --test test/release-security-0.2.14.test.ts` | 5 tests pass |
| Contract and fixtures | `node --test test/security-review-spec.test.ts` | 11 tests pass |
| Dependency budget | `npm run footprint` | 0 findings |
| Security report through the doctor | `node --test test/security-review-doctor.test.ts` | passes |

`test/verified-change/final-security-review.test.ts` is case `acc-0214-final-security-review`: it packs and installs the
tarball, records its SHA-256, runs `mizzen doctor` and `npm audit` twice from the installed package, and confirms both
are deterministic. The release workflow runs the same case through `scripts/acceptance.ts` as
`acc-0214-final-security-review`.
