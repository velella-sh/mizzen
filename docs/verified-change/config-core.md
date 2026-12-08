# Site configuration contract

Status: version 1, specified for 0.2.11 (`0211-config-core`, #2118, #2130, #2131, #2132). This note fixes the public
contract for `schema/config.schema.json` and `mizzen doctor`.

A site's settings are read once, from one file. `schema/config.schema.json` is the source of truth for three things that
used to be written in more than one place: **validation** (what a config may contain), **defaults** (what an absent key
means), and **resolution** (the `SiteConfig` a build reads). The loader compiles that schema, applies the defaults it
declares, resolves the document once, and reports every problem at its own position. `mizzen doctor` reads the same
resolution, so a site and its report can never disagree.

## Where it applies

The contract covers `mizzen.yml` at a site root, the file every build, check, preview, and doctor run loads. Every named
block is closed: `title`, `theme`, `collections`, `api`, `feeds`, `quality`, and the rest reject a key the schema does
not name, and an unknown key is always an **error**, never a warning. Three mappings are open on purpose and are not
unknown keys:

- `theme.options`, handed to the theme unread so the theme can validate it.
- `defaults[].values`, the front matter a folder applies to its pages.
- the record mappings of a collection, a feed, a calendar, or an API version, which are named by the site.

A missing file resolves to the schema's defaults with the folder name as `title` and reports nothing. A file that is not
a mapping, or is not valid YAML, is one finding at the first line that explains the failure.

## Version boundary

`CONFIG_CONTRACT_VERSION` is `1` and ships from `@velella/mizzen/contracts`. The schema publishes
`https://velella.sh/mizzen/schema/config.schema.json` as its `$id` and names the same version in its `$comment`.

Version 1 owns the closed shape of every block, the top-level `default` values, the open mappings above, and the
`config.*` codes below. A top-level change to a shape, to a default, to a code's meaning, or to the set of open mappings
raises the version. Adding a key, a nested setting, or a new resolution finding is additive and does not.

The defaults are not copied into the loader. `configDefaults()` reads the `default` of each top-level schema property
and the loader applies that value when a key is absent, so editing the schema is the only way to change a default. The
contract test asserts the loader applies exactly the defaults the schema declares.

## Resolution

One pass, in this order:

1. Parse the YAML with its line counter.
2. Validate the mapping against the schema with `ajv` in strict, all-errors mode.
3. Fill the defaults the schema declares.
4. Resolve cross-references the schema cannot see: a feed's collection, a calendar's date field, a join's source and
   key length, a derived rule's bands, API pagination, a public field, a SQLite query.
5. Report the resolved `SiteConfig` and the findings together.

Resolution is deterministic: the same bytes give the same config and the same findings, in the same order, with LF line
endings. The loader never reads the clock.

## Diagnostics

Each finding carries a stable `config.*` id, `error` severity, a message, an optional help line, and the file, line, and
column of the value it names. A key that contains `/` or `~` is decoded from its JSON Pointer and located at its own
node; it is not reported at line 1.

| Code | When |
| --- | --- |
| `config.invalid-yaml` | The file is not valid YAML. The position is the parse error. |
| `config.not-a-mapping` | The top level is a list or a scalar, not a mapping. |
| `config.unknown-key` | A closed block holds a key the schema does not name. The position is the key. |
| `config.invalid` | A value does not match the schema, or a mapping key does not match its `propertyNames` rule. |
| `config.as-of` | `asOf` has the `YYYY-MM-DD` shape but is not a real day. |
| `config.source-list` | A `source` list holds a URL, a database, or an NDJSON file, which need a collection of their own. |
| `config.api-collection` | The API publishes a collection the site does not declare. |
| `config.api-source` | `records` or `pagination` names a source that is not an http(s) URL, a JSON file, or a YAML file, as the key requires. |
| `config.api-records` | `pagination` is set without `records`, the path to the record array. |
| `config.api-stop` | `page` or `offset` pagination has no `stop` condition. |
| `config.api-page-size` | `stop: short` has no `pageSize` to compare a page against. |
| `config.api-cursor` | `cursor` pagination has no `cursor` path. |
| `config.api-next` | `next` pagination has no `next` path. |
| `config.feeds-collection` | A feed lists a collection the site does not declare. |
| `config.calendars-collection` | A calendar lists a collection the site does not declare. |
| `config.calendars-date-field` | A calendar event reads a field the collection does not declare as a date. |
| `config.derived-date-field` | A derived rule reads a field the collection does not declare as a date. |
| `config.derived-bands` | A derived rule's bands are not increasing, or a band other than the last has no `below`, or the last one has one. |
| `config.join-source` | A join reads a collection the site does not declare. |
| `config.join-key` | A join source matches a different number of key fields than the join. |
| `config.join-cycle` | The joins form a cycle, so no order can satisfy them. |
| `config.sqlite-query` | A SQLite query is not one read statement. |

The resolver also reports `toc.range` when `toc.min`/`toc.max` are outside 1 to 6 or `min` is above `max`; it is the one
finding outside the `config.` namespace. `schema/config.schema.json` documents the same keys and defaults that
`mizzen doctor` reads.

## Fixtures and tests

`test/fixtures/config-core/` holds the representative cases:

- `valid/minimal.yml` and `valid/full.yml` — a one-key site and one that sets every named block.
- `invalid/unknown-key.yml` and `invalid/nested-unknown-key.yml` — an unknown key at the top level and inside `theme`.
- `invalid/redirect-url.yml` — redirect keys that contain `/` and `~`, each with a value that is neither a site path nor
  an https URL, reported at its own line and column.
- `invalid/redirect-key.yml` — a redirect key that does not start with `/`, reported at the key.
- `invalid/not-a-mapping.yml` — a top-level list.
- `invalid/bad-yaml.yml` — an unclosed flow sequence.
- `expected.json` — the pinned codes, lines, and columns for each fixture.

`test/config-core-spec.test.ts` is the contract case: it pins the version and schema id, checks that every `config.*`
code in `src/` is in the contract and every contract code is emitted, checks that the loader applies exactly the
schema's defaults, parses every fixture to its pinned findings, and proves that a key with `/` or `~` keeps its own
position.

`test/config-core-doctor.test.ts` runs the real CLI: `mizzen doctor` reports a clean site without a config finding, and
a broken site's unknown key and bad redirect value once each, at their lines, in text and JSON.

`test/verified-change/config-core.test.ts` is case `acc-0211-config-core-3`: it packs the tarball, records its SHA-256,
installs it into a clean project, and runs `mizzen doctor` twice on a clean site and twice on a broken one. The clean
runs pass with identical bytes; the broken runs exit 1 with identical bytes, naming each finding at its line and column.

## Release acceptance

The case is `acc-0211-config-core-3`. Its evidence is the test identifier, the commit, and the tarball SHA-256 the test
asserts, so a release summary can cite the exact artifact that passed.
