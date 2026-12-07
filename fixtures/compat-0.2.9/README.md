# 0.2.9 compatibility baseline

`baseline.json` records the output of the published `@velella/mizzen@0.2.9` for the compatibility site in
`../compat-0.2.4/site`, built with the fixed test theme in `../compat-0.2/theme`: every public file's SHA-256, each HTML
page's canonical link, the `_redirects` file, and the sitemap URLs.

```sh
node scripts/release-compat.ts --baseline @velella/mizzen@0.2.9 \
  --write-baseline fixtures/compat-0.2.9/baseline.json
```

`test/compat-0.2.9.test.ts` builds the site from this checkout and compares every byte. The release workflow installs
the published `0.2.9` package beside the candidate tarball and compares them live, including the URL surface, the
effective configuration, the CLI inventory and probes (among them the MCP client configuration), the shipped schemas,
and the exported contract names. Do not regenerate a baseline to make a test pass: a reviewed difference gets a reason
here and an entry in `intended.json` first.

## Intended differences in public output

None. The candidate writes the same 197 files, 33 canonical links, two redirect rules, and 31 sitemap URLs as
`0.2.9`, and its effective configuration is identical. A file that changes without an entry in `intended.json` fails
the release comparison.

## Intended differences the report lists

The report also lists additions a site does not use unless it opts in. Every one is additive; nothing was removed or
changed in a way an existing `0.2.9` site can observe.

| Section | Difference | Reason and upgrade path |
| --- | --- | --- |
| Package exports | Added: `./producer`, `./consumer`. | The stable SDK entry points, so a clean project imports them by subpath instead of a `dist/` deep import. The four existing subpaths (`@velella/mizzen`, `./contracts`, `./reports`, `./package.json`) resolve byte-for-byte as before. |
| CLI options | Added: `--chain`, `--corpus`, `--proof-card`. | The receipt chain, the real-world corpus, and the migration proof card. Each belongs to a new flag on an existing command; existing options keep their meaning. |
| CLI `--help` probe | The help text changed. | It lists the three new options. The command inventory is unchanged, and the options are only added. |
| MCP `--print-config` probe | Same output as `0.2.9`. | The MCP client configuration is unchanged. |
| Schemas | Added: `cli.schema.json`, `invalidation-plan.schema.json`, `real-world-corpus.schema.json`, `receipt-chain.schema.json`, `starter.schema.json`. | Every new schema describes a new artifact. None removed, none changed. |
| Contract types | Added 56 types for sandbox enforcement, the invalidation plan, the data benchmark, the receipt chain, the starter contract, the real-world corpus, and the docs-truth tables. None removed. | New public contracts behind opt-in commands and config. The theme contract stays major `1` and minor `12`, so a `0.2.9` theme builds the same pages. |
