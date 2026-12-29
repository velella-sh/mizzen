---
title: Upgrade to 0.2.15
description: Upgrade a 0.2.14 site without changing its Markdown, config, URLs, or output, and get faster builds, model loading, search, and outputs.
layout: doc
permalink: /upgrade/
---

# Upgrade to 0.2.15

An existing `0.2.14` docs or data site needs no content migration. `0.2.15` is a performance release for builds, model
loading, search, and outputs. A theme or plugin may opt in to the new rendered HTML hashes and the output `parallel`
flag, which raise the theme contract minor to `1.14`.

If you are coming from `0.2.13` or earlier, read the [0.2.14 upgrade notes](https://github.com/velella-sh/mizzen/blob/v0.2.14/site/upgrade.md) first.

## Update and check

After `0.2.15` is published, update the engine in the site's project:

```sh
npm install --save-dev @velella/mizzen@0.2.15
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Commit `package.json` and `package-lock.json`. Keep your existing theme; Node 24 or later is still required.

The [0.2.14 contract and upgrade guide](https://github.com/velella-sh/mizzen/blob/main/docs/upgrade-0.2.14.md) still
describes the frozen contracts.

## What stays the same

- Existing CLI commands and flags keep their meaning and exit codes.
- Markdown pages, front matter, navigation, and their URLs keep working.
- A site that sets none of the new options writes the same HTML, JSON, and Markdown as before.
- Report formats keep their `version`: a consumer reads the engine revision from `version` in `@velella/mizzen`.

