# 0.2.11 compatibility baseline

`baseline.json` records the output of the published `@velella/mizzen@0.2.11` for the compatibility site in
`../compat-0.2.4/site`, built with the fixed test theme in `../compat-0.2/theme`: every public file's SHA-256, each HTML
page's canonical link, the `_redirects` file, and the sitemap URLs.

```sh
node scripts/release-compat.ts --baseline @velella/mizzen@0.2.11 \
  --write-baseline fixtures/compat-0.2.11/baseline.json
```

`test/compat-0.2.11.test.ts` builds the site from this checkout and compares every byte. The release workflow installs
the published `0.2.11` package beside the candidate tarball and compares them live, including the URL surface, the
effective configuration, the CLI inventory and probes (among them the MCP client configuration), the shipped schemas,
and the exported contract names. Do not regenerate a baseline to make a test pass: a reviewed difference gets a reason
here and an entry in `intended.json` first.

## Intended differences in public output

None. The candidate writes the same 197 files, 33 canonical links, two redirect rules, and 31 sitemap URLs as `0.2.11`,
and its effective configuration is identical. A file that changes without an entry in `intended.json` fails the release
comparison.

The comparison run against the packed `0.2.12` tarball reported:

```text
@velella/mizzen@0.2.11 vs velella-mizzen-0.2.12.tgz: 0 missing, 0 changed, 0 added, 0 canonical,
redirects same, 0 sitemap; urls 0 page, 0 record; config 0; cli -0/+1 commands; contracts -0/+78 types
```

The published theme run reported `theme @velella/lateen@0.2.8: canonical, base assets, Mermaid, and redirects keep the
base`, with every theme check passing.

## Intended differences the report lists

The report also lists additions a site does not use unless it opts in. Every one is additive; nothing was removed or
changed in a way an existing `0.2.11` site can observe.

| Section | Difference | Reason and upgrade path |
| --- | --- | --- |
| Public output | Same as `0.2.11`: 197 files, 33 canonical links, two redirect rules, 31 sitemap URLs, and the same URL surface. | Every 0.2.12 command, flag, report, and contract is opt-in; a site that sets none of them writes the same bytes. |
| Effective configuration | None. | No configuration key was added, removed, or given a different default. |
| Package exports | Same as `0.2.11`. | The export map is unchanged; `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and `./package.json` resolve as before. |
| CLI commands | Added: `soak`. | The long-running reliability proof. It is a new command; every existing command keeps its meaning and exit codes. |
| CLI options | Added: `--assurance` on `mizzen diff` and `mizzen import`, `--concurrency` and `--cycles` on `mizzen soak`, `--validation` on `mizzen verify`. | The migration assurance record, the soak workload, and the production validation report. Each is a new flag on an existing command; existing options keep their meaning. |
| MCP `--print-config` probe | Same output as `0.2.11`. | The MCP client configuration is unchanged. |
| Schemas | Added: `api-snapshot.schema.json`, `benchmark-ratchet.schema.json`, `docs-acceptance.schema.json`, `maintainability.schema.json`, `migration-assurance.schema.json`, `production-validation.schema.json`, `security-review.schema.json`, `soak.schema.json`. Changed: `change-conformance.schema.json`. | Every new schema describes a new artifact. `change-conformance.schema.json` only widens the `kind` description to name the `chain`, `producer`, and `consumer` kinds; its shape, validation, and required fields are unchanged. None removed. |
| Contract types | Added 78 types for the security review, the benchmark ratchet, the soak report, the API snapshot, the migration assurance record, the documentation acceptance manifest and report, the maintainability report, and the production validation report. None removed. | New public contracts behind opt-in commands, diagnostics, and configuration. The theme contract stays major `1` and minor `12`, so a `0.2.11` theme builds the same pages. |
