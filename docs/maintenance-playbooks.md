# Operations and maintenance playbooks

Status: version 1, specified for 0.2.14 (`0214-maintenance-playbooks`, epic #2276, work items #2277, #2278, #2279).
This note fixes the public contract for the playbooks under `docs/recipes/playbooks/` and the section of
`CONTRIBUTING.md` that lists them. The reader lives in `src/playbooks/frontmatter.ts`, the page checker in
`src/playbooks/check.ts`, the version ships from `@velella/mizzen/contracts` as `MAINTENANCE_PLAYBOOKS_VERSION`, and the
closed schema ships as `schema/maintenance-playbooks.schema.json`.

A maintainer should get from a symptom to an executable procedure without hidden knowledge. Five playbooks cover the
work that is not a feature change: development, regression fixes, performance work, incidents, and releases. Each is one
page a person copies from, and the front matter of that page is the versioned document this contract owns.

## Where the documents live

- `docs/recipes/playbooks/<scope>.md` is one **playbook**: the procedure for one scope.
- `CONTRIBUTING.md` links every playbook and repeats what a page is.

## Version boundary

- `MAINTENANCE_PLAYBOOKS_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the front matter field names below. A key version 1 does not name is refused with
  `playbook.unknown-key` at its own line and column instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a field means, or a new field a reader must trust, bumps the
  version; a `version` other than `1` is refused with `playbook.version`.
- The reader is `parsePlaybookFrontMatter(text)`. It returns either the document and the first body line, or a list of
  `{ path, code, message, line, column }` problems, and never both.

## The playbook document

```yaml
---
version: 1
scope: development
title: Develop the engine
---
```

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `scope` | yes | One of `development`, `regression`, `performance`, `incident`, or `release`. |
| `title` | yes | The page's title, one non-empty line, repeated as its H1. |

There is exactly one page per scope. Two pages with the same scope is `playbook.duplicate-scope`, and a scope with no
page is `playbook.missing-scope`.

## Page shape

The body starts with one H1 equal to `title`, followed once each, in this order, by these H2 sections:

1. `When to use` names the symptom or the moment the playbook applies.
2. `Steps` is the procedure, as numbered steps with copyable `sh` fences.
3. `Diagnostics` names the stable codes a maintainer may meet and what each one means.
4. `Recovery` says what to do when a step fails or has to be undone.

Extra sections are allowed after them. A missing, repeated, or out-of-order section is `playbook.section`.

## Commands

Every line of every `sh` or `bash` fence must be a command this repository can run:

| Head | Accepted |
| --- | --- |
| `mizzen` or `npx mizzen` | A command `cliCommandNames()` names. |
| `npm run <script>` | A script in `package.json`. |
| `npm <sub>` | `audit`, `ci`, `install`, `pack`, or `test`. |
| `node <file>` | `bin/mizzen.ts`, `bin/mizzen.js`, or an existing `scripts/<file>`. |
| `git`, `gh`, `cd` | Repository, GitHub, and directory operations. |

Blank lines and lines starting with `#` are skipped, a line is split on `&&`, `||`, and `;`, and a subshell's
parentheses are ignored. A line outside this table is `playbook.command` at the line and column it starts at.

## Diagnostics

Problems are sorted by page, line, column, then code, so two runs over the same pages print the same bytes. A problem in
the front matter stops the page: the body is not judged until the document is valid.

| Code | Position | When |
| --- | --- | --- |
| `playbook.front-matter` | the page or YAML error | The page does not start with `---`, does not close it, repeats a key, or is not YAML. |
| `playbook.unknown-key` | the key | A key version 1 does not name. |
| `playbook.version` | the value | `version` is not `1`. |
| `playbook.scope` | the value | `scope` is not one of the five scopes. |
| `playbook.type` | the value | A named field has the wrong YAML type. |
| `playbook.required` | `1:1` | `version`, `scope`, or `title` is missing, or `title` is empty. |
| `playbook.heading` | the H1 | The body has no H1, more than one, or one that is not `title`. |
| `playbook.section` | the body or the section | A required section is missing, repeated, or out of order. |
| `playbook.command` | the command | A fence line is not a command this repository has. |
| `playbook.duplicate-scope` | the page | Two pages declare the same scope. |
| `playbook.missing-scope` | `.` | A scope has no page. |

## Fixtures and tests

`test/fixtures/maintenance-playbooks/` holds the representative cases:

- `valid/development.md` — a complete version 1 page.
- `invalid/` — one page for every page-level refusal: an unknown key, a wrong version, an unknown scope, a wrong type,
  a missing field, no front matter, malformed YAML, a wrong H1, repeated and missing sections, and commands this
  repository cannot run.
- `expected.json` — the exact code, line, and column of each problem.

`test/maintenance-playbooks-spec.test.ts` checks the fixtures against this note, the reader, and the published schema.
`test/maintenance-playbooks.test.ts` checks the five real pages with the repository's own commands and links.
`test/verified-change/maintenance-playbooks.test.ts` is case `acc-0214-maintenance-playbooks`: it packs and installs the
package and runs the scenario twice from the installed binary.

## Verification

The epic ships before the 0.2.14 version cut, so `release/scope.json` names the three work items now and the release
epic that bumps `package.json` keeps them. The committed proof is:

| Case | What it proves | Committed proof |
| --- | --- | --- |
| `acc-0214-maintenance-playbooks` | From the installed tarball, the five pages pass the contract, CONTRIBUTING links each one, and every `mizzen` command they name answers `--help`; two runs print the same bytes. | `test/verified-change/maintenance-playbooks.test.ts` |
