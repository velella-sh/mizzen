---
title: Upgrade to 0.2.14
description: Upgrade a 0.2.13 site without changing its Markdown, config, URLs, or output, and adopt the contract freeze, deprecation and debt ledgers, security review, performance baseline, deterministic output certification, maintenance playbooks, support policy, and stability candidate check when you need them.
layout: doc
permalink: /upgrade/
---

# Upgrade to 0.2.14

An existing `0.2.13` docs or data site needs no content migration. Every new key, contract, and command in `0.2.14` is
opt-in or internal: keeping your Markdown, `mizzen.yml`, navigation, and theme as they are builds the same pages at the
same URLs. A build still opens no network connection unless you configure one.

If you are coming from `0.2.12` or earlier, read the [0.2.13 upgrade notes](https://github.com/velella-sh/mizzen/blob/v0.2.13/site/upgrade.md) first.

## Update and check

After `0.2.14` is published, update the engine in the site's project:

```sh
npm install --save-dev @velella/mizzen@0.2.14
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Commit `package.json` and `package-lock.json`. Keep your existing theme. Lateen `0.2.8` is the published theme the
compatibility check was run with; the release workflow compares with its pinned Lateen `v0.2.6` checkout. Node 24 or
later is still required.

The [0.2.14 contract and upgrade guide](https://github.com/velella-sh/mizzen/blob/main/docs/upgrade-0.2.14.md) gives
each change with its schema, export, command, or output, and an example.

## What stays the same

- Existing CLI commands and flags keep their meaning and exit codes.
- Markdown pages, front matter, navigation, and their URLs keep working.
- A site that sets none of the new options writes the same HTML, JSON, and Markdown as before.
- Report formats keep their `version`: a consumer reads the engine revision from `version` in `@velella/mizzen`.

## Compatibility evidence

The published baseline is `@velella/mizzen@0.2.13`. `scripts/release-compat.ts` builds the committed compatibility site
with that package and with the candidate tarball and reports URL, effective-configuration, CLI, contract-surface, and
public-output differences in one review report. The committed `fixtures/compat-0.2.13/` records the baseline (`197` files,
`33` canonical links, `2` redirect rules, and `31` sitemap URLs) checked by `test/compat-0.2.13.test.ts`. The release
workflow reruns the comparison on the exact candidate tarball and uploads the report.

The `0.2.14` candidate writes the same public output as `0.2.13` — zero missing, changed, or added files, canonicals,
redirect rules, sitemap URLs, and no effective-configuration difference — and its only reported additions are two CLI
options (`--certify` on `reproduce`, `--soak` on `verify`), five new schemas, one additive field on
`build-report.schema.json`, the version 2 `security-review.schema.json` with its additive `dependency-audit` check, and
55 new contract types. Nothing was removed. The theme contract stays major `1` and minor `12`.

`release/scope.json` records, for each feature of this release, the public acceptance case or test that proves it. The
release workflow runs those cases from the installed tarball and again from the exact npm version.
