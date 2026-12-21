# Installed-package demo evidence for 0.2.13

The 0.2.13 demo (in the organization repository) has nine stages, one per shipped epic. Each stage below names the
shipped acceptance ids that prove it and the committed test that runs them. The demo repeats these checks against the
exact npm version after publication; the pre-release candidate runs the same tests from the packed tarball, and the CI
summary records the candidate commit, Node version, tarball SHA-256, and one result per acceptance case.

| Demo stage | What the demo shows | Acceptance ids | Committed proof |
| --- | --- | --- | --- |
| 1. Real-profile optimization | `mizzen build --diagnose` measures every stage and output, names the three largest costs, and `--profile-corpus` fails a stage over its committed ceiling, with the same profile twice from the installed package. | `acc-0213-real-profile-optimization` | `test/verified-change/real-profile-optimization.test.ts` |
| 2. Incremental builds at scale | A warm build replays unchanged pages' dependencies and links unchanged files; the invalidation plan's `writes` and `dependencies` blocks show the work and the bytes match a clean build. | `acc-0213-large-site-incremental` | `test/verified-change/large-site-incremental.test.ts` |
| 3. MCP and session efficiency | `mizzen mcp --benchmark` prints the versioned session benchmark for startup, snapshot rebuilds, long sessions, and concurrent calls, identically twice. | `acc-0213-gateway-efficiency` | `test/verified-change/session-benchmark.test.ts` |
| 4. Index and sync efficiency | Two clean builds write byte-identical `.mizzen/search-index.json` and `.mizzen/search-efficiency.json`, a third reads the stored index as `previous` and changes nothing, and a repeat sync writes nothing. | `acc-0213-index-efficiency-3` | `test/verified-change/index-efficiency.test.ts` |
| 5. Importer efficiency | `mizzen import <name> <dir> --efficiency` shows one parse and one front-matter split per page, no temporary file, and reads that add up. | `acc-0213-import-efficiency` | `test/verified-change/import-efficiency.test.ts` |
| 6. Actionable observability | `mizzen build --report` and `mizzen trace show` name the bottleneck, the rebuild cause, and the next fix, identically twice, and refuse an unknown field. | `acc-0213-actionable-observability` | `test/verified-change/actionable-observability.test.ts` |
| 7. Recovery without state loss | `mizzen reproduce --recover` quarantines a corrupt cache, a stale lock, half-finished output, and an interrupted migration, and `--rollback <receipt>` restores it without overwriting a changed path. | `acc-0213-recovery-assurance` | `test/verified-change/recovery-assurance.test.ts` |
| 8. External compatibility lab | `mizzen compat <file>` writes the conformance report and compatibility matrix across Mizzen versions, with a stable code and source position for each incompatibility. | `acc-0213-external-compatibility-lab` | `test/verified-change/external-compatibility-lab.test.ts` |
| 9. Low-touch upgrades | `mizzen doctor` reports the upgrade window for a pinned version at the dependency line, needs nothing at the installed version, and fails an unreadable pin at its own line. | `acc-0213-upgrade-simplification` | `test/verified-change/upgrade-report.test.ts` |

## Recording the run

After the maintainer publishes the exact tarball, record in the release epic:

- the candidate commit, Node version, and tarball SHA-256 from the acceptance summary;
- the result of each stage's acceptance ids from the installed `@velella/mizzen@0.2.13` package;
- the demo recording, snapshots, policy files, and receipts for each stage;
- any stage that fails, with its failing case id, so the epic stays open.

`test/demo-evidence-0.2.13.test.ts` checks this table against the committed ledger and test files, so a renamed or
missing proof fails the checkout.
