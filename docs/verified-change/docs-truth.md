# Documentation and release consistency

Status: version 1, specified for 0.2.10 (`0210-docs-truth`, #2070, #2092, #2093, #2094). This note fixes the public
contract for `mizzen check site` and the `theme-contract` table.

The version and theme-contract tables are generated from code instead of being edited by hand. `mizzen check site`
reads every generated table a page carries and fails when one is stale, so a release that raises a version number
cannot leave an old table behind. The tables stay Markdown: a reader sees them where they are written, and the page
around them is ordinary documentation.

## Where the tables are

The tables live in a page under the site root, between a marker pair. The marker names the table; everything between
the markers is generated and may be replaced at any time.

```md
<!-- docs-truth:theme-contract:start -->
| Contract version | Mizzen release | What it adds |
| --- | --- | --- |
<!-- docs-truth:theme-contract:end -->
```

Version 1 names two tables:

- `version` — the version numbers this build publishes: the theme contract, the tool contract, the client adapter, and
  the package. Its columns are `Contract`, `Constant`, and `Version`.
- `theme-contract` — every released theme contract minor, the Mizzen release that first shipped it, and what it added.
  Its columns are `Contract version`, `Mizzen release`, and `What it adds`.

A marker that names another id, a closing marker without an opening one, and an opening marker without a closing one
are findings, not silent no-ops. `node scripts/docs-truth.ts --write` regenerates every block it finds; with no flags
it prints the generated tables and their markers.

## Version boundary

`DOCS_TRUTH_VERSION` is `1` and ships from `@velella/mizzen/contracts`. Version 1 owns the two table ids, the two
column lists, and the `docs-truth.*` codes below. A top-level change to a column, to a table id, or to a code's meaning
raises the version; adding a row to the history does not.

The reader is `parseVersionTable` and `parseThemeContractTable`, re-exported as `parseDocsTruthTable`. Each returns
either the rows or a list of `{ id, line, message }` problems, never both. The line is 1-based within the table it was
given, so the gate can add the table's own offset and report the page line.

## What the tables promise

- **Generated.** `renderDocsTruthTable("version")` reads `THEME_CONTRACT_MAJOR`, `THEME_CONTRACT_MINOR`,
  `TOOL_CONTRACT_VERSION`, `CLIENT_CONTRACT_VERSION`, and the package `version`; `renderDocsTruthTable("theme-contract")`
  reads `THEME_CONTRACT_HISTORY`, whose last row must be the current major and minor.
- **Contiguous.** The history covers every minor from 0 through the current one, with no gap and no duplicate, and every
  row names a release and what it added.
- **Deterministic.** Two runs over the same source render the same bytes and report the same findings.
- **Opt-in.** A page without a marker pair is not checked, and a site with no generated table gets no findings.

## Diagnostics

| Code | When |
| --- | --- |
| `docs-truth.stale-table` | The table between the markers is not what this build generates. The position is the table's header line. |
| `docs-truth.unknown-table` | A marker names a table id this version does not know, or a closing marker has no opening one. |
| `docs-truth.unclosed-table` | An opening marker has no closing marker, or is closed by a marker for another id. |
| `docs-truth.unknown-column` | The header is not the exact column list version 1 names for the table. |
| `docs-truth.invalid-table` | The separator is missing, or a row does not have three cells. |
| `docs-truth.invalid-value` | A cell is empty, a version is not one to three dot-separated integers, or a contract version or release does not have the expected shape. |

## Fixtures and tests

`test/fixtures/docs-truth/` holds the representative cases:

- `version-valid.md` and `theme-contract-valid.md` — well-formed tables that parse to their rows.
- `theme-contract-invalid-column.md` — an unknown column, reported at line 1.
- `theme-contract-invalid-row.md` — a value of the wrong shape and a short row, reported at their lines.
- `version-invalid.md` — a version that is not a number, reported at its line.
- `expected.json` — the pinned codes and lines for each fixture.

`test/docs-truth-spec.test.ts` checks the fixtures against the reader, checks that the history is contiguous and ends at
`THEME_CONTRACT_MINOR`, round-trips both generated tables, and checks that the checked-in `site/theme-contract.md` is
current.

`test/docs-truth-check.test.ts` runs the real CLI: a generated page passes, a stale table fails at its header line, an
unknown or unclosed marker is refused, and `--format json` carries the position.

`test/verified-change/docs-truth.test.ts` is case `acc-0210-docs-truth-3`: it packs the tarball, records its SHA-256,
installs it into a clean project, and runs `mizzen check site` twice. Both runs pass with identical bytes; a stale table
fails at its header line with identical bytes on a second run. The case records the test identifier, commit, and
tarball SHA-256.

## Release acceptance

The case is `acc-0210-docs-truth-3`. A release summary records the case id, the commit, and the tarball SHA-256 that the
test asserts; the tables themselves are the evidence that the documented versions match the code.
