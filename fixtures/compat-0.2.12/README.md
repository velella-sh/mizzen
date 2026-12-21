# 0.2.12 compatibility baseline

`baseline.json` records the output of the published `@velella/mizzen@0.2.12` for the compatibility site in
`../compat-0.2.4/site`, built with the fixed test theme in `../compat-0.2/theme`: every public file's SHA-256, each HTML
page's canonical link, the `_redirects` file, and the sitemap URLs.

```sh
node scripts/release-compat.ts --baseline @velella/mizzen@0.2.12 \
  --write-baseline fixtures/compat-0.2.12/baseline.json
```

`test/compat-0.2.12.test.ts` builds the site from this checkout and compares every byte. The release workflow installs
the published `0.2.12` package beside the candidate tarball and compares them live, including the URL surface, the
effective configuration, the CLI inventory and probes (among them the MCP client configuration), the shipped schemas,
and the exported contract names. Do not regenerate a baseline to make a test pass: a reviewed difference gets a reason
here and an entry in `intended.json` first.

## Intended differences in public output

None. The candidate writes the same 197 files, 33 canonical links, two redirect rules, and 31 sitemap URLs as `0.2.12`,
and its effective configuration is identical. A file that changes without an entry in `intended.json` fails the release
comparison.

The comparison run against the packed `0.2.13` tarball reported:

```text
@velella/mizzen@0.2.12 vs velella-mizzen-0.2.13.tgz: 0 missing, 0 changed, 0 added, 0 canonical,
redirects same, 0 sitemap; urls 0 page, 0 record; config 0; cli -0/+1 commands; contracts -0/+81 types
```

The published theme run reported `theme @velella/lateen@0.2.8: canonical, base assets, Mermaid, and redirects keep the
base`, with every theme check passing.

## Intended differences the report lists

The report also lists additions a site does not use unless it opts in. Every one is additive; nothing was removed or
changed in a way an existing `0.2.12` site can observe.

| Section | Difference | Reason and upgrade path |
| --- | --- | --- |
| Public output | Same as `0.2.12`: 197 files, 33 canonical links, two redirect rules, 31 sitemap URLs, and the same URL surface. | Every 0.2.13 command, flag, report, and contract is opt-in; a site that sets none of them writes the same bytes. |
| Effective configuration | None. | No configuration key was added, removed, or given a different default. |
| Package exports | Same as `0.2.12`. | The export map is unchanged; `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and `./package.json` resolve as before. |
| CLI commands | Added: `compat`. | The external consumer compatibility lab. It is a new command; every existing command keeps its meaning and exit codes. |
| CLI options | Added: `--benchmark` (`mizzen mcp`), `--efficiency` (`mizzen import`), `--profile-corpus` (`mizzen build --diagnose`), `--recover` and `--rollback` (`mizzen reproduce`), and `--runs` (`mizzen mcp --benchmark`). | The session benchmark, the importer efficiency report, the profile corpus ceilings, and recovery. Each is a new flag on an existing command; existing options keep their meaning. |
| MCP `--print-config` probe | Same output as `0.2.12`. | The MCP client configuration is unchanged. |
| Schemas | Added: `actionable-report.schema.json`, `build-profile.schema.json`, `external-compatibility-lab.schema.json`, `import-efficiency.schema.json`, `profile-corpus.schema.json`, `recovery-receipt.schema.json`, `recovery.schema.json`, `search-efficiency.schema.json`, `session-benchmark.schema.json`, `upgrade-report.schema.json`. Changed: `invalidation-plan.schema.json`. | Every new schema describes a new artifact. `invalidation-plan.schema.json` gains the optional `dependencies` and `writes` blocks of a warm build; they are absent from a whole-build cache hit, and no existing field, requirement, or type changed. None removed. |
| Contract types | Added 81 types for the build profile and profile corpus, the invalidation `writes` and `dependencies` blocks, the session benchmark, the search efficiency report, the importer efficiency report, the actionable report, recovery, the external compatibility lab, and the upgrade report. None removed. | New public contracts behind opt-in commands, diagnostics, and configuration. The theme contract stays major `1` and minor `12`, so a `0.2.12` theme builds the same pages. |
