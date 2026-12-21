# Existing importer efficiency

Status: version 1, specified for 0.2.13 (`0213-import-efficiency`, #2232, #2233, #2234, #2235). This note fixes the
public contract. The pipeline that measures it lives in `src/import/analyze.ts` and `src/import/page-parse.ts`, the
builder in `src/import/efficiency.ts`, the reader in `src/runtime/import-efficiency.ts`, and the entry layer in
`src/cli/import.ts`; the frozen types ship from `@velella/mizzen/contracts` with `IMPORT_EFFICIENCY_VERSION`, and the
JSON schema ships as `schema/import-efficiency.schema.json`.

`mizzen import <name> <dir> --efficiency` measures one import and prints one versioned report. It writes nothing, rewrites
nothing, and reports the preview's errors on the same exit code the preview gives; the report goes to stdout as JSON and
a human line goes to stderr.

```bash
mizzen import <name> <dir> --efficiency
```

The epic is about removing the redundant parsing and the unnecessary temporary files so a large-site import is faster
and leaner. The report is the public record of that outcome: it names, for one source, the parses, front-matter splits,
source reads, cache hits, and temporary files the import spent, and what one parse per page and the byte cache saved
against the old pipeline.

## Version boundary

- `IMPORT_EFFICIENCY_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with `import-efficiency.unknown-key`
  instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a count means, to the set of counts, or to an existing field bumps
  the version.
- The reader is `readImportEfficiencyReport(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `importer` | yes | The importer the measured import named, such as `docusaurus`. |
| `source` | yes | The source path the import read, relative to the working directory, using `/`. |
| `counts` | yes | Every count below, in one object. |
| `savings` | yes | What one parse per page and the byte cache saved. |

`counts` is one object with seven whole numbers:

| Count | Meaning |
| --- | --- |
| `pages` | The content pages the importer produced. |
| `markdownParses` | The Markdown parses the shared stage ran: one per page, plus one per `.mdx` page read for its block declarations. |
| `frontMatterParses` | The front-matter splits the shared stage ran: one per page. |
| `reads` | Every source read the import made, cached or not. |
| `diskReads` | The reads that went to disk. A file is read from disk at most once. |
| `cacheReads` | The reads the source served from bytes it had already read. |
| `temporaryFiles` | Temporary files the import created and removed outside the destination. The shared pipeline creates none. |

`savings` is `{ parsesSaved, readsSaved }`, both whole numbers of at least zero. `readsSaved` equals `cacheReads`: a read
the cache served is a read the old pipeline took from disk again.

## What a report promises

- **A page is parsed once.** A plain `.md` page is parsed once by the shared stage, and that one tree answers the link
  rewrite, the heading anchors a target page publishes, and the block reader. `markdownParses` is one per page.
- **Front matter is split once.** `frontMatterParses` equals `pages`: a page's front matter is split once and the body
  reused, instead of the three or four splits the old pipeline ran.
- **A file is read from disk once.** A file's bytes are read at most once and then served from a cache, so an importer
  that reads a page twice (Sphinx reads a page for its title, then again for its body) shows the second read as a cache
  hit and `diskReads` never exceeds the files read.
- **No temporary file.** The shared pipeline writes only into `--out`, and nothing else; `temporaryFiles` is zero.

Every count is deterministic for the same source, and so is `source`. The installed-package acceptance case runs the
report twice over the same source and compares every count.

## Diagnostics

The reader reports one problem per refusal, sorted by JSON Pointer and then code:

| Code | Where | Meaning |
| --- | --- | --- |
| `import-efficiency.type` | `""` | The document is not a JSON object. |
| `import-efficiency.unknown-key` | the key | A field version 1 does not name. |
| `import-efficiency.version` | `/version` | The version is not `1`. |
| `import-efficiency.string` | `/importer`, `/source` | The value is not a non-empty string. |
| `import-efficiency.counts` | `/counts` | The value is not an object. |
| `import-efficiency.count` | `/counts/<field>` | A count is not a whole number of at least 0. |
| `import-efficiency.reads` | `/counts/reads` | `reads` does not equal `diskReads` plus `cacheReads`. |
| `import-efficiency.frontMatterParses` | `/counts/frontMatterParses` | `frontMatterParses` does not equal `pages`. |
| `import-efficiency.savings` | `/savings` | The value is not an object. |
| `import-efficiency.saving` | `/savings/<field>` | A saving is not a whole number of at least 0. |
| `import-efficiency.readsSaved` | `/savings/readsSaved` | `readsSaved` exceeds `cacheReads`. |

An unknown `--efficiency` input — another option beside it, or `--corpus` — is refused with exit `2` before the import
starts.

## Fixtures and tests

- `test/fixtures/verified-change/import-efficiency/report-ok.json` — a clean report: twelve pages, one parse and one
  split per page, twenty reads with six cached, no temporary file.
- `test/fixtures/verified-change/import-efficiency/report-unknown-key.json` — an unknown key at `counts` and at the top
  level, each refused at its own path.
- `test/fixtures/verified-change/import-efficiency/report-invalid.json` — the version, a string, and the counts this
  version refuses.
- `test/fixtures/verified-change/import-efficiency/expected.json` — the exact code and pointer of every problem.

`test/import-efficiency-spec.test.ts` is the contract test: it validates the valid fixture against the published schema,
reads every case through `readImportEfficiencyReport`, and checks the builder and serializer. `test/import-efficiency-cli.test.ts`
drives `mizzen import --efficiency` through `main`, and `test/verified-change/import-efficiency.test.ts` is the
installed-package case.

## What the epic changed

- One page-parse stage (`src/import/page-parse.ts`) splits each page's front matter once and parses it once; the link
  rewriter and the block reader read the same tree instead of each parsing the page.
- A source read cache in `src/import/source.ts` reads each file from disk at most once, so an importer that reads a file
  twice pays for one disk read.
- The shared pipeline creates no temporary file: the import writes only the destination `--out` names.
