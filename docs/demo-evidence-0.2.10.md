# Installed-package demo evidence for 0.2.10

The 0.2.10 demo (in the organization repository) has nine stages, one per shipped epic. Each stage below names the
shipped acceptance ids that prove it and the committed test that runs them. The demo repeats these checks against the
exact npm version after publication; the pre-release candidate runs the same tests from the packed tarball, and the CI
summary records the candidate commit, Node version, tarball SHA-256, and one result per acceptance case.

| Demo stage | What the demo shows | Acceptance ids | Committed proof |
| --- | --- | --- | --- |
| 1. Sandbox enforcement | A run confines its writes and closes its network before the command starts, writes the same receipt on two installed runs, and refuses a host that cannot apply the boundary. | `acc-0210-sandbox-enforcement-3` | `test/verified-change/sandbox-enforcement.test.ts` |
| 2. Incremental outputs | A cold build writes a complete plan, one edit writes a narrow plan, an unchanged build rebuilds nothing, and the warm build's bytes equal a clean build's. | `acc-0210-incremental-outputs` | `test/verified-change/incremental-outputs.test.ts` |
| 3. Memory at scale | A generated data site builds to byte-identical output on two runs while peak memory stays within the fixed budget, and the benchmark reader refuses an unknown key. | `acc-0210-streaming-scale-3` | `test/verified-change/streaming-scale.test.ts` |
| 4. Public SDK | A clean project imports `@velella/mizzen/producer` and `/consumer` by subpath, builds, verifies, and decides twice for byte-identical results, and refuses an unknown field at its position. | `acc-0210-public-sdk` | `test/verified-change/public-sdk.test.ts` |
| 5. One CLI registry | `mizzen --help` and `mizzen agent schema cli` render the same registry twice with byte-identical output, and an unknown command or option exits `2`. | `acc-0210-cli-foundation-3` | `test/verified-change/cli-foundation.test.ts` |
| 6. Receipt chain | `mizzen conformance` and `mizzen trace replay --chain` verify a chain against the trace that recorded the run, and a tampered chain fails with a stable code. | `acc-0210-receipt-chain` | `test/verified-change/receipt-chain.test.ts` |
| 7. Docs truth | `mizzen check site` passes the generated tables twice with byte-identical output, and a stale table fails at its header line. | `acc-0210-docs-truth-3` | `test/verified-change/docs-truth.test.ts` |
| 8. Getting started | The basic site, the data-driven site, and the verified change start from `mizzen init --starter` and each runs twice with the same bytes. | `acc-0210-adoption-recipes` | `test/verified-change/adoption-recipes.test.ts` |
| 9. Real-world corpus | `mizzen import --corpus` and `--proof-card` reproduce the committed baseline twice from a clean project, and a tampered baseline is refused. | `acc-0210-real-world-corpus-3` | `test/verified-change/real-world-corpus.test.ts` |

## Recording the run

After the maintainer publishes the exact tarball, record in the release epic:

- the candidate commit, Node version, and tarball SHA-256 from the acceptance summary;
- the result of each stage's acceptance ids from the installed `@velella/mizzen@0.2.10` package;
- the demo recording, snapshots, policy files, and receipts for each stage;
- any stage that fails, with its failing case id, so the epic stays open.

`test/demo-evidence-0.2.10.test.ts` checks this table against the committed ledger and test files, so a renamed or
missing proof fails the checkout.
