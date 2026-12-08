# 0.2.10 compatibility baseline

`baseline.json` records the output of the published `@velella/mizzen@0.2.10` for the compatibility site in
`../compat-0.2.4/site`, built with the fixed test theme in `../compat-0.2/theme`: every public file's SHA-256, each HTML
page's canonical link, the `_redirects` file, and the sitemap URLs.

```sh
node scripts/release-compat.ts --baseline @velella/mizzen@0.2.10 \
  --write-baseline fixtures/compat-0.2.10/baseline.json
```

`test/compat-0.2.10.test.ts` builds the site from this checkout and compares every byte. The release workflow installs
the published `0.2.10` package beside the candidate tarball and compares them live, including the URL surface, the
effective configuration, the CLI inventory and probes (among them the MCP client configuration), the shipped schemas,
and the exported contract names. Do not regenerate a baseline to make a test pass: a reviewed difference gets a reason
here and an entry in `intended.json` first.

## Intended differences in public output

None. The candidate writes the same 197 files, 33 canonical links, two redirect rules, and 31 sitemap URLs as
`0.2.10`, and its effective configuration is identical. A file that changes without an entry in `intended.json` fails
the release comparison.

## Intended differences the report lists

The report also lists additions a site does not use unless it opts in. Every one is additive; nothing was removed or
changed in a way an existing `0.2.10` site can observe.

| Section | Difference | Reason and upgrade path |
| --- | --- | --- |
| Package exports | Same as `0.2.10`. | No subpath was added or removed; `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and `./package.json` resolve as before. |
| CLI options | Added: `--cache-proof` (on `mizzen reproduce`). `mizzen verify` gains `--runtime` on its own usage line, outside the top-level inventory. | The whole-build cache proof and the Node and OS compatibility matrix. Each is a new flag on an existing command; existing options keep their meaning. |
| MCP `--print-config` probe | Same output as `0.2.10`. | The MCP client configuration is unchanged. |
| Schemas | Added: `build-stages.schema.json`, `cache-proof.schema.json`, `content-manifest.schema.json`, `data-iterators.schema.json`, `footprint.schema.json`, `markdown-document.schema.json`, `runtime-matrix.schema.json`, `test-suites.schema.json`. Changed: `config.schema.json`. | Every new schema describes a new artifact. `config.schema.json` gains an `$id` and a `$comment` that name the version 1 contract; its validation behavior, keys, and defaults are unchanged, so a `0.2.10` configuration validates the same way. None removed. |
| Contract types | Added 63 types for the build-stage report, the cache proof, the content manifest, the data iterators, the dependency footprint, the unified Markdown document, the runtime matrix, and the test suites. None removed. | New public contracts behind opt-in commands, diagnostics, and config. The theme contract stays major `1` and minor `12`, so a `0.2.10` theme builds the same pages. |
