# Installed-package demo evidence for 0.2.14

The 0.2.14 demo (in the organization repository) has nine stages, one per shipped epic. Each stage below names the
shipped acceptance ids that prove it and the committed test that runs them. The demo repeats these checks against the
exact npm version after publication; the pre-release candidate runs the same tests from the packed tarball, and the CI
summary records the candidate commit, Node version, tarball SHA-256, and one result per acceptance case.

| Demo stage | What the demo shows | Acceptance ids | Committed proof |
| --- | --- | --- | --- |
| 1. Final security review | `mizzen doctor` and `npm audit` review the threat model, sandbox, providers, imports, and dependencies twice with identical results, and the version 2 security report carries the `dependency-audit` check. | `acc-0214-final-security-review` | `test/verified-change/final-security-review.test.ts` |
| 2. Official performance baseline | `node scripts/bench-baseline.ts` checks cold, warm, one-record, memory, search, and gateway baselines against `bench/budget.json` and reports a regression at its key. | `acc-0214-final-performance-baseline` | `test/verified-change/final-performance-baseline.test.ts` |
| 3. Public contract freeze | `mizzen agent schema contract` and the installed API snapshot agree with the 0.2.13 baseline: an addition is compatible and an unannounced removal or version change is refused. | `acc-0214-contract-freeze` | `test/verified-change/contract-freeze.test.ts` |
| 4. Deprecation closure | The 0.2.14 deprecation ledger closes against the stability snapshot and upgrade guide, and a missing record or migration is refused with its JSON Pointer. | `acc-0214-deprecation-closure` | `test/verified-change/deprecation-closure.test.ts` |
| 5. Deterministic output certification | `mizzen reproduce --certify` certifies recorded builds across operating systems, Node versions, locales, and time zones, diverges on a changed output, and refuses a self-inconsistent record. | `acc-0214-determinism-certification` | `test/verified-change/determinism-certification.test.ts` |
| 6. Operations and maintenance playbooks | The five pages under `docs/recipes/playbooks/` pass the version 1 contract, `CONTRIBUTING.md` links each one, and every named `mizzen` command answers `--help`. | `acc-0214-maintenance-playbooks` | `test/verified-change/maintenance-playbooks.test.ts` |
| 7. Support and backport policy | `support/matrix.json` and the rendered `SECURITY.md` block agree with `package.json`, and an invalid or stale policy is refused at its JSON Pointer or line. | `acc-0214-support-policy` | `test/verified-change/support-policy.test.ts` |
| 8. Debt closure | `npm run debt` reviews the 0.2.14 ledger against every `shortcut:` marker and refuses a hidden or missing marker at its source location. | `acc-0214-debt-closure` | `test/verified-change/debt-closure.test.ts` |
| 9. Stability candidate | `mizzen verify <dir> --soak <report>` checks two pinned real sites and their continuous builds twice, refuses a failed scenario or tampered output with exit 1, and refuses an unknown soak field with exit 2. | `acc-0214-stability-candidate` | `test/verified-change/stability-candidate.test.ts` |

## Recording the run

After the maintainer publishes the exact tarball, record in the release epic:

- the candidate commit, Node version, and tarball SHA-256 from the acceptance summary;
- the result of each stage's acceptance ids from the installed `@velella/mizzen@0.2.14` package;
- the demo recording, snapshots, policy files, and receipts for each stage;
- any stage that fails, with its failing case id, so the epic stays open.

`test/demo-evidence-0.2.14.test.ts` checks this table against the committed ledger and test files, so a renamed or
missing proof fails the checkout.
