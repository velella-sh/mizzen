# Three getting-started workflows

Status: version 1, specified for 0.2.10 (`0210-adoption-recipes`, #2071, #2095, #2096, #2097). This note fixes the
public contract. The starter reader lives in `src/cli/init.ts`; the version ships from `@velella/mizzen/contracts` as
`STARTER_CONTRACT_VERSION`, and the closed schema ships as `schema/starter.schema.json`.

Someone starting a site should get from an installed package to a working build without writing configuration or theme
code. Three workflows do that, each with the same two public entry points: `mizzen init --starter` copies a theme
starter into an empty folder, and the recipe under `docs/recipes/` names the minimal commands that follow.

| Workflow | Starter | What it proves | Recipe |
| --- | --- | --- | --- |
| Basic site | `docs` | A folder of Markdown, one `mizzen.yml`, and a theme build into a working site. | `docs/recipes/basic-site.md` |
| Data-driven site | `data` | A data file, a collection, and a template generate record pages and a list page. | `docs/recipes/data-driven-site.md` |
| Verified change | `docs` | A build is hashed and verified, and a recorded build reproduces byte for byte after an edit. | `docs/recipes/verified-change.md` |

## Version boundary

- `STARTER_CONTRACT_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the `starter.json` fields below. A field version 1 does not name is refused with
  `starter.unknown-key` instead of being guessed or dropped.
- An absent `starter.json` is valid: the starter declares no optional languages and lists its folder name only.
- An additive field keeps version 1. A change to what a field means, or a new field a reader must trust, bumps the
  version; a `version` other than `1` is refused with `starter.version`.

## Public entry point

`mizzen init --starter <name> [dir] [--theme <dir>] [--lang <a,b>]` copies the theme's `starters/<name>/` folder into
`dir` (default `.`). `mizzen init --list` names the starters the theme ships. The theme is resolved the way `build`
resolves it: `--theme`, else `theme.name` in the site config, else a `lateen` checkout beside the engine.

`docs/recipes/` holds one recipe per workflow. A recipe is copyable: install `@velella/mizzen` and `@velella/lateen`,
copy a starter, and run the named commands. The recipes use no repository checkout and no script outside the installed
package.

## Starter contract

`starter.json` sits at `starters/<name>/starter.json` in a theme. It is never copied into the site.

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | no | `1`. Absent means version 1. |
| `title` | yes | The starter's name in `mizzen init --list`. |
| `description` | yes | One line that says what the starter is. |
| `languages.default` | no | The language of the files that carry no language marker. |
| `languages.optional` | no | The languages a person may leave out: a list of `{ code, name, prefix }`. |

A file is in an optional language when its name is `<name>.<code>.<ext>` or when it sits under a top-level `<code>/`
folder, where `<code>` is declared in `languages.optional`. `--lang a,b` keeps only the named optional languages;
`--lang ""` keeps none. A code passed to `--lang` that the starter does not declare is refused.

The command copies in code-point order and refuses a target folder that is not empty, so two runs with the same inputs
write the same folder and never overwrite anything.

## Diagnostics

Every refusal carries a stable code and, when the problem is in `starter.json`, the source position of the field. A
reader never guesses at a field this version does not name.

| Code | Severity | Position | When |
| --- | --- | --- | --- |
| `starter.no-theme` | error | — | No theme was resolved and none was passed. |
| `starter.not-found` | error | — | The named starter is not one the theme ships. |
| `starter.document` | error | `starter.json:1:1` | The file is not valid JSON, or not a JSON object. |
| `starter.version` | error | `starter.json` `version` | `version` is present and is not `1`. |
| `starter.unknown-key` | error | the key | A key version 1 does not name, at any level. |
| `starter.type` | error | the field | A named field has the wrong JSON type. |
| `starter.required` | error | the field | `title` or `description` is missing or empty. |
| `starter.language` | error | the entry | An optional language is not `{ code, name, prefix }`, or a code repeats. |
| `starter.unknown-language` | error | `starter.json` `languages` | `--lang` names a language the starter does not declare. |
| `starter.target-not-empty` | error | — | The target folder holds files. |
| `starter.target-file` | error | — | The target exists and is not a folder. |

The same codes appear in `mizzen init --list`: a starter with a malformed `starter.json` is still listed by its folder
name, and the problem is reported instead of silently ignored.

## Fixtures and tests

`test/fixtures/verified-change/adoption-recipes/` holds the representative cases:

- `starter.valid.json` — the version 1 document with two optional languages.
- `starter.invalid.json` — one value for every refusal this version makes: a wrong version, an unknown key, a missing
  required field, a repeated language code, and a language field with the wrong type.
- `expected.json` — the exact code and position of each problem.

`test/adoption-recipes-spec.test.ts` checks the fixtures against this note, the reader, and the published schema.
`test/cli-init.test.ts` runs the command, and `test/verified-change/adoption-recipes.test.ts` is case
`acc-0210-adoption-recipes`: it installs the packed tarball into a clean project and runs the three workflows twice,
recording the case id, commit, and tarball SHA-256.

## Verification

The epic ships before the 0.2.10 version cut, so `release/scope.json` names the case now and the release epic that bumps
`package.json` keeps it. The committed proofs are:

| Case | What it proves | Committed proof |
| --- | --- | --- |
| `acc-0210-adoption-recipes` | A clean project installs the tarball, copies a starter, builds a basic site, generates a data-driven site, and verifies and reproduces a change; a second run writes the same bytes. | `test/verified-change/adoption-recipes.test.ts` |
