# Installed-package demo evidence for 0.2.11

The 0.2.11 demo (in the organization repository) has nine stages, one per shipped epic. Each stage below names the
shipped acceptance ids that prove it and the committed test that runs them. The demo repeats these checks against the
exact npm version after publication; the pre-release candidate runs the same tests from the packed tarball, and the CI
summary records the candidate commit, Node version, tarball SHA-256, and one result per acceptance case.

| Demo stage | What the demo shows | Acceptance ids | Committed proof |
| --- | --- | --- | --- |
| 1. Build stage boundaries | `mizzen build --diagnose` writes a complete `BuildStageReport`, and a hidden dependency shows up as a port no other stage declares. | `acc-0211-pipeline-boundaries` | `test/verified-change/pipeline-boundaries.test.ts` |
| 2. Config resolution | `mizzen doctor` resolves the config once from one schema and reports an invalid key at its exact line and column, including keys with `/` or `~`. | `acc-0211-config-core-3` | `test/verified-change/config-core.test.ts` |
| 3. Markdown document | The twin, the HTML, and `blocks.lock.json` name the same blocks, and two clean runs write the same bytes. | `acc-0211-markdown-document` | `test/verified-change/markdown-document.test.ts` |
| 4. Lazy data processing | `mizzen data transform --json` reports each collection's read kind and each step's mode deterministically, an NDJSON collection is read line by line, and an aggregate blocks on one accumulator per group. | `acc-0211-data-iterators` | `test/verified-change/data-iterators.test.ts` |
| 5. Artifact store | Two builds of one site agree on their files, the second reuses every blob and links every file, and `BuildResult.contents` records the manifest. | `acc-0211-artifact-store` | `test/verified-change/artifact-store.test.ts` |
| 6. Cache proof | `mizzen reproduce --cache-proof` restores the reference bytes under every hazard twice, and a hazard that would publish anything else exits `1`. | `acc-0211-cache-proof` | `test/verified-change/cache-proof.test.ts` |
| 7. Test suites | The shipped `dist/testing/run.js` runs the unit, contract, and package split twice, both reports agree but for the measured milliseconds, and a failing package test lands on its tier. | `acc-0211-test-architecture-3` | `test/verified-change/test-suites.test.ts` |
| 8. Runtime matrix | `mizzen verify --runtime` records the matrix twice with byte-identical output and compares a run against it, so Node 24 and 26 on every OS prove they wrote the same bytes. | `acc-0211-runtime-matrix` | `test/verified-change/runtime-matrix.test.ts` |
| 9. Dependency footprint | `mizzen` packs one tarball, runs `npm audit` and `npm pack --dry-run` twice for byte-identical reports, and confirms no DOMPurify advisory and a footprint within the committed budget. | `acc-0211-dependency-diet-3` | `test/verified-change/dependency-diet.test.ts` |

## Recording the run

After the maintainer publishes the exact tarball, record in the release epic:

- the candidate commit, Node version, and tarball SHA-256 from the acceptance summary;
- the result of each stage's acceptance ids from the installed `@velella/mizzen@0.2.11` package;
- the demo recording, snapshots, policy files, and receipts for each stage;
- any stage that fails, with its failing case id, so the epic stays open.

`test/demo-evidence-0.2.11.test.ts` checks this table against the committed ledger and test files, so a renamed or
missing proof fails the checkout.
