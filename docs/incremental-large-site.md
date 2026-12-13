# Incremental builds at large scale

Status: version 2 of the invalidation plan, extended for 0.2.13 (`0213-large-site-incremental`, #2220, #2221, #2222,
#2223). This note adds two fields to the plan `mizzen build --diagnose` already writes; the base contract is in
[incremental outputs](verified-change/incremental-outputs.md). The engine that writes the fields lives in
`src/pipeline/writes.ts` (selective writes) and `src/pipeline/dependency-slices.ts` (precise dependencies); the frozen
types ship from `@velella/mizzen/contracts` with `INVALIDATION_PLAN_VERSION`, and the JSON schema ships as
`schema/invalidation-plan.schema.json`.

A warm build of a large site used to pay for two things it did not need: it read and parsed every page to rebuild the
dependency graph, and it wrote every file of the output into a fresh folder even when one page changed. This release
removes both costs without changing a byte of the output. The two new fields make the work observable.

## Version boundary

- `INVALIDATION_PLAN_VERSION` stays `1`. The two new fields are **additive**: a plan written by an older engine, with
  neither field, still reads, and a reader that knows neither ignores them exactly as version 1 says. Adding a field
  keeps the version; changing what `writes` or `dependencies` means, or moving where it sits, would bump it.
- Version 1 owns the field names. A **`writes`** or **`dependencies`** block that carries a key this version does not
  name is refused with `invalidation-plan.writes` or `invalidation-plan.dependencies` at the block's path, never read and
  ignored, so a renamed counter cannot be mistaken for an unchanged one.
- The reader is still `parseInvalidationPlan(value)`.

## Shape

Both fields are objects of whole numbers of at least zero, and both are optional: a whole-build cache hit runs no graph
and no write, so its plan carries neither.

| Field | Required | Meaning |
| --- | --- | --- |
| `writes` | no | What the build placed in the output. |
| `writes.written` | yes, when `writes` is present | Files written because their bytes differ from the previous output. |
| `writes.reused` | yes, when `writes` is present | Files linked from the previous output because their bytes did not change. |
| `writes.deleted` | yes, when `writes` is present | Files the previous output held that this build's output does not. |
| `dependencies` | no | How the build resolved the dependency graph. |
| `dependencies.parsed` | yes, when `dependencies` is present | Pages and includes whose dependencies this build read and parsed again. |
| `dependencies.persisted` | yes, when `dependencies` is present | Pages and includes replayed from the slice the previous build stored. |
| `dependencies.edges` | yes, when `dependencies` is present | Every dependency edge the resolved graph holds. |

`writes.written` plus `writes.reused` is every file the new output holds. A content-named file, such as a search-index
fragment keyed by its bytes, is a new name when its bytes change, so the previous fragment is counted in
`writes.deleted`; that is not data loss, it is the old name going away.

## What a warm build promises

- **The output is byte for byte a cold build's.** Selective writes and replayed dependencies change only the work, never
  the bytes. `test/incremental-large.test.ts` compares the warm output with a clean build of the same source, and the
  installed-package case compares a whole scenario the same way.
- **A reused file keeps its inode.** A file whose SHA-256 matches the previous build's manifest is hard-linked into the
  new output, not rewritten, so a reader serving it is never interrupted.
- **Precise dependencies, conservatively keyed.** A page's dependencies are replayed from the slice the previous build
  stored only when the page's render key matches. That key already covers the config, navigation, data, theme, outputs,
  every page's front matter, the page's whole model, the site `base`, the engine, and the runtime, so two builds that
  share a key produce the same analysis for that page. A page whose key changed is parsed live.
- **A miss is never stale output.** A missing, corrupt, oversized, or foreign-format slice is a miss and the page is
  parsed again; a file the previous manifest did not record, or a link the filesystem refuses, is written normally.
  Deleting `.mizzen/cache` costs time, not output.
- **Deterministic.** Every list is sorted and every path is relative, so two equivalent builds write the same plan bytes;
  the installed case runs the scenario twice and compares the SHA-256.

## Diagnostics

| Code | When |
| --- | --- |
| `invalidation-plan.dependencies` | The `dependencies` block has a key version 1 does not name, or a value that is not a whole number of at least 0. |
| `invalidation-plan.writes` | The `writes` block has a key version 1 does not name, or a value that is not a whole number of at least 0. |

## Public entry points

- `mizzen build --diagnose` writes `.mizzen/invalidation-plan.json` with both fields, so a person reads the counts from
  the file the build already wrote.
- `scripts/bench-data.ts` records `writtenFiles`, `reusedFiles`, and `persistedDeps` per measurement, so the nightly
  benchmark shows what a one-record edit actually wrote and how many pages it replayed rather than only its wall time.

## Fixtures and tests

- `test/fixtures/verified-change/incremental-outputs/plan-narrow.json` carries both blocks; `expected.json` pins their
  values; `plan-invalid.json` carries a `writes` block with an unknown key and a negative count.
- `test/incremental-outputs-spec.test.ts` proves the fields read back and round-trip, and that a block with an unknown
  key or a bad count is refused at its path.
- `test/incremental-large.test.ts` proves selective writes, deletion, slice replay, corruption, and the store's own
  contract against the real build.
- `test/verified-change/large-site-incremental.test.ts` is case `acc-0213-large-site-incremental`: it compiles the
  package into a temporary folder and runs the installed binary over a page-heavy site twice, confirming the byte-identical
  output and the same plan bytes from the artifact a user installs.
