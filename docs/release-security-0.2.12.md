# Security and privacy check for 0.2.12

`test/release-security-0.2.12.test.ts` runs the release candidate's defensive checks on the checkout. Each check prints
one result line, so a release run records a result per requirement rather than one aggregate pass.

| Check | What it proves | Result |
| --- | --- | --- |
| Private page and record | A page with `visibility: [staff]` and a collection with `visibility: private` are absent from a public build, and their canary text appears in no output file, including HTML, page JSON, Markdown twins, `llms.txt`, `llms-full.txt`, source map, sitemap, feeds, search index, and the access manifest. | pass |
| Private block | A `:::private` block in a public page is absent from that page's rendered HTML, its Markdown twin, and `llms-full.txt` in a public build. | pass |
| Remote bind | `mizzen mcp --bind 0.0.0.0` without `--credentials` exits 2 with `Refusing to bind`, so an unauthenticated remote gateway never listens. | pass |
| Credential in a receipt | A search sync against a fake host returns a verified receipt whose JSON contains the digest and counts but not the synthetic write credential. | pass |
| Untrusted provider output | A provider answer with no valid citation is refused as `unsupported-answer`/`unknown`, so its text never becomes a published claim. | pass |

The checks use synthetic values (`PRIVATE-CANARY-2120`, `BLOCK-CANARY-2120`, `RECORD-CANARY-2120`,
`synthetic-write-key-2120`) that exist nowhere in the repository, so a hit is a leak and not a fixture match.
Authorization through the gateway, sandbox containment, cross-project isolation, and audit redaction are exercised by
the shipped tests recorded in the 0.2.12 acceptance ledger; this check is the release-level gate over the same public
entry points.

`mizzen doctor` runs the [comprehensive security review](security-review.md) over the site it builds: it scans the
bytes a build just wrote for a credential or this machine's own folder, proves a private page, record, and block stay
out of a public build, probes the host's sandbox boundary, and exercises redaction and the provider boundary — each
failure a stable `security-review.*` code at the file it names. A release records the same report next to this evidence.

Run the release check alone:

```sh
node --test test/release-security-0.2.12.test.ts
```
