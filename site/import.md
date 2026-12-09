---
title: Import external docs
description: The locked bundle that Notion, Confluence, GitBook, and ReadMe exports use, and how an import reports unsupported content and conservative visibility.
layout: doc
permalink: /import/
---

# Import external docs

`mizzen import <format> <dir>` reads a locked export named by a `bundle.json` manifest. The four external formats are
`notion`, `confluence`, `gitbook`, and `readme`; `plain`, `mdx`, `mkdocs`, `sphinx`, `starlight`, `docusaurus`, `vitepress`, `readthedocs`, `hugo`, `jekyll`, `nextra`, `docsify`, and `jupyter` read a source project instead. An import reads only the folder, never the
network, and writes nothing unless `--out` names an
empty folder outside the source.

For source projects using the [safe MDX subset](./safe-mdx.md), `mizzen import mdx <dir>` previews the migration and keeps approved pages as `.mdx`.

For saved Jupyter notebooks, run `mizzen import jupyter <dir>` to preview the conversion, or add `--out <dir>`
to generate a project. The importer reads nbformat 4 files, renders saved code and text without a kernel,
and extracts raster images. It reports unsupported or invalid stored output at its location in the notebook.

## The bundle

A bundle is one folder holding `bundle.json` beside the pinned page and asset files:

```text
handbook/
  bundle.json
  Guide/Intro.md
  assets/diagram.svg
```

`bundle.json` is the whole input. It names every page, block, asset, link, permission, redirect, variant, and API
operation, plus the SHA-256 of every page and asset file. The importer refuses a missing manifest, a file whose hash
does not match, a file the manifest does not declare, a path that leaves the bundle, or a format other than the one the
command names.

```json
{
  "version": 1,
  "format": "notion",
  "title": "Handbook",
  "url": "https://docs.example.com",
  "permissions": { "visibility": "public" },
  "pages": [
    {
      "path": "Guide/Intro.md",
      "title": "Intro",
      "destination": "guide/intro.md",
      "parent": "Guide",
      "permissions": { "visibility": ["staff"] },
      "blocks": [{ "line": 7, "type": "synced_block", "supported": false, "note": "copy the synced notes" }]
    }
  ],
  "assets": [{ "path": "assets/diagram.svg", "kind": "image" }],
  "links": [{ "from": "Guide/Intro.md", "to": "Guide/Setup.md", "anchor": "install" }],
  "redirects": [{ "from": "/legacy/intro/", "to": "Guide/Intro.md" }],
  "hashes": { "Guide/Intro.md": "…", "assets/diagram.svg": "…" }
}
```

| Field | Meaning |
| --- | --- |
| `format` | `notion`, `confluence`, `gitbook`, or `readme`; it must equal the importer's name. |
| `permissions` | The default visibility for pages and assets that declare none. |
| `pages[].path` | The pinned Markdown file, relative to the bundle root. |
| `pages[].blocks` | The source blocks; a block with `"supported": false` is reported at its line. |
| `assets[].path` | A pinned file copied under `assets/<digest>-<name>`. |
| `variants` | Source variants; each is reported because Mizzen imports its pages once. |
| `operations` | API operations; an operation with `"present": false` is counted as missing. |
| `hashes` | A lowercase SHA-256 for every page and asset file. |

## Output and report

The import writes the generated pages, the copied assets, `mizzen.yml`, and `_data/navigation.yml` when the source
declares a hierarchy. A page's title and visibility become front matter: `public`, `private`, or the audience list.
A permission value the exporter cannot express is never made public; the page stays `private` and the report names it.
Every unsupported block, unresolved macro, source variant, missing operation, restricted asset, unresolved link, and
broken anchor stays in the accuracy report at its file and line, so an unresolved item is never counted as a full
success. The report prints the page, block, link, and asset totals on both sides of the migration and exits `1` on an
error, or while a manual item has no recorded decision under `--fail-on-manual`.

See the [command line](/cli/) for `--out`, `--fail-on-manual`, and `--allow`.

## Prove a migration, check the real-world corpus, and measure an import

Three flags ride on `mizzen import`:

- `mizzen import <name> <dir> --proof-card <file>` writes the public migration proof card: one canonical JSON document
  recording how many files and blocks arrived full, approximately, or manually, what each measure carried before and
  after, and every manual item a person still has to resolve. It is built from the same accuracy and coverage reports the
  preview prints, so the card cannot disagree with the preview. An existing file is never overwritten. See
  [Shareable migration proof card](https://github.com/velella-sh/mizzen/blob/main/docs/verified-change/migration-proof-card.md).
- `mizzen import --corpus <manifest>` evaluates a set of pinned public documentation sites with the importers the baseline
  names, and compares the result with the recorded baseline. A case that carries less of a site than the baseline says,
  a common error that reappears, or a case that cannot run exits `1`; `--out <file>` writes the observed corpus so a
  contributor can review and commit it. The check reads no network: the snapshots are checked in. See
  [Real-world corpus](https://github.com/velella-sh/mizzen/blob/main/docs/verified-change/real-world-corpus.md).
- `mizzen import <name> <dir> --efficiency` prints one versioned report of what the import spent: the content pages it
  carried, the Markdown parses and front-matter splits the shared stage ran, the source reads with how many went to disk
  and how many the byte cache served, the temporary files it created outside the destination, and what one parse per page
  and the cache saved. Each page is parsed once and its front matter is split once, and a file is read from disk at most
  once, so the report is deterministic for the same source. It writes nothing. See
  [Import efficiency](https://github.com/velella-sh/mizzen/blob/main/docs/verified-change/import-efficiency.md).

```sh
mizzen import plain docs --proof-card proof-card.json
mizzen import --corpus test/fixtures/verified-change/real-world-corpus/baseline.json
mizzen import plain docs --efficiency
```
