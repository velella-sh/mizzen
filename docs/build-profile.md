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
| `node scripts/profile-corpus.ts --site <dir> --write <file>` | Builds a copy of the fixture cold three times with `--diagnose`, takes the median of every stage, output, and the whole build, and records the eight stage ceilings and the eight largest outputs with headroom (default `1.5×` plus 100 ms), plus `writeMs`, file and byte totals, and per-output file/byte ceilings. The fixture is copied, so the repository's fixtures stay read-only. |
| `node scripts/profile-corpus.ts --site <dir> --corpus <file>` | Measures the same way and compares the median with the recorded corpus, printing each finding at the corpus line. Exits `1` on a regression. |
| `node scripts/profile-large-site.ts --write profile/large-site.json` | Generates the synthetic `fixtures/data-large` site with 10,000+ records in a temporary folder, builds it cold with `--diagnose --no-cache` three times, and writes the committed large-site corpus with ceilings for model, render, outputs, write time, file and byte totals, and each recorded output. `--corpus profile/large-site.json` measures and compares the same scenario; `--records` can be lowered for a quick check. |

## Version boundary

- `BUILD_PROFILE_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with `build-profile.unknown-key` (the
  report) or `profile-corpus.unknown-key` (the corpus) instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a stage, an output, a bottleneck, or a ceiling means bumps the
  version.
- The readers are `parseBuildProfileReport(value)` and `readProfileCorpus(text, file)`. Each returns either the parsed
  document or a list of problems, never both. A corpus problem carries the file's exact line and column.

## Shape

The **report** is `{ version, cached, totalMs, writeMs, stages, substages, outputs, bottlenecks, files, bytes, largestOutputs, counts, workers? }`.

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `cached` | yes | `true` on a whole-build cache hit, where the output was restored and no stage but config ran. |
| `totalMs` | yes | The build's whole wall time, in whole milliseconds. |
| `writeMs` | yes | Publishing the site, its manifest, and its cache entry. It happens after the outputs stage, so no stage owns it. |
| `stages` | yes | The eight stages, one entry per id, in canonical order. A stage that did not run reports `0`. |
| `substages` | additive | The seven `model` substages, in canonical order, whose times add up to the `model` stage. Absent from older version 1 reports. |
| `outputs` | yes | Every output that ran, ascending by name, with its wall time and its file/byte counts. Empty on a cache hit. |
| `bottlenecks` | yes | Up to three largest costs, highest first, then by kind and id, each `{ kind, id, ms, share }`. |
| `files` | additive | Every file the build wrote, including assets and build records. Absent from older version 1 reports. |
| `bytes` | additive | Total bytes of every file the build wrote. Absent from older version 1 reports. |
| `largestOutputs` | additive | Up to three largest outputs by bytes, then files, then name, each `{ name, files, bytes }`. Absent from older version 1 reports. |
| `counts` | yes | `{ pages, renderedPages, cachedPages }`, so a profile is read with the shape of the site it came from. |
| `workers` | no | The render pool's timings, present when the build started a render pool (`--workers` above 1 and at least one uncached doc page): `{ count, spawnMs, transferMs, initMs, renderWaitMs }`. |

A **stage** is `{ id, ms }`; `id` is one of `config`, `discover`, `front-matter`, `markdown`, `html`, `model`, `render`,
`outputs`. The model stage is the part of the data phase the per-page stages did not spend; the four phases
`src/pipeline/build.ts` already reported remain in `BuildResult.timings`. A **substage** is `{ id, ms }`; `id` is one of
`model-build`, `drift`, `trust`, `tools`, `render-settings`, `social`, `other` — the model build beyond the page stages,
the drift and trust precomputes, page-tool build, render-key/settings/render-cache/invalidation preparation, social
planning, and the remaining data-phase work such as hooks, routing, examples, and stale/evidence setup. Their sum matches the model stage within
rounding, and an ordinary build without `--diagnose` performs no substage timing. An **output** is `{ name, ms, files,
bytes }`, where `ms` excludes the page renders the output asked for, which the render stage measures, and `files`/`bytes`
count the files that output produced that remain in the final output (after site-file overrides and duplicate removal;
older reports may omit those two fields). Outputs marked parallel can overlap, so their individual wall times can sum to
more than the `outputs` stage's wall time. `files` and `bytes` on the report total every file in the final output, and
`largestOutputs` names the biggest outputs by bytes. Use these metrics to see which optional outputs dominate the
artifact: turning off `social-images`, `search`, page JSON, API, or sourcemap outputs in `outputs` reduces the file and
byte totals directly, at the cost of those published files.

The **corpus** is `{ version, format, site, pages, budgets }`, where `format` is `"mizzen-profile-corpus"`, `site` is the
fixture the profile was recorded from, and `pages` is the doc page count the recorded build assembled.

| Budget | Meaning |
| --- | --- |
| `budgets.totalMs` | The ceiling for the build's whole wall time. |
| `budgets.stages` | One ceiling per stage. Every stage id is required, so a stage cannot hide. |
| `budgets.outputs` | One ceiling per recorded output, by name. An output the build runs without a ceiling here is left alone; a ceiling whose output the build did not run is `profile-corpus.missing-output`. |
| `budgets.writeMs` | The ceiling for publishing the output; optional in older corpora. |
| `budgets.files`, `budgets.bytes` | The ceilings for the total written file count and byte count; optional in older corpora. |
| `budgets.outputFiles`, `budgets.outputBytes` | One file-count/byte ceiling per recorded output, by name; optional in older corpora. An output the build did not run is `profile-corpus.missing-output`, and crossing a ceiling is `profile.regressed` at that value's line. |

## What a profile promises

- **The bottlenecks are the biggest measured costs.** The three largest stage and output times are named, ties break by
  kind then id, and a cost of zero is never a bottleneck.
- **A stage's cost is the stage's own.** The outputs stage subtracts the render time its outputs asked for, and `writeMs`
  is kept apart because publishing happens after the outputs stage.
- **A cache hit measured almost nothing.** On a whole-build cache hit only the config stage runs, every other stage is
  `0`, no output is listed, and the page counts are `0`. Comparing a cache hit is refused with `profile.cached` instead
  of reporting every output missing.
- **The shape is deterministic; the milliseconds are a measurement.** Stages and substages are in canonical order and
  outputs ascend by name, so two builds of the same site write the same document shape and differ only in the measured
  numbers. The corpus holds ceilings for that reason.
- **A budget is a real measurement with headroom.** `scripts/profile-corpus.ts` takes the median of three cold builds and
  records `ceil(median × headroom) + 100 ms` (default headroom `1.5`) for every stage and the whole build, and the eight
  largest outputs, plus proportional file/byte ceilings. A ceiling equal to the measurement passes.
- **File and byte ceilings catch ballooning artifacts.** A change that adds files or output bytes fails at the corpus
  line for `budgets.files`, `budgets.bytes`, `budgets.outputFiles/<name>`, or `budgets.outputBytes/<name>` even when the
  wall time still fits. The large-site corpus `profile/large-site.json` is recorded from the synthetic 10,000-record
  scenario and includes the model, render, outputs, and write ceilings.

## Diagnostics

| Code | When |
| --- | --- |
| `build-profile.type` | The document or one field has the wrong JSON type. |
| `build-profile.version` | `version` is not 1. |
| `build-profile.unknown-key` | A top-level, stage, output, bottleneck, counts, or workers field version 1 does not name. |
| `build-profile.stage` | A stage has an unknown id, is out of canonical order, is duplicated, or is missing. |
| `build-profile.output` | An output has no name, a non-whole time, or malformed file/byte counts; a largest-output entry is malformed. |
| `build-profile.substage` | A model substage has an unknown id, is out of canonical order, is duplicated, or is missing. |
| `build-profile.unsorted` | Outputs do not ascend by name, bottlenecks do not descend by time, or largest outputs are duplicated or out of order. |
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
| `profile-corpus.budget` | A budget is not a whole number of milliseconds, files, or bytes of at least 0. |
| `profile-corpus.stage` | The stage budgets name an unknown stage or omit one the report names. |
| `profile.regressed` | A stage, recorded output, write time, file/byte count, or whole build is over its ceiling. |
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

The committed corpus (`profile/docs-site.json`, `profile/rtl-site.json`, and the synthetic large-site corpus
`profile/large-site.json`) records the result. A future change that makes a recorded stage or output slower, or makes
the output's file or byte count grow past its ceiling, is reported at the ceiling's line instead of being argued about.
Run `node scripts/profile-large-site.ts --corpus profile/large-site.json` for the 10,000+ record scenario; it generates
its fixture in a temporary folder so nothing large is committed.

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
