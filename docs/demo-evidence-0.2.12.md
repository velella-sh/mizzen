# Installed-package demo evidence for 0.2.12

The 0.2.12 demo (in the organization repository) has nine stages, one per shipped epic. Each stage below names the
shipped acceptance ids that prove it and the committed test that runs them. The demo repeats these checks against the
exact npm version after publication; the pre-release candidate runs the same tests from the packed tarball, and the CI
summary records the candidate commit, Node version, tarball SHA-256, and one result per acceptance case.

| Demo stage | What the demo shows | Acceptance ids | Committed proof |
| --- | --- | --- | --- |
| 1. Security review | `mizzen doctor` runs the comprehensive security review and fails at the file that carries a credential, a machine path, or a private page, record, or block. | `acc-0212-security-review` | `test/verified-change/security-review.test.ts` |
| 2. Performance ratchet | `scripts/bench-data.ts --check` passes the committed budget and refuses a loosened one at its key, and `--write-ratchet` tightens the ceiling after a faster build. | `acc-0212-performance-ratchet-3` | `test/verified-change/performance-ratchet.test.ts` |
| 3. Long-running reliability | `mizzen soak` repeats a build, a watch session, concurrent gateway calls, and a crash recovery, reproduces the reference bytes twice, and leaves no state, process, or resource behind. | `acc-0212-soak-reliability` | `test/verified-change/soak-reliability.test.ts` |
| 4. API stability | Two snapshots of one package are byte-identical, and a compatibility check refuses an unannounced removal or signature change at the baseline entry that broke the promise. | `acc-0212-api-freeze-3` | `test/verified-change/api-snapshot.test.ts` |
| 5. Independent conformance | `mizzen conformance` judges the `producer` and `consumer` cases with an independent implementation and fails on a disagreement with the engine. | `acc-0212-independent-conformance` | `test/verified-change/independent-conformance.test.ts` |
| 6. Lossless migration | `mizzen diff --assurance` and `mizzen import --assurance` write the same lossless record twice, and a dropped page fails it. | `acc-0212-migration-assurance` | `test/verified-change/migration-assurance.test.ts` |
| 7. Documentation acceptance | `mizzen check site` passes a guide whose commands are proved, fails a broken block at its own line, and treats a manifest with no report as `info`. | `acc-0212-docs-acceptance` | `test/verified-change/docs-acceptance.test.ts` |
| 8. Maintainability gates | The shipped `dist/gates/run.js` decides the four gates from a tree and its budget twice with byte-identical reports, and each broken rule exits `1` with its code and line. | `acc-0212-maintenance-gates-3` | `test/verified-change/maintainability.test.ts` |
| 9. Production validation | `mizzen verify --validation` reproduces a pinned report over real sites twice with identical bytes and refuses a tampered report with a stable code. | `acc-0212-production-proof` | `test/verified-change/production-proof.test.ts` |

## Recording the run

After the maintainer publishes the exact tarball, record in the release epic:

- the candidate commit, Node version, and tarball SHA-256 from the acceptance summary;
- the result of each stage's acceptance ids from the installed `@velella/mizzen@0.2.12` package;
- the demo recording, snapshots, policy files, and receipts for each stage;
- any stage that fails, with its failing case id, so the epic stays open.

`test/demo-evidence-0.2.12.test.ts` checks this table against the committed ledger and test files, so a renamed or
missing proof fails the checkout.
