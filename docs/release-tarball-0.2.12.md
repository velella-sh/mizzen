# Publication tarball evidence for 0.2.12

The release workflow packs one tarball from the release commit, runs the tests and type check on that commit, installs
that exact tarball in a clean project, and runs every shipped acceptance case through the installed CLI and MCP. The
publish job downloads the same artifact and verifies its `SHA256SUMS` before `npm publish`, so the bytes tested are the
bytes published.

The acceptance summary records the candidate, the running Node version, the tarball digest, and a pass or fail row per
case. `scripts/acceptance.ts` refuses a `--release` run without `--candidate`, `--digest`, and `--tarball`, refuses a
digest that does not match the tarball, and refuses a scope version that differs from `package.json`;
`test/release-acceptance.test.ts` proves each refusal.

| Field | Where it comes from | Checked |
| --- | --- | --- |
| Candidate commit | `--candidate` (the release commit SHA) | Refused unless it is a 7–40 character hexadecimal SHA. |
| Node version | `process.version` in the acceptance run | Written next to the candidate and digest in the CI summary. |
| Tarball SHA-256 | `--digest`, re-hashed from `--tarball` | Refused when the two differ. |
| Case outcomes | Each shipped feature's public acceptance case | A failed, missing, unknown, or unrun case fails the run. |

The 0.2.12 plan has 27 product scenarios across nine epics; six of them ship a public CLI acceptance case
(`acc-0212-security-review`, `acc-0212-soak-reliability`, `acc-0212-migration-assurance`, `acc-0212-docs-acceptance`,
`acc-0212-independent-conformance`, `acc-0212-production-proof`). The other 21 scenarios are proven by their committed
test, recorded in `docs/acceptance-ledger-0.2.12.md`; the release gate still validates every scope row and checks that
each named test file exists before it runs a case.

Run the gate against an installed binary:

```sh
node scripts/acceptance.ts --mizzen node_modules/.bin/mizzen \
  --release --candidate "$GITHUB_SHA" --digest "$DIGEST" --tarball "$TARBALL" --summary "$GITHUB_STEP_SUMMARY"
```
