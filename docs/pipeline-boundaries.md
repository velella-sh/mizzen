# Explicit build stage boundaries

Status: version 1, specified for 0.2.11 (`0211-pipeline-boundaries`, #2117, #2127, #2128, #2129). This note fixes the
public contract. The engine that derives the report lives in `src/pipeline/stages.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `BUILD_STAGE_VERSION`, and the JSON schema ships as
`schema/build-stages.schema.json`.

A build runs eight stages: config, discover, front matter, Markdown, HTML, site model, render, and outputs. Each stage
declares the ports it reads and the ports it writes, so a stage depends on the output of the stage before it and never
on a value that stage happened to read from disk. The stage report is the public record of that seam: `mizzen build
--diagnose` writes it to `.mizzen/build-stages.json` beside the site. The file is not publishable and is left out of the
build hash, like the build report and the invalidation plan next to it.

## Version boundary

- `BUILD_STAGE_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with
  `build-stage.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a stage means, to the order of the stages, or to an existing field
  bumps the version.
- The reader is `parseBuildStageReport(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `stages` | yes | Every stage, in canonical order; one entry per stage id. |

A **stage** is `{ id, status, inputs, outputs, codes }`, plus `pos` when its first error has a source position.

- `id` is `config`, `discover`, `front-matter`, `markdown`, `html`, `model`, `render`, or `outputs`.
- `status` is `ok` when the stage ran without an error, `error` when it reported an error, and `skipped` on a whole-build
  cache hit, where every stage but `config` ran nothing.
- `inputs` and `outputs` are the ports the stage read and wrote, sorted by id.
- `codes` are the stable diagnostic codes the stage reported, sorted and unique; a clean stage reports none.

A **port** is `{ id, kind, path }`, plus `digest` when the port has a canonical value and `count` when it is a count of
many. `kind` is `config`, `file`, `directory`, `page`, `site`, `navigation`, `collection`, `theme`, or `output`. `path`
is relative to the site root (`.`, an output URL, or a source path) and is never absolute, so moving a checkout changes
nothing.

## What a report promises

- **A stage reads only its declared inputs.** The config stage produces the resolved config; discover reads it and the
  source folder; front matter reads the discovered files and produces pages; Markdown reads the pages and produces
  Markdown; HTML reads Markdown and produces HTML; the model reads pages, navigation, and collections and produces the
  site; render reads the site and the theme; the outputs stage reads the site and writes the files. A hidden dependency
  shows up as a port no stage declares.
- **The config is read once.** `mizzen.yml` is loaded by the config stage alone; the model uses that value instead of
  reading the file a second time.
- **A finding lands on the stage that owns its code.** A diagnostic id is attributed by its prefix (`config.`,
  `discover.`, `frontmatter.`, `markdown.`, `render.`, `output.`, and so on); an id whose prefix no stage owns belongs to
  the model, the stage that assembles the site. The stage's `pos` is the first error's source position.
- **Byte-identical for equivalent builds.** Stages are in canonical order, every port list and code list is sorted, and
  every path is relative, so two builds over the same input serialize the same bytes, with one trailing LF.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
report.

| Code | When |
| --- | --- |
| `build-stage.type` | The document, or one field, has the wrong JSON type. |
| `build-stage.version` | `version` is not 1. |
| `build-stage.unknown-key` | A top-level field version 1 does not name. |
| `build-stage.stage` | A stage has an unknown id or status, an unknown key, or a code list that is not strings. |
| `build-stage.port` | A port has no id or path, an unknown kind, an unknown key, a malformed digest, or a negative count. |
| `build-stage.pos` | A position is not five whole numbers of at least 1 with the end not before the start. |
| `build-stage.duplicate-stage` | A stage id appears twice. |
| `build-stage.missing-stage` | A stage this version names is missing from the report. |

## Fixtures and tests

`test/fixtures/verified-change/pipeline-boundaries/` holds the representative cases:

- `stages-complete.json` — all eight stages after a clean build, each `ok`, with no code.
- `stages-cached.json` — a whole-build cache hit, where only `config` ran and every later stage is `skipped`.
- `stages-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.
- `expected.json` — the pinned stage order, statuses, and the exact code and path of each problem.

`test/pipeline-boundaries-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/pipeline-boundaries-diagnose.test.ts` runs the real CLI: a clean build writes every stage, a cache hit skips all
but config, a finding lands on the stage that owns its code with the source position, and two equivalent builds write
the same bytes. `test/verified-change/pipeline-boundaries.test.ts` is case `acc-0211-pipeline-boundaries`: it compiles the
package into a temporary folder and runs the installed binary, confirming the report from the artifact a user installs.
