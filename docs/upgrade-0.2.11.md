# Contract changes and upgrade steps for 0.2.11

`0.2.11` hardens `0.2.10` without adding a format, provider, service, or theme surface. It makes the pipeline observable:
each build stage declares the ports it reads and writes, the site configuration is resolved once from one schema with
positioned errors, a page body is parsed once into one `MarkdownDocument` that the twin, diffs, imports, and edits
share, collections are processed one record at a time, unchanged artifacts are stored once by content and linked, the
whole-build cache proves it restores the reference bytes under every hazard, `npm test` runs in three measured tiers, a
recorded Node and OS matrix plus NFC path canonicalization prove two runtimes write the same bytes, and a committed
footprint budget gates advisories and tarball size. An existing `0.2.10` site needs no content migration: every new
config key, front-matter key, command, and contract is opt-in, and a site that sets none of them writes the same 197
public files, 33 canonical links, two redirect rules, and 31 sitemap URLs as before. That result is recorded in
`fixtures/compat-0.2.10/README.md` and checked by `test/compat-0.2.10.test.ts`.

The package export map is unchanged: `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and
`./package.json` resolve as in `0.2.10`. The theme contract stays major `1` and minor `12`: nothing a theme reads
changed, so a `0.2.10` theme builds the same pages. The build-stage, cache-proof, content-manifest, data-iterator,
dependency-footprint, Markdown-document, runtime-matrix, and test-suite contracts start at version `1`. Each change
below names the public entry point that proves it.

## Update and check

```sh
npm install --save-dev @velella/mizzen@0.2.11
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Keep the theme you have. Lateen `0.2.8` is the published theme the release compares with. Node 24 or later is still
required.

## Explicit build stage boundaries (`pipeline-boundaries`)

- **Public entry:** `mizzen build --diagnose` writes `.mizzen/build-stages.json`, the versioned `BuildStageReport`
  (`BUILD_STAGE_VERSION = 1`, `schema/build-stages.schema.json`).
- **What changed:** a build runs eight stages (config, discover, front matter, Markdown, HTML, site model, render,
  outputs), each declaring the ports it reads and writes. A stage depends on the previous stage's output and never on a
  value that stage happened to read from disk; a hidden dependency shows up as a port no other stage declares.
- **Migration:** none. Without `--diagnose` the build writes no report; a build that names no custom stage behaves as in
  `0.2.10`.
- **Example:**

```sh
npx mizzen build . --out dist --diagnose
```

## Unified configuration resolution (`config-core`)

- **Public entry:** `schema/config.schema.json`, `mizzen doctor`, and the `CONFIG_CONTRACT_VERSION = 1` types.
- **What changed:** validation, defaults, and resolution share one schema, and every config error names its exact line
  and column — including keys that contain `/` or `~`. The config stage produces one resolved value the model reads
  instead of loading `mizzen.yml` again.
- **Migration:** none. A configuration that the `0.2.10` build accepted resolves the same way; an invalid key now fails
  with a positioned `config.*` code instead of a guessed default.
- **Example:**

```sh
npx mizzen doctor . --format json
```

## Unified Markdown document (`markdown-unification`)

- **Public entry:** `MARKDOWN_DOCUMENT_VERSION = 1`, the `MarkdownDocument` types, and
  `schema/markdown-document.schema.json`, read from `@velella/mizzen/contracts`.
- **What changed:** a page body is parsed once into a `MarkdownDocument` — the body, every top-level block with its id,
  exact source span, Markdown, and a fingerprint of its normalized source. Rendering, the Markdown twin, diffs,
  imports, and heading edits read the same blocks, so a fresh parse's block ids match `Page.blocks`, the HTML's
  `data-block` attributes, and `blocks.lock.json`. An edit keeps a heading's declared `{#id}`.
- **Migration:** none. The rendered HTML and twin bytes are unchanged; only the parse is shared.
- **Example:**

```ts
import type { MarkdownDocument, MarkdownBlock } from "@velella/mizzen/contracts";
```

## Lazy data processing (`data-iterators`)

- **Public entry:** `mizzen data transform --json` reports each collection's read kind and each step's mode under
  `iterators`, with `DATA_ITERATOR_VERSION = 1` and `schema/data-iterators.schema.json`.
