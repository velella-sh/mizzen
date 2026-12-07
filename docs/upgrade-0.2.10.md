# Contract changes and upgrade steps for 0.2.10

`0.2.10` hardens `0.2.9` without adding a format, provider, service, or theme surface. It adds sandbox enforcement, an
invalidation plan for incremental builds, bounded-memory processing at scale, stable `producer` and `consumer` SDK
subpaths, one CLI registry, the change-to-publish receipt chain, generated documentation tables, three
getting-started workflows, and a real-world import corpus. An existing `0.2.9` site needs no content migration: every
new config key, front-matter key, command, and contract is opt-in, and a site that sets none of them writes the same
197 public files, 33 canonical links, two redirect rules, and 31 sitemap URLs as before. That result is recorded in
`fixtures/compat-0.2.9/README.md` and checked by `test/compat-0.2.9.test.ts`.

The package export map only gains two subpaths (`./producer` and `./consumer`); `@velella/mizzen`, `./contracts`,
`./reports`, and `./package.json` resolve as before. The theme contract stays major `1` and minor `12`: nothing a theme
reads changed, so a `0.2.9` theme builds the same pages. The sandbox enforcement, invalidation plan, data benchmark,
receipt chain, starter, real-world corpus, and docs-truth contracts start at version `1`. Each change below names the
public entry point that proves it.

## Update and check

