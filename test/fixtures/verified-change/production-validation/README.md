# Production validation fixture

The pinned real sites and the report `mizzen verify --validation` compares against. It is the input for the contract in
[`docs/verified-change/production-validation.md`](../../../../docs/verified-change/production-validation.md).

| File | Shows |
| --- | --- |
| `report.json` | The committed report: seven cases over three sites, each reproduced byte for byte by the runner. |
| `report.unknown-key.json` | The report with one field version 1 does not name; refused with `production-validation.unknown-key`. |
| `report.version.json` | The report at `version` 2; refused with `production-validation.version`. |
| `report.unsorted.json` | The report whose first two cases are swapped; refused with `production-validation.unsorted`. |
| `expected.json` | Each invalid fixture's id, the codes and JSON Pointers the reader reports, and whether the schema accepts it. |

## The sites

Three sites exercise the workflows a reader runs, each shaped like a real documentation project rather than a tidy
unit fixture:

| Site | Shape | Cases |
| --- | --- | --- |
| `sites/docs` | Plain Markdown pages, a navigation file, a context-pack topic, and one deliberate broken link recorded as a known warning. | `build`, `verify`, `pack` |
| `sites/catalog` | Record pages from a YAML collection plus a list page. | `build`, `diff` |
| `sites/handbook` | A nested guide with code fences. | `build`, `diff` |

All three name the shared `theme/` folder, so a change to the theme is one change the whole report sees.

## Why the recorded facts are stable

The build hash and file count are derived from the site's content alone, so a run at another absolute path, on another
machine, records the same values. The pack digest is the SHA-256 of the pack's exact bytes. The sites read no network,
clock, or environment, so two runs write the same report.

Two outputs read the machine when the site does not answer for them: `trust.json` reads review coverage from git and the
working directory, and `drift.json` scans the files a page cites. Each site answers for review coverage from
`_data/reviewers.yml` (keyed by page URL), so `reviewCoverage` is `recorded` rather than `untracked` or `unavailable`.

The sites also set `search: false`: Pagefind's index is written by a platform-specific native module, so its bytes differ
between operating systems. Disabling it keeps every remaining output the engine's own bytes, which are the same on macOS,
Linux, and Windows.

`docs/index.md` links to a `quickstart/` page that is not written; the build reports `link.missing-page` as a warning at
`index.md:10`. It is recorded on purpose, so the fixture proves both that a recorded warning can be reproduced and that a
workflow which forgets it, or adds a new one, is a failure.

`report.json` is what a recording run writes: `mizzen verify --validation <report> --out <file>` evaluates every case and
writes the observed report. A contributor regenerates it after an intended change and reviews the diff.
