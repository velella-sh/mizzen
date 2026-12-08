# Published release evidence for 0.2.11

Publishing `0.2.11` is one tag push. The release workflow turns it into the tested tarball, the npm publication, the
post-publish acceptance run, and the GitHub release, and this note records the pieces a release epic cites. A failure in
any of them leaves the release verification open until a passing run exists.

| Record | Where it comes from | What it proves |
| --- | --- | --- |
| Git tag `v0.2.11` | `git push origin v0.2.11` on the release commit | The `release` workflow's `verify` job refuses a tag that is not `v<package.json version>` or is not reachable from `main`. |
| npm publication with provenance | `publish` job: `npm publish ./*.tgz --access public --provenance --tag latest` | The exact tarball `verify` packed and tested is the one npm serves, and its provenance is signed with the job's OIDC identity. |
| Post-publish acceptance | `acceptance-published` job: `npm pack @velella/mizzen@0.2.11`, checks the digest, installs it, runs `scripts/acceptance.ts --release` | The installed `0.2.11` passes the same shipped cases as the candidate, and the digest matches the tested one. |
| GitHub release | `github-release` job: `gh release create v0.2.11`, then `gh attestation verify` and `gh release upload … SHA256SUMS` | The release carries the tested tarball, its checksum, and a build provenance attestation that verifies against `release.yml`. |

## Recording the release-day run

After the tag publishes, record in the epic `#2126`:

- the CI run of the `release` workflow, and the `verify`, `publish`, `acceptance-published`, and `github-release` job
  results;
- the tarball SHA-256 from the `verify` summary and the digest the `acceptance-published` job re-checked;
- the npm provenance page for `@velella/mizzen@0.2.11`, and the `gh attestation verify` output;
- the conformance and acceptance results from the installed package, as recorded in the CI step summary;
- the release-day metrics the roadmap asks for, and the published site's output and documentation.

`test/release-published-0.2.11.test.ts` checks each control above against the committed workflow, so the record cannot
drift from what the release actually runs.
