# Build profiles and the profile corpus

Status: version 1, specified for 0.2.13 (`0213-real-workload-optimization`, #2216, #2217, #2218, #2219). This note fixes
the public contract. The engine that measures and compares lives in `src/pipeline/profile.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `BUILD_PROFILE_VERSION`, and the JSON schemas ship as
`schema/build-profile.schema.json` and `schema/profile-corpus.schema.json`.

Optimization needs a number, not an opinion. `mizzen build --diagnose` measures where the build spent its wall time and
writes `.mizzen/build-profile.json`: every stage, every output, and the three largest costs. The profile corpus records
those measurements for real sites as a ceiling each later build is compared against. `--profile-corpus <file>` compares
the build it just measured with a committed corpus and names every value over its ceiling at that ceiling's own line, so
a change that makes a real site slower fails instead of shipping as a claim.

The profile is a measurement: its stage and output shape is stable, and its milliseconds are not. The corpus therefore
holds ceilings rather than a byte record, and the comparison — the report of a pass or a regression — is deterministic
for a given measurement.

## Public entry points

| Invocation | Behaviour |
| --- | --- |
| `mizzen build [dir] --diagnose` | Writes `.mizzen/build-profile.json` next to the site, where the other `.mizzen` records go. The file is not publishable and is left out of the build hash. |
| `mizzen build [dir] --diagnose --profile-corpus <file>` | Writes the profile and compares it with the corpus at `file`. A stage, a recorded output, or the whole build over its ceiling is a `profile.regressed` finding at that value's line; a recorded output the build did not run and a different page count are findings too. Exits `1` on any finding, `2` on a corpus it cannot read. `--profile-corpus` without `--diagnose` is a usage error, because the profile is what `--diagnose` records. |
| `node scripts/profile-corpus.ts --site <dir> --write <file>` | Builds a copy of the fixture cold three times with `--diagnose`, takes the median of every stage, output, and the whole build, and records the eight stage ceilings and the eight largest outputs with headroom (default `2×` plus 100 ms). The fixture is copied, so the repository's fixtures stay read-only. |
| `node scripts/profile-corpus.ts --site <dir> --corpus <file>` | Measures the same way and compares the median with the recorded corpus, printing each finding at the corpus line. Exits `1` on a regression. |

## Version boundary

- `BUILD_PROFILE_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with `build-profile.unknown-key` (the
  report) or `profile-corpus.unknown-key` (the corpus) instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a stage, an output, a bottleneck, or a ceiling means bumps the
  version.
- The readers are `parseBuildProfileReport(value)` and `readProfileCorpus(text, file)`. Each returns either the parsed
  document or a list of problems, never both. A corpus problem carries the file's exact line and column.

## Shape

The **report** is `{ version, cached, totalMs, writeMs, stages, outputs, bottlenecks, counts, workers? }`.

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `cached` | yes | `true` on a whole-build cache hit, where the output was restored and no stage but config ran. |
| `totalMs` | yes | The build's whole wall time, in whole milliseconds. |
| `writeMs` | yes | Publishing the site, its manifest, and its cache entry. It happens after the outputs stage, so no stage owns it. |
| `stages` | yes | The eight stages, one entry per id, in canonical order. A stage that did not run reports `0`. |
| `outputs` | yes | Every output that ran, ascending by name, with its wall time. Empty on a cache hit. |
| `bottlenecks` | yes | Up to three largest costs, highest first, then by kind and id, each `{ kind, id, ms, share }`. |
| `counts` | yes | `{ pages, renderedPages, cachedPages }`, so a profile is read with the shape of the site it came from. |
| `workers` | no | The render pool's timings, present when the build started a render pool (`--workers` above 1 and at least one uncached doc page): `{ count, spawnMs, transferMs, initMs, renderWaitMs }`. |

A **stage** is `{ id, ms }`; `id` is one of `config`, `discover`, `front-matter`, `markdown`, `html`, `model`, `render`,
`outputs`. The model stage is the part of the data phase the per-page stages did not spend; the four phases
`src/pipeline/build.ts` already reported remain in `BuildResult.timings`. An **output** is `{ name, ms }`, where `ms` excludes
the page renders the output asked for, which the render stage measures. Outputs marked parallel can overlap, so their
individual wall times can sum to more than the `outputs` stage's wall time.

The **corpus** is `{ version, format, site, pages, budgets }`, where `format` is `"mizzen-profile-corpus"`, `site` is the
fixture the profile was recorded from, and `pages` is the doc page count the recorded build assembled.

| Budget | Meaning |
| --- | --- |
| `budgets.totalMs` | The ceiling for the build's whole wall time. |
| `budgets.stages` | One ceiling per stage. Every stage id is required, so a stage cannot hide. |
| `budgets.outputs` | One ceiling per recorded output, by name. An output the build runs without a ceiling here is left alone; a ceiling whose output the build did not run is `profile-corpus.missing-output`. |

## What a profile promises

- **The bottlenecks are the biggest measured costs.** The three largest stage and output times are named, ties break by
  kind then id, and a cost of zero is never a bottleneck.
- **A stage's cost is the stage's own.** The outputs stage subtracts the render time its outputs asked for, and `writeMs`
  is kept apart because publishing happens after the outputs stage.
- **A cache hit measured almost nothing.** On a whole-build cache hit only the config stage runs, every other stage is
  `0`, no output is listed, and the page counts are `0`. Comparing a cache hit is refused with `profile.cached` instead
  of reporting every output missing.
- **The shape is deterministic; the milliseconds are a measurement.** Stages are in canonical order and outputs ascend by
  name, so two builds of the same site write the same document shape and differ only in the measured numbers. The corpus
  holds ceilings for that reason.
- **A budget is a real measurement with headroom.** `scripts/profile-corpus.ts` takes the median of three cold builds and
  records `ceil(median × 2) + 100 ms` for every stage and the whole build, and the eight largest outputs. A ceiling equal
  to the measurement passes.

## Diagnostics

| Code | When |
| --- | --- |
| `build-profile.type` | The document or one field has the wrong JSON type. |
| `build-profile.version` | `version` is not 1. |
| `build-profile.unknown-key` | A top-level, stage, output, bottleneck, counts, or workers field version 1 does not name. |
| `build-profile.stage` | A stage has an unknown id, is out of canonical order, is duplicated, or is missing. |
| `build-profile.output` | An output has no name or a non-whole time. |
| `build-profile.unsorted` | Outputs do not ascend by name, or bottlenecks do not descend by time. |
| `build-profile.bottleneck` | A bottleneck has an unknown kind, an empty id, a fractional or negative time, a share outside `0..1`, or there are more than three. |
| `build-profile.counts` | A count is not a whole number of at least 0, or an unknown count key appears. |
| `build-profile.workers` | `workers` is not an object of whole millisecond timings with `count` at least 1 and `spawnMs`/`transferMs`/`initMs`/`renderWaitMs` at least 0. |
| `profile-corpus.json` | The file is not well-formed JSON, or a key appears twice. The position is where it stopped. |
| `profile-corpus.type` | The document is not a JSON object. |
| `profile-corpus.version` | `version` is not 1. |
| `profile-corpus.format` | `format` is not `"mizzen-profile-corpus"`. |
| `profile-corpus.site` | `site` is missing or empty. |
| `profile-corpus.pages` | `pages` is not a whole number of at least 0. |
| `profile-corpus.unknown-key` | A top-level or budget field version 1 does not name. |
| `profile-corpus.budget` | A budget is not a whole number of milliseconds of at least 0. |
| `profile-corpus.stage` | The stage budgets name an unknown stage or omit one the report names. |
| `profile.regressed` | A stage, a recorded output, or the whole build took longer than its ceiling. |
| `profile-corpus.missing-output` | The corpus names an output this build did not run. |
| `profile.pages` | The build assembled a different number of pages from the recorded site. |
| `profile.cached` | The comparison was asked of a whole-build cache hit, which measured no stage. |

## The optimizations the profile found

The first profile of `fixtures/docs-site` (593 doc pages) named `drift-report` as the largest output and `related` among
the next. Both parsed Markdown more than once for one page:

- `related` read every page through the full Markdown plugin pipeline to collect its link nodes. `link-check` already
  showed the cheaper way: a `remark-parse`-only parse keeps the `link`, `linkReference`, and `definition` nodes a link
  reader visits, and the pipeline's only link rewrite is a no-op unless a page path is announced, which never happens
  there. Measured over the fixture's 593 pages, the full pipeline took `199.1 ms` and the link-only parse `73.8 ms`, a
  `2.7×` difference (`src/markdown/parse.ts`, `parseMarkdownLinks`).
- `drift-report` called `comparePages`, which parsed each page once for its code references and again for the paragraph
  each reference is judged against. One parse now answers both (`src/drift/compare.ts`), halving that output's Markdown
  parse work.

The committed corpus (`profile/docs-site.json`, `profile/rtl-site.json`) records the result. A future change that makes a
recorded stage or output slower than its ceiling is reported at the ceiling's line instead of being argued about.

## Fixtures and tests

`test/fixtures/verified-change/build-profile/` holds the representative cases:

- `report-clean.json` — a cold build: eight stages in order, two outputs, three bottlenecks, and the page counts.
- `report-cached.json` — a whole-build cache hit: only config measured, no output, and `pages: 0`.
- `report-invalid.json` — one value for every report diagnostic above; the positioned problems it must produce.
- `corpus-valid.json` — a corpus with every stage ceiling and two recorded outputs.
- `corpus-invalid.json` — a wrong version, format, site, page count, an unknown field, an unknown stage, and malformed
  ceilings; the exact code, path, and line of each problem.
- `expected.json` — the pinned version, stage order, corpus, and the exact problem lists.

`test/build-profile-spec.test.ts` is case `acc-0213-real-profile-optimization-1`: it pins the contract version, validates
the valid fixtures against the published schemas, refuses the invalid ones with their recorded codes and pointers, and
checks the comparison's rules. `test/build-profile-diagnose.test.ts` is
`acc-0213-real-profile-optimization-2`: the real CLI writes the profile, a cache hit measured only config, two equivalent
builds write the same shape, a corpus comparison passes within its ceilings and names a regression's line, an unknown
field is refused, and comparing a cache hit says `profile.cached`.

`scripts/acceptance/real-profile-optimization.ts` is `acc-0213-real-profile-optimization`: it writes its own theme and
site and runs the case's public entry points from the binary under test.
`test/verified-change/real-profile-optimization.test.ts` is `acc-0213-real-profile-optimization-3`: it compiles and packs
the package into a scratch copy, installs the tarball into a clean project, runs the case twice from the installed
binary, and records the test identifier, commit, and tarball SHA-256.