```sh
npm install --save-dev @velella/mizzen@0.2.10
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Keep the theme you have. Lateen `0.2.8` is the published theme the release compares with. Node 24 or later is still
required.

## Sandbox enforcement (`sandbox-enforcement`)

- **Public entry:** `mizzen examples embeds run` and `SandboxReceipt` in `@velella/mizzen/contracts`, with
  `SANDBOX_ENFORCEMENT_VERSION = 1`.
- **What changed:** before a command starts, an operating-system control confines its writes to the run's folders and
  closes its network. A receipt that names the control proves the boundary was applied; a host that cannot apply it
  refuses the run instead of recording an unconfined result.
- **Migration:** none. A run that names no enforcement profile behaves as in `0.2.9`; a host without support refuses
  the run rather than silently dropping the boundary.
- **Example:**

```sh
npx mizzen examples embeds run docs/examples/hello --theme ./theme
```

## Incremental outputs (`incremental-outputs`)

- **Public entry:** `mizzen build --diagnose` writes `.mizzen/invalidation-plan.json`, the versioned
  `InvalidationPlan` (`INVALIDATION_PLAN_VERSION = 1`).
- **What changed:** a warm build reuses the pages whose inputs did not change and writes only the affected outputs; the
  plan names every rebuilt output and the shortest causal chain to each changed input. A warm build's bytes equal a
  clean build's, so `mizzen verify` sees no difference.
- **Migration:** none. Without `--diagnose` the build writes no plan, and a build with no cache is a cold build.
- **Example:**

```sh
npx mizzen build . --out dist --diagnose
```

## Memory-efficient processing at scale (`streaming-scale`)

- **Public entry:** `scripts/bench-data.ts` and its stage report, read through the versioned contract
  (`DATA_BENCHMARK_VERSION = 1`).
- **What changed:** the `related` output keeps each page's five best relations instead of every pair, and a record page
  looks its source record up by id through an index instead of scanning the collection. Peak memory no longer grows with
  the square of the page count, and the output is byte-identical. A 50,000-record benchmark joins the 1,000 and 10,000
  ones.
- **Migration:** none. The output bytes are unchanged; only the work and memory to produce them changed.
- **Example:**

```sh
node scripts/bench-data.ts --records 10000
```

## Public SDK entry points (`public-sdk`)

- **Public entry:** `@velella/mizzen/producer` and `@velella/mizzen/consumer`, which re-export the engine's producer,
  consumer, evidence, and permissions modules. Neither requires a `dist/` deep import.
- **What changed:** the two subpaths are the stable name for functions an external generator and an external consumer
  already call. The producer and consumer now refuse an unknown input field at its JSON Pointer with the contract's own
  `unknown-key` code instead of silently dropping it.
- **Migration:** a project that imported a `dist/` path by hand should import the subpath instead. A consumer that
  relied on an unknown field being dropped now gets a positioned refusal; remove the field.
- **Example:**

```js
import { createChangeEnvelope } from "@velella/mizzen/producer";
import { readKnowledgeBundle } from "@velella/mizzen/consumer";
```

## One CLI registry (`cli-foundation`)

- **Public entry:** `mizzen --help` and `mizzen agent schema cli`, both rendered from one shared registry that also
  gates the parser.
- **What changed:** the help text, the schema document, and parser behavior cannot drift. The help bytes are pinned by a
  checked-in fixture, and `schema/cli.schema.json` describes the surface document. An unknown command or option is
  refused with exit `2`.
- **Migration:** none. The commands, options, JSON diagnostics, and exit codes are the same as `0.2.9`; only the help
  text is now generated from the registry.
- **Example:**

```sh
npx mizzen agent schema cli | head
```

## The receipt chain (`receipt-chain`)

- **Public entry:** `RECEIPT_CHAIN_VERSION = 1`, the `ReceiptChain` types, and the closed
  `schema/receipt-chain.schema.json`. `mizzen conformance` runs a `chain` case kind, and
  `mizzen trace replay --chain <chain.json>` verifies a chain against the trace that recorded the run.
- **What changed:** a chain links a `ChangeEnvelope` to the checks that ran against it, the approval, and the publish
  proposal by derived SHA-256 ids. An unknown field, a version other than `1`, or a tampered link is refused with a
  stable `receipt-chain.*` code and the JSON Pointer to the value.
- **Migration:** none. A project that does not build a chain is unaffected, and the chain's `change` is the same
  `ChangeEnvelope` a `0.2.9` consumer already reads.
- **Example:**

```sh
npx mizzen trace replay --chain changes/chain.json trace.json
```

## Generated documentation tables (`docs-truth`)

- **Public entry:** `mizzen check site` and the generated `version` and `theme-contract` tables
  (`DOCS_TRUTH_VERSION = 1`).
- **What changed:** the tables are generated from code instead of edited by hand. `mizzen check site` reports
  `docs-truth.stale-table`, `docs-truth.unknown-table`, and `docs-truth.unclosed-table` at their source line, and
  `node scripts/docs-truth.ts --write` regenerates them.
- **Migration:** a page that carries the generated markers is rewritten once by `node scripts/docs-truth.ts --write`. A
  page without the markers is unaffected.
- **Example:**

```sh
node scripts/docs-truth.ts --write
```

## Three getting-started workflows (`adoption-recipes`)

- **Public entry:** `mizzen init --starter <name> <dir>` copies a theme starter, and the version 1 `starter.json`
  contract (`STARTER_CONTRACT_VERSION = 1`, `schema/starter.schema.json`). The recipes live under `docs/recipes/`.
- **What changed:** `starter.json` is closed: an unknown key, a wrong type, a version other than `1`, or a malformed
  optional language is refused with a stable `starter.*` code and its source position.
- **Migration:** none. A theme with no `starters/` folder, or a starter without `starter.json`, behaves as before.
- **Example:**

```sh
npx mizzen init --list
npx mizzen init --starter docs my-docs
```

## Real-world import corpus (`real-world-corpus`)

- **Public entry:** `mizzen import --corpus <manifest>` and `mizzen import <name> <dir> --proof-card <file>`, with the
  `RealWorldCorpus` baseline (`REAL_WORLD_CORPUS_VERSION = 1`, `schema/real-world-corpus.schema.json`).
- **What changed:** `--corpus` evaluates pinned public documentation sites with the shipped importers and exits `1` when
  an importer carries less of a site than the committed baseline records or a common error returns. The proof card is
  written from the import's own accuracy and coverage reports, so the command cannot disagree with the library.
- **Migration:** none. A plain `mizzen import <name> <dir>` previews exactly as in `0.2.9`; the corpus and proof card
  are opt-in flags.
- **Example:**

```sh
npx mizzen import --corpus docs/real-world-corpus.json
```
