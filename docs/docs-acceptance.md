# Documentation acceptance

Status: version 1, specified for 0.2.12 (`0212-docs-acceptance`, #2163, #2185, #2186, #2187). This note fixes the public
contract for `docs-acceptance.json`, the report a run writes, and the findings `mizzen check site` adds.

A guide proves itself when a reader follows it against the installed package and every command works. Documentation
acceptance makes that a checked property instead of a hope: a manifest names each command fence in the guides and the
repository test that proves it, a run executes those tests, and `mizzen check site` reports the outcome at the fence's
own source line. A broken command fails the build at the block a reader would copy.

## Where the documents live

- `docs-acceptance.json` at the site root is the **manifest**: the guide fences that are part of acceptance and the test
  that proves each one.
- `.mizzen/docs-acceptance.json` is the **report**: one outcome per declared check, written by the acceptance run and read
  by `mizzen check site`. It is not publishable and is left out of the build hash.

Both are version 1. A field version 1 does not name is refused, not guessed or dropped.

## Version boundary

- `DOCS_ACCEPTANCE_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. An additive field keeps version 1; a change to what a check means, to the order of
  the report, or to an existing field bumps the version.
- The readers are `parseDocsAcceptanceManifest` and `parseDocsAcceptanceReport`. Each returns either the document or a
  list of `{ path, code, message }` problems positioned by JSON Pointer, and never both.

## The manifest

```json
{
  "version": 1,
  "checks": [
    { "page": "install.md", "id": "example-1", "test": "test/docs-command-check/acceptance.test.ts" }
  ]
}
```

A **check** names a guide page, a page-local fence id, and the test that proves its command.

| Field | Required | Meaning |
| --- | --- | --- |
| `page` | yes | The guide's source file, relative to the site root, ending in `.md` or `.markdown`, with `/` separators. |
| `id` | yes | The fence's page-local id, such as `example-3`: lower-case letters, digits, and hyphens. |
| `test` | yes | The repository test that proves the command, a committed `test/…` file ending in `.test.ts`. |

A check is only valid when the page carries a `test` fence with that id. An id that names no fence is a
`docs-acceptance.unknown-id` problem; a page that cannot be read is `docs-acceptance.unknown-page`. The manifest reader
refuses the same check declared twice, so one fence is never proved twice by accident.

## The report

```json
{
  "version": 1,
  "checks": [
    { "page": "install.md", "id": "example-1", "test": "test/docs-command-check/acceptance.test.ts", "state": "passed" }
  ]
}
```

A **result** is `{ page, id, test, state }`, plus `detail` when the test reported one.

- `state` is `passed`, `failed`, or `not-run`.
- `detail` is the runner's first failure line, in one sentence.

Checks are sorted by page, then id, so two runs of the same scenario serialize the same bytes.

## What a run promises

- **A test proves one or more fences.** The tests are run once per distinct file, so one repository test can prove several
  blocks and every block gets its own outcome.
- **A missing result is never a pass.** A block whose test did not run, or a report that omits a declared check, is
  `not-run`, and `mizzen check site` shows it as `info`, never as passing.
- **A failure points at the block.** The finding carries the fence's own span, so a reader opens the guide at the line of
  the broken command.
- **Deterministic but for nothing.** The checks, states, and details are the same for the same tests, sorted, with one
  trailing LF.

## Diagnostics

`mizzen check site` adds these findings to its own. A passing check adds none, and a site with no manifest gets nothing.

| Code | Severity | When |
| --- | --- | --- |
| `docs-acceptance.failed` | error | The proving test failed; the finding is at the fence's line. |
| `docs-acceptance.not-run` | info | The proving test did not run, or the report omits the check. |
| `docs-acceptance.no-report` | info | The manifest declares checks but no report exists yet. |
| `docs-acceptance.unknown-page` | error | A check names a page that cannot be read. |
| `docs-acceptance.unknown-id` | error | A check names an id that is not a `test` fence on its page. |
| `docs-acceptance.{type,version,unknown-key,page,id,test,state,duplicate,invalid-json}` | error | The manifest or report is not the shape this version reads. |

## Running the acceptance

```bash
node scripts/docs-acceptance.ts --root site        # run, write .mizzen/docs-acceptance.json
node scripts/docs-acceptance.ts --root site --check # run, write nothing, exit 1 on any non-pass
```

The CI recipe in `docs/recipes/docs-command-check.yml` runs the repository tests that prove the guide's commands and then
`npx mizzen check site`, so a broken example fails the job. The acceptance run is the explicit form: it resolves every
declared fence, runs the tests, writes the report, and exits `1` when a check fails or does not run.

## Fixtures and tests

`test/fixtures/docs-acceptance/` holds a guide with two `test` fences and the manifests the readers read:
`valid.json`, `invalid.json` (one value for every shape the reader refuses), and `partial.json`.

`test/docs-acceptance-spec.test.ts` checks the manifest and report readers and the published schema against the
fixtures. `test/docs-acceptance-run.test.ts` resolves checks to fences and folds test outcomes into the report.
`test/docs-acceptance-check.test.ts` runs the real CLI: a clean site passes, a failed block is an error at its line, and
two runs report the same bytes. `test/verified-change/docs-acceptance.test.ts` is case `acc-0212-docs-acceptance`: it
packs and installs the package and runs the installed binary twice.
