# Upgrade to 0.2.14

An existing `0.2.13` docs or data site needs no content migration. Every change in `0.2.14` is opt-in or internal:
keeping your Markdown, `mizzen.yml`, navigation, theme, and pinned version builds the same pages at the same URLs. A
build still opens no network connection unless you configure one.

If you are coming from `0.2.12` or earlier, read the [0.2.13 upgrade notes](upgrade-0.2.13.md) first.

## Update and check

After `0.2.14` is published, update the engine in the site's project:

```sh
npm install --save-dev @velella/mizzen@0.2.14
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Commit `package.json` and `package-lock.json`. Keep your existing theme. Node 24 or later is still required.

## What stays the same

- Existing CLI commands and flags keep their meaning and exit codes.
- Markdown pages, front matter, navigation, and their URLs keep working.
- Report formats keep their `version`: a consumer reads the engine revision from `version` in `@velella/mizzen`.
- Contract versions keep their boundaries: an additive change keeps the version, and a breaking one follows the
  deprecation path below.

## Deprecations and removals

No public entry is deprecated in `0.2.14`, and nothing is removed. A version-0 stability snapshot is still migrated by
`migrateStabilitySnapshot`; it is not deprecated.

A later release that deprecates a command, schema, or SDK export must record it in the checked-in
`DeprecationLedger` (`test/fixtures/verified-change/deprecation-closure/`) with its replacement, the first release that
may remove it, and this guide as its migration. The ledger is closed against the release's stability snapshot, so a
deprecated entry without a record, a replacement the snapshot does not publish, a removal version the snapshot does
not declare, or a migration this guide does not name fails the check. The contract is
[deprecation-closure.md](deprecation-closure.md) at `DEPRECATION_CLOSURE_VERSION` `1`.

A removal is refused unless the baseline snapshot deprecated the entry, named a replacement, and the candidate release
reached `removeIn`; `stability.unannounced-breaking`, `stability.missing-replacement`, and `stability.early-removal`
name the reason at the baseline entry.

## Compatibility evidence

The published baseline is `@velella/mizzen@0.2.13`. `scripts/release-compat.ts` builds the committed compatibility site
with that package and with the candidate tarball and reports URL, effective-configuration, CLI, contract-surface, and
public-output differences in one review report. `release/scope.json` records, for each feature of this release, the
public acceptance case or test that proves it.
