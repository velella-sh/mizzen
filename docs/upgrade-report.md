# Low-touch upgrades

An upgrade is low-touch when the engine tells you exactly what to change, where, and what needs nothing. The upgrade
report is one versioned JSON document that answers that for the window between the Mizzen version a site pins in its
`package.json` and the version running. `mizzen doctor` reports its findings and includes the whole document in
`--format json`, so the same run that checks a site also says what an upgrade requires.

The contract is version `1` (`UPGRADE_REPORT_VERSION`), its frozen types ship from `@velella/mizzen/contracts`, and its
schema is `schema/upgrade-report.schema.json`.

## What the report names

- `from` — the version the site declares, `package.json` as its source, and the `pos` of the range, so a reader edits
  the line the report means. A site that declares nothing has `source: "none"` and an empty `version`.
- `to` — the running engine and its version.
- `status` — `current` when the two versions agree, `upgrade` when they differ, `unknown` when the site declares no
  readable version.
- `steps` — exactly one step per scope, in canonical order.
- `diagnostics` — every finding, each with a stable `upgrade.*` code and, when the problem is in a file, its position.

## Scopes and steps

An upgrade can touch six areas, and the report names every one so a `none` is a promise rather than an omission:

| Scope | What an action there means |
| --- | --- |
| `package` | Change the `@velella/mizzen` range in `package.json`. |
| `config` | Change a key in `mizzen.yml`. |
| `content` | Change a page's front matter, body, or links. |
| `theme` | Change the theme's layouts, components, or declared contract. |
| `outputs` | Change an output or the files it writes. |
| `contracts` | Change an import from `@velella/mizzen/contracts` or another exported subpath. |

Each step's `status` is `required`, `optional`, or `none`. A `current` site reports `none` for every scope. A site one
release behind reports `required` for `package` and `none` everywhere else: the only manual work is the version bump.
A site whose declared range cannot be read reports `required` for `package` with the reason at its own line.

## Codes

| Code | Severity | Meaning |
| --- | --- | --- |
| `upgrade.package-behind` | warning | The pinned version is older than the running engine; install the running version. |
| `upgrade.package-ahead` | warning | The pinned version is newer than the running engine; install the version this engine publishes. |
| `upgrade.package-unparseable` | error | The declared value is not a version this release reads, such as `latest` or `workspace:*`. |
| `doctor.upgrade-failed` | error | The upgrade check itself could not run. |

A warning never fails `mizzen doctor`. An error does, so a version the engine cannot interpret is refused instead of
guessed. A site with no `package.json`, or one that does not name `@velella/mizzen`, reports no finding and its JSON
envelope stays `{ "version": 1, "diagnostics": [...] }`.

## Reading a report

`parseUpgradeReport` accepts exactly version `1` and refuses anything else instead of guessing: an unknown key, a wrong
version, an unknown source, scope, step status, or severity, a step that is missing or duplicated, a malformed position,
and a `status` that disagrees with the two versions. It returns either the report or every positioned problem, never
both. `readUpgradeReport` reads one from a file and names an unreadable or non-JSON file with `upgrade-report.unreadable`
or `upgrade-report.json`.

## Determinism

The report is built from one file and the running engine. It reads no clock, no network, and no unordered map; steps are
written in scope order and diagnostics by code, then file, then line, then column. Two `mizzen doctor --format json`
runs over the same site print byte-identical documents.

## Evidence

- `test/fixtures/verified-change/upgrade-report/` holds a current report, a report behind one release, and one invalid
  document that pins a positioned problem for every shape the reader refuses.
- `test/upgrade-report-spec.test.ts` checks those fixtures against the reader and the published schema.
- `test/upgrade-report-doctor.test.ts` runs the report through `mizzen doctor`: a current site passes with a `current`
  window, a site one release behind passes with one warning at the dependency line, and an unreadable pin fails.
- `scripts/acceptance/upgrade-simplification.ts` is case `acc-0213-upgrade-simplification`, and
  `test/verified-change/upgrade-report.test.ts` runs it twice from the packed tarball, recording the test identifier,
  commit, and tarball SHA-256.
