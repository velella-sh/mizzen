# External Consumer Compatibility Lab

Status: version 1, specified for 0.2.13 (`0213-external-compatibility-lab`, #2244, #2245, #2246, #2247). This note fixes
the public contract for the conformance report and the compatibility matrix, and the `mizzen compat` command that writes
them. It tests a theme, a producer, and a consumer independently against several Mizzen versions and reports every real
incompatibility, so a reader sees which release a consumer works with and why it does not.

An ordinary build only proves that one engine agrees with itself. This lab answers the harder question a release must
answer before it claims external compatibility: does each consumer, written against a *published* contract, still work
against each *shipped* version? The answer is one versioned document — the conformance report — and one table built from
the same document — the compatibility matrix — so the two forms cannot disagree.

## Version boundary

`EXTERNAL_COMPATIBILITY_LAB_VERSION` is `1`. This release reads and writes only version 1. A change to what a cell means,
to a reason code, or to the report's fields bumps the version; adding a consumer kind or a requirement field is additive
and does not. The types are type-only and ship from `@velella/mizzen/contracts`; the reader and the two renderers live in
`src/compat/lab.ts`, and the command in `src/compat/command.ts`.

## The input

`mizzen compat <file>` reads one versioned document. Every field is required unless it is marked optional, and any field
version 1 does not name is refused rather than guessed.

| Field | Shape | Meaning |
|---|---|---|
| `version` | `1` | The contract version. |
| `versions` | `ExternalCompatibilityVersionInput[]` | Every Mizzen version a cell is computed for. |
| `consumers` | `ExternalCompatibilityConsumerInput[]` | Every external consumer a cell is computed for. |

A version states what one release offers:

| Field | Shape | Meaning |
|---|---|---|
| `mizzen` | `string` | The engine version, such as `0.2.12`; unique in one input. |
| `theme` | `{ major, minor }` | The theme contract the release implements. |
| `envelope` | `number` | The Verified Change Envelope version the release writes and reads. |
| `bundle` | `number` | The Portable Knowledge Bundle version the release writes and reads. |
| `cli` | `string[]` | The CLI command phrases the release dispatches, such as `conformance`. |

A consumer states what it needs from the engine; a field it omits is not judged:

| Field | Shape | Meaning |
|---|---|---|
| `id` | `string` | Stable consumer id, such as `lateen`; unique in one input. |
| `kind` | `"theme" \| "producer" \| "consumer"` | What the consumer is. |
| `version` | `string` | The consumer's own version. |
| `requires` | `ExternalCompatibilityRequirement` | The theme contract range, the envelope or bundle version, and the CLI phrases it needs. |
| `source` | `SourcePos` | The exact place the declaration appears in the repository. |

A `theme` requirement is `{ major, minMinor? }`: a different major is incompatible, and an engine whose theme-contract
minor is below `minMinor` (default `0`) is incompatible. Only a `theme` consumer may declare it.

## Cells and outcomes

Every consumer and every version become one cell:

| Outcome | Meaning |
|---|---|
| `compatible` | every declared requirement held |
| `incompatible` | at least one declared requirement failed |
| `skipped` | the consumer declared nothing to judge |

A cell keeps one `checks` entry per judged requirement, sorted by id, each `pass`, `fail`, or `skip`. An `incompatible`
cell also keeps one `reasons` entry per failure, sorted by code, each naming a stable code and the consumer's declared
`source` position.

## Diagnostics

| Code | Reported at | When |
|---|---|---|
| `external-compatibility.version` | `/` | `version` is not `1` |
| `external-compatibility.type` | a list or object | a list field is not a list, or the input is not an object |
| `external-compatibility.unknown-key` | the extra key | a field version 1 does not name |
| `external-compatibility.version-field` | the field | a version is missing or has a malformed field |
| `external-compatibility.duplicate-version` | `/versions/<i>/mizzen` | two versions name the same `mizzen` |
| `external-compatibility.consumer` | the field | a consumer is missing an id or version |
| `external-compatibility.duplicate-consumer` | `/consumers/<i>/id` | two consumers name the same `id` |
| `external-compatibility.kind` | `/consumers/<i>/kind` | `kind` is not `theme`, `producer`, or `consumer` |
| `external-compatibility.requirement` | the field | a requirement is malformed, or a non-theme names a theme |
| `external-compatibility.source` | `/consumers/<i>/source` | the declared position is not a repository-relative span |
| `external-compatibility.theme-major` | a reason in a cell | the theme's major differs from the version's |
| `external-compatibility.theme-minor` | a reason in a cell | the theme needs a higher minor than the version offers |
| `external-compatibility.envelope` | a reason in a cell | the required envelope version differs from the version's |
| `external-compatibility.bundle` | a reason in a cell | the required bundle version differs from the version's |
| `external-compatibility.cli` | a reason in a cell | the version dispatches no command the consumer calls |

The first ten codes are input refusals: the command reports them and exits `2` before it tests anything. The last five
are cell reasons: they make the report fail with exit `1` but never stop it, so a reader sees every incompatibility at
once. An input refusal keeps the JSON Pointer; a position is added when the refusal concerns a consumer declaration.

## Report and command

The report is canonical JSON with one trailing LF: `version`, the sorted versions with their sorted cells, the
`summary` of compatible, incompatible, and skipped cells, and `passed`, true exactly when no cell is incompatible. The
compatibility matrix is Markdown built from the same document in the same order: a table with one row per consumer and
one column per version, the summary line, and every incompatibility in full.

```text
mizzen compat <file> [--format markdown|json]
```

`--format markdown` is the default; `--format json` writes canonical JSON. Exit `0` when every cell is compatible or
skipped, `1` when one cell is incompatible, and `2` when the input cannot be read, is not JSON, or is refused. The same
input and the same fixtures give byte-identical output in both formats; building reads no file, clock, or environment.

## Determinism

Versions sort by `mizzen`, consumers by `id`, checks by `id`, and reasons by code then message, all by code point, so a
reordered input gives the same report. The matrix is rendered from the report, so the JSON and the Markdown cannot
disagree about one cell. A consumer whose declaration is `restricted` is not a concept this release has: the report
copies no consumer content beyond the id, kind, version, and the declaration's position.

## Fixtures and tests

`test/fixtures/verified-change/external-compatibility-lab/` holds the cases:

| Fixture | Expected |
|---|---|
| `valid.json` | two versions, four consumers; every declared requirement holds, two consumers declare nothing and are `skipped` |
| `incompatible.json` | one version, three consumers; the theme, envelope, bundle, and CLI clashes are each named |
| `invalid-top.json` | a bad version, an unknown key, and a non-list `versions` |
| `invalid-version.json` | a malformed bundle version and a duplicate `mizzen` |
| `invalid-consumer.json` | a duplicate consumer, a theme requirement on a producer, and an absolute source |
| `report.json` | the canonical JSON the valid input builds |
| `report.md` | the compatibility matrix the valid input renders |
| `expected.json` | the pinned version, format, outcomes, and refusal codes and paths |

`test/external-compatibility-lab-spec.test.ts` (`acc-0213-external-compatibility-lab-1`) validates every fixture against
the contract and the published `schema/external-compatibility-lab.schema.json` with ajv, without calling the renderers.
`test/external-compatibility-lab.test.ts` (`acc-0213-external-compatibility-lab-2`) covers the runner and the command
directly. `test/verified-change/external-compatibility-lab.test.ts` (`acc-0213-external-compatibility-lab-3`) installs
the tarball in a clean project and runs the case twice, requiring byte-identical output and recording the case id,
commit, and tarball SHA-256.