- **What changed:** a transformation step maps one record, a `filter` and a `dedupe` keep only a working array and a key
  set, and an aggregation folds each record into one accumulator per group instead of collecting the rows it
  summarized. Peak memory no longer grows with the size of a summary; the output is byte-identical.
- **Migration:** none. The transformed records and the rendered pages are the same; only the work and memory to produce
  them changed.
- **Example:**

```sh
npx mizzen data transform . --json
```

## Content-addressed artifact storage (`artifact-store`)

- **Public entry:** `CONTENT_MANIFEST_VERSION = 1`, `schema/content-manifest.schema.json`, `BuildResult.contents`, and
  `.mizzen/contents.json` written by `mizzen build --diagnose`.
- **What changed:** the whole-build cache keeps each file's bytes once in a content-addressed store under
  `.mizzen/cache/artifacts/`, keyed by the SHA-256 of the bytes. A file whose content is already in the store is not
  written again; a restored file is linked, not copied.
- **Migration:** none. A build with no cache is a cold build that writes the same bytes; the store is internal to the
  cache folder.
- **Example:**

```sh
npx mizzen build . --out dist --diagnose
```

## Cache correctness (`cache-proof`)

- **Public entry:** `mizzen reproduce --cache-proof` writes `.mizzen/cache-proof.json`, the versioned
  `CacheProofReport` (`CACHE_PROOF_VERSION = 1`, `schema/cache-proof.schema.json`).
- **What changed:** the command builds a site, records the finished output through the same `writeCache` a later build
  uses, and restores it through the same `restoreCache`, under every hazard a real cache meets — fuzzed bytes, an
  injected crash, concurrent runs, symlinks, and a corrupt or foreign entry. A hazard that would publish anything else
  is `failed`, and the CLI exits `1` on it.
- **Migration:** none. The proof is a diagnostic command; a plain build is unaffected.
- **Example:**

```sh
npx mizzen reproduce dist --cache-proof
```

## Test decoupling and runtime (`test-architecture`)

- **Public entry:** `npm test` and `.mizzen/test-suites.json`, the versioned `TestSuiteReport`
  (`TEST_SUITES_VERSION = 1`, `schema/test-suites.schema.json`).
- **What changed:** the suite runs in three independent tiers — unit, contract, and package — each as its own
  invocation with a measured duration. A failing test is reported once with `test-suite.failed` and the source position
  the runner recorded, and `node scripts/test.ts <tier>` runs one tier.
- **Migration:** none. `npm test` still runs the whole suite; the report is written beside the checkout.
- **Example:**

```sh
node scripts/test.ts unit
```

## Node and OS compatibility (`runtime-matrix`)

- **Public entry:** `mizzen verify <dir> --runtime <file>`, with `RUNTIME_MATRIX_VERSION = 1` and
  `schema/runtime-matrix.schema.json`.
- **What changed:** the matrix records the whole-build hash and every written path with its code-point length and
  normalization form, and a run compares against it, so Node 24 and 26 on Linux, macOS, and Windows prove they wrote the
  same bytes. Source paths are canonicalized to Unicode NFC before they become an output name, URL, source position, or
  build hash, with the on-disk name kept for reads.
- **Migration:** none. A checkout that stores a name composed or decomposed writes the same bytes either way; the
  recorded matrix is opt-in.
- **Example:**

```sh
npx mizzen verify dist --runtime matrix.json
```

## Dependency and package footprint (`dependency-diet`)

- **Public entry:** `npm run footprint` and the committed `footprint/budget.json`, read through the versioned
  `DependencyFootprint` (`DEPENDENCY_FOOTPRINT_VERSION = 1`, `schema/footprint.schema.json`).
- **What changed:** the gate runs `npm audit` and `npm pack --dry-run`, rolls both into one report, and fails on a
  finding with a stable code — an advisory above its allowance, a tarball over its file, packed, or unpacked limit, a
  required entry missing, or a file that leaked into the package.
- **Migration:** none for a site. A contributor running `npm run footprint` gets the gate; the budget carries headroom
  over the measured `0.2.11` tarball, so it guards a regression rather than ordinary growth.
- **Example:**

```sh
npm run footprint
```
