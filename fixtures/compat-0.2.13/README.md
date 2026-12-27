# 0.2.13 compatibility baseline

`baseline.json` records the output of the published `@velella/mizzen@0.2.13` for the compatibility site in
`../compat-0.2.4/site`, built with the fixed test theme in `../compat-0.2/theme`: every public file's SHA-256, each HTML
page's canonical link, the `_redirects` file, and the sitemap URLs.

```sh
node scripts/release-compat.ts --baseline @velella/mizzen@0.2.13 \
  --write-baseline fixtures/compat-0.2.13/baseline.json
```

`test/compat-0.2.13.test.ts` builds the site from this checkout and compares every byte. The release workflow installs
the published `0.2.13` package beside the candidate tarball and compares them live, including the URL surface, the
effective configuration, the CLI inventory and probes (among them the MCP client configuration), the shipped schemas,
and the exported contract names. Do not regenerate a baseline to make a test pass: a reviewed difference gets a reason
here and an entry in `intended.json` first.

## Intended differences in public output

None. The candidate writes the same 197 files, 33 canonical links, two redirect rules, and 31 sitemap URLs as `0.2.13`,
and its effective configuration is identical. A file that changes without an entry in `intended.json` fails the release
comparison.

The comparison run against the packed `0.2.14` tarball reported:

```text
@velella/mizzen@0.2.13 vs velella-mizzen-0.2.14.tgz: 0 missing, 0 changed, 0 added, 0 canonical,
redirects same, 0 sitemap; urls 0 page, 0 record; config 0; cli -0/+0 commands; contracts -0/+55 types
```

The published theme run reported `theme @velella/lateen@0.2.8: canonical, base assets, Mermaid, and redirects keep the
base`, with every theme check passing.

## Intended differences the report lists

The report also lists additions a site does not use unless it opts in. Every one is additive; nothing was removed or
changed in a way an existing `0.2.13` site can observe.

| Section | Difference | Reason and upgrade path |
| --- | --- | --- |
| Public output | Same as `0.2.13`: 197 files, 33 canonical links, two redirect rules, 31 sitemap URLs, and the same URL surface. | Every 0.2.14 capability is opt-in or internal; a site that sets none of them writes the same bytes. |
| Effective configuration | None. | No configuration key was added, removed, or given a different default. |
| Package exports | Same as `0.2.13`. | The export map is unchanged; `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and `./package.json` resolve as before. |
| CLI commands | None. | The command surface is unchanged; every existing command keeps its meaning and exit codes. |
| CLI options | Added: `--certify` (`mizzen reproduce`), `--soak` (`mizzen verify`). | The deterministic output certification and the stability candidate check. Each is a new flag on an existing command; existing options keep their meaning. |
| MCP `--print-config` probe | Same output as `0.2.13`. | The MCP client configuration is unchanged. |
| Schemas | Added: `contract-freeze.schema.json`, `debt-ledger.schema.json`, `deprecation-ledger.schema.json`, `maintenance-playbooks.schema.json`, `support-matrix.schema.json`. Changed: `build-report.schema.json` and `security-review.schema.json`. | Every new schema describes a new artifact. `build-report.schema.json` gains the optional `environment.os` field, and `security-review.schema.json` moves to version 2 with the additive `dependency-audit` check. No existing field, requirement, or type was removed. |
| Contract types | Added 55 types for the contract freeze, deprecation ledger, debt ledger, official performance baseline, maintenance playbooks, support policy, and stability candidate. None removed. | New public contracts behind opt-in commands, diagnostics, and checks. The theme contract stays major `1` and minor `12`, so a `0.2.13` theme builds the same pages. |

The `--help` probe output differs because the two new options are listed; the command inventory itself is unchanged.
