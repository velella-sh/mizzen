# Lossless upgrades and migrations

Status: version 1, specified for 0.2.12 (`0212-migration-assurance`, #2162, #2182, #2183, #2184). This note fixes the
public contract. The runtime that compares two surfaces lives in `src/migration/assurance.ts`; the build and import
readers live in `src/migration/surface.ts` and `src/migration/import-assurance.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `MIGRATION_ASSURANCE_VERSION`, and the JSON schema ships as
`schema/migration-assurance.schema.json`.

An upgrade or a migration is lossless when it keeps four things: every address the site served, the content behind each
address, the order a reader meets them in, and a way back to the state before the change. Mizzen already proved each of
those in isolation — `mizzen diff` compares two builds, the compatibility baselines compare a release's bytes, and a
migration's accuracy report measures what a conversion carried. This contract makes the verdict one versioned document,
written by the two entry points the epic names: `mizzen diff --assurance` for two builds, and `mizzen import
--assurance` for a migration.

## Where it applies

`mizzen diff <a> <b> --assurance <file>` reads both built folders from their manifests and their `_redirects` files,
then writes the record to `<file>` and prints it. The command exits `1` when the change is not lossless. It is not valid
with `--base`, because a git ref is one folder built twice, not two built folders. A record is never overwritten: the
file is created with `wx`, so a stale record cannot hide a changed result.

`mizzen import <name> <dir> --assurance <file>` compares the source project each content page came from with the
generated project that answers at the mapping's URL, writes the record, and exits `1` when a page cannot be carried. It
is not valid with `--corpus`. Both commands write the same document, so an upgrade and a migration are one vocabulary.

The upgrade window itself — 0.2.9 through 0.2.12 — is checked against the committed compatibility baselines in
`fixtures/compat-0.2.9/` and `fixtures/compat-0.2.10/`. Building the same site with this checkout and running the
assurance against each recorded release proves the window, and `test/migration-assurance-chain.test.ts` is that check.

## Version boundary

`MIGRATION_ASSURANCE_VERSION` is `1` and ships from `@velella/mizzen/contracts`. Version 1 owns the field names below,
the four category names, and the `assurance.*` codes. An additive field keeps version 1; a change to what a field means,
or removing one, bumps it.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `source` | yes | `diff` for two builds, `import` for one migration. |
| `before` | yes | The surface of the state before the change. |
| `after` | yes | The surface of the state after it. |
| `categories` | yes | Exactly `urls`, `content`, `order`, `rollback`, in that order. |
| `findings` | yes | Every reason a category is not preserved, sorted by category, then path, then code. |
| `passed` | yes | True exactly when every category's status is `preserved`. |

A **surface** is `{ label, urls, hashes, redirects, fingerprint }`:

- `label` — what the report shows for this side; `before` and `after` for a diff, `source` and `generated` for an
  import, a release version for a recorded baseline. It never carries an absolute folder path.
- `urls` — every address this side answers, in published order, each once.
- `hashes` — each address's content hash, keyed by the address itself.
- `redirects` — the redirect rules this side carries, normalized to `from target 301` and sorted.
- `fingerprint` — the SHA-256 of the surface's addresses, hashes, and redirects as canonical JSON.

A **category** is `{ category, status, before, after, changed }`. `status` is `lost` when anything is gone, else
`changed` when anything differs, else `preserved`. `changed` is how many items differ.

A **finding** is `{ category, code, path, message }`. `code` is a stable `assurance.*` name, and `path` is the address
or source file that justifies it.

## What the contract promises

- **Addresses are compared by what a reader can reach.** An address the after side still serves is preserved; one it
  answers under a recorded move or a redirect is changed; one it answers nowhere is lost. A redirect from one address to
  another keeps the old address reachable, so rollback survives a move.
- **Content is compared by hash behind an address.** A page whose body changed is a changed content hash; a page with no
  after address lost its content. For an import the content digest is the page's measured fidelity — `full` is the
  promise, and an `approximate` or `manual` page is a changed one.
- **Order is the published order of the addresses both sides serve.** An address that keeps its neighbours is
  preserved; one that changes places is a changed order.
- **Rollback is two things.** The before surface must reproduce its own fingerprint, so a saved record proves which
  state it can restore; and every before address must stay reachable after the change, directly, under a move, or
  through a redirect. A dropped page with no redirect cannot be rolled back to.
- **`passed` fails closed.** It is true only when all four categories are `preserved`; a single lost address, changed
  body, reordered page, or unreachable rollback target fails it. Both commands exit `1` when it is false.
- **A record is deterministic.** The same two surfaces serialize to the same bytes: every list is sorted, the
  fingerprint ignores key order, and nothing reads the clock. Two runs over the same inputs write identical files.

## Diagnostics

The reader, `readMigrationAssurance(value)`, returns either the record or one `{ path, code, message }` problem
positioned by JSON Pointer, never both. A shape problem stops the record.

| Code | When |
| --- | --- |
| `assurance.invalid` | The document is not a JSON object. |
| `assurance.version` | `version` is not 1. |
| `assurance.unknown-key` | A record or surface field this version does not name. |
| `assurance.type` | A value is not the JSON type or count this version names. |
| `assurance.hash` | A content hash or fingerprint is not 64 lowercase hex characters. |
| `assurance.path` | A surface has a hash for an address it does not list. |
| `assurance.duplicate-url` | A surface lists one address twice. |
| `assurance.fingerprint` | The fingerprint does not reproduce from the surface's addresses, hashes, and redirects. |
| `assurance.category` | A category is out of order or names an unknown category. |
| `assurance.inconsistent` | `passed` disagrees with the categories. |

The comparison writes findings with their own stable codes: `assurance.url-moved`, `assurance.url-redirected`,
`assurance.url-lost`, `assurance.content-changed`, `assurance.content-lost`, `assurance.order-changed`,
`assurance.rollback-drift`, and `assurance.rollback-unreachable`.

## Fixtures and tests

`test/fixtures/verified-change/migration-assurance/` holds the representative cases:

- `diff-identical.json` — two builds of one site: every category preserved.
- `diff-lost.json` — a dropped page and an edited body: lost addresses and content, and a failed rollback.
- `import-kept.json` — a migration that keeps every address and adds a redirect: lossless.
- `invalid.json` — one value for every problem the reader refuses, with `expected.json` pinning each code and pointer.

`test/migration-assurance-spec.test.ts` is the contract case: it pins the version, validates the valid fixtures against
the published schema, checks the four categories, and proves every refused shape gives its own positioned code.

`test/migration-assurance-chain.test.ts` is the upgrade case: it builds the compatibility site once and proves 0.2.9 →
0.2.10, 0.2.9 → the candidate, and 0.2.10 → the candidate are lossless, and that the candidate publishes the same
addresses and bytes as each recorded release.

`test/migration-assurance-cli.test.ts` runs both entry points through the CLI: a lossless pair exits `0`, a dropped page
or changed body exits `1` with its findings, a record is written once, and an approximate import fails.

`test/verified-change/migration-assurance.test.ts` is case `acc-0212-migration-assurance-3`: it packs the tarball,
records its SHA-256, installs it into a clean project, and runs both entry points twice. The two runs write identical
records, a changed site is still called lossless, and a dropped page still fails.

## Release acceptance

The case is `acc-0212-migration-assurance-3`; the CLI case is `acc-0212-migration-assurance` in
`scripts/acceptance/cases.ts`. Its evidence is the test identifier, the commit, and the tarball SHA-256 the test
asserts, so a release summary can cite the exact artifact that passed.
