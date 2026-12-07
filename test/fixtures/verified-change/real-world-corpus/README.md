# Real-world corpus fixture

A baseline of how the shipped importers carry five pinned public documentation sites, and the invalid baselines the
reader must refuse. `mizzen import --corpus <manifest>` reads `baseline.json`, evaluates each snapshot with the importer
it names, and compares the result.

## Provenance

Each snapshot is a small, faithful excerpt of a real public site — the folder layout, configuration file, and page
syntax that the site actually uses — trimmed to a handful of pages so the test suite stays fast. The pages are
reconstructed from the upstream documentation rather than downloaded, because the test suite reads no network. Every
snapshot keeps the upstream structure that decides how the importer classifies a file.

| Folder | Upstream site | What the snapshot keeps |
| --- | --- | --- |
| `nextra/source/` | docs of a Nextra site (`nextra-docs-template`) | `pages/` root, `_meta.json` navigation, MDX pages with `<Tabs>`, `<Steps>`, `<Callout>` |
| `docusaurus/source/` | docusaurus.io | `docusaurus.config.js`, `sidebars.js`, `docs/` with a category, `static/` assets, an `.mdx` page with `<Tabs>` |
| `vitepress/source/` | vitepress.dev | `.vitepress/config.mjs` with `srcDir`, `docs/` pages, a custom container, `docs/public/` |
| `mkdocs/source/` | mkdocs.org (Material theme) | `mkdocs.yml` with `nav`, `docs/` pages, Material admonitions, a `docs/assets/` image |
| `sphinx/source/` | sphinx-doc.org | `conf.py`, reStructuredText pages with a `toctree`, `.. note::`, `.. raw:: html`, `_static/` |

## Baseline

`baseline.json` is the `RealWorldCorpus` the check compares against. Each case records, per importer, the accuracy and
coverage counts the import computed and every finding a person still has to resolve. A contributor regenerates it after
a deliberate change with `mizzen import --corpus baseline.json --out <file>`, reviews the diff, and commits it.

## Invalid baselines

`baseline.json` is the accepted case; each other file changes exactly one thing and must be refused whole with the
`code` and `path` named in `expected.json`:

| Fixture | Change | Expected |
| --- | --- | --- |
| `baseline.unknown-key.json` | Adds `surprise` to the first case | `real-world-corpus.unknown-key` at `/cases/0/surprise` |
| `baseline.version.json` | Sets `version` to `2` | `real-world-corpus.version` at `/version` |
| `baseline.unsorted.json` | Swaps the first two cases | `real-world-corpus.unsorted` at `/cases/1/importer` |
