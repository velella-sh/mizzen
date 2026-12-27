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

Commit `package.json` and `package-lock.json`. Keep your existing theme. Lateen `0.2.8` is the published theme the
compatibility check was run with; the release workflow compares with its pinned Lateen `v0.2.6` checkout. Node 24 or
later is still required.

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
public-output differences in one review report. The committed `fixtures/compat-0.2.13/` records the baseline (`197`
files, `33` canonical links, `2` redirect rules, and `31` sitemap URLs) checked by `test/compat-0.2.13.test.ts`. The
release workflow reruns the comparison on the exact candidate tarball and uploads the report.

The `0.2.14` candidate writes the same public output as `0.2.13` — zero missing, changed, or added files, canonicals,
redirect rules, sitemap URLs, and no effective-configuration difference — and its only reported additions are two CLI
options (`--certify` on `reproduce`, `--soak` on `verify`), five new schemas, one additive field on
`build-report.schema.json`, the version 2 `security-review.schema.json` with its additive `dependency-audit` check, and
55 new contract types. No command, option, schema, or contract type was removed. The package export map is unchanged,
and the theme contract stays major `1` and minor `12`. `release/scope.json` records, for each feature of this release,
the public acceptance case or test that proves it; the release workflow runs those cases from the installed tarball and
again from the exact npm version.

## Final security review (`final-security-review`)

- **Public entry:** `mizzen doctor`, `SECURITY_REVIEW_VERSION = 2`, and `schema/security-review.schema.json`.
- **What changed:** the threat model, sandbox, providers, imports, and dependencies were reviewed; the `dependency-audit`
  check joins the `untrusted-dependency` boundary. The release security test feeds the measured footprint, budget, and
  pack file list to the `dependency-audit` and `tarball-files` checks, while `mizzen doctor` runs the built-output
  review.
- **Migration:** none. Version 1 reports keep reading; a version 2 report adds one check.
- **Case:** `acc-0214-final-security-review`.
- **Example:**

```sh
npx mizzen doctor .
npm audit --json
```

## Official performance baseline (`final-performance-baseline`)

- **Public entry:** `bench/budget.json`, `bench/history/performance-baseline.json`, `PERFORMANCE_BASELINE_VERSION = 1`,
  and `node scripts/bench-baseline.ts`.
- **What changed:** the official baseline records cold, warm, one-record, memory, search, and gateway costs and gates a
  regression or missing baseline at its budget key.
- **Migration:** none. The existing data budgets keep their meaning.
- **Case:** `acc-0214-final-performance-baseline`.
- **Example:**

```sh
node scripts/bench-baseline.ts
```

## Public contract freeze (`contract-freeze`)

- **Public entry:** `mizzen agent schema`, `schema/contract-freeze.schema.json`, and `CONTRACT_FREEZE_VERSION = 1`.
- **What changed:** `mizzen agent schema contract` and the API snapshot publish the frozen contract versions; an addition
  is compatible, while an unannounced removal or version change is refused at the baseline entry.
- **Migration:** none.
- **Case:** `acc-0214-contract-freeze`.
- **Example:**

```sh
npx mizzen agent schema contract --format json
```

## Deprecation closure (`deprecation-closure`)

- **Public entry:** `DEPRECATION_CLOSURE_VERSION = 1` and `schema/deprecation-ledger.schema.json`.
- **What changed:** every deprecated public entry must have a ledger record with a replacement, removal release, and
  this guide as its migration; the 0.2.14 ledger is empty.
- **Migration:** none.
- **Case:** `acc-0214-deprecation-closure`.
- **Example:**

```sh
node --test test/verified-change/deprecation-closure.test.ts
```

## Deterministic output certification (`determinism-certification`)

- **Public entry:** `mizzen reproduce --certify <report>...`, `DETERMINISM_CERTIFICATION_VERSION = 1`.
- **What changed:** recorded builds from different operating systems, Node versions, locales, and time zones are
  verified and compared together; a differing output diverges, and a self-inconsistent record is refused. The build
  report also records `environment.os`.
- **Migration:** none. Additive environment fields keep `build-report` version 1.
- **Case:** `acc-0214-determinism-certification`.
- **Example:**

```sh
npx mizzen reproduce --certify linux.json darwin.json windows.json
```

## Operations and maintenance playbooks (`maintenance-playbooks`)

- **Public entry:** `docs/recipes/playbooks/`, `MAINTENANCE_PLAYBOOKS_VERSION = 1`, and
  `schema/maintenance-playbooks.schema.json`.
- **What changed:** five versioned procedures — development, regression, performance, incident, and release — live
  under `docs/recipes/playbooks/`, each with checked sections and commands, and `CONTRIBUTING.md` links all five.
- **Migration:** none.
- **Case:** `acc-0214-maintenance-playbooks`.
- **Example:**

```sh
node scripts/playbooks.ts
```

## Support and backport policy (`support-policy`)

- **Public entry:** `SECURITY.md`, `support/matrix.json`, `SUPPORT_POLICY_VERSION = 1`, and
  `schema/support-matrix.schema.json`.
- **What changed:** the support matrix lists supported releases, Node.js `>=24`, the support period, and security
  backports, and `scripts/support-policy.ts` checks it against `SECURITY.md` and `package.json`.
- **Migration:** none. The matrix gains the `0.2.14` release entry and keeps `0.2.13`.
- **Case:** `acc-0214-support-policy`.
- **Example:**

```sh
node scripts/support-policy.ts
```

## Debt closure (`debt-closure`)

- **Public entry:** `DEBT_CLOSURE_VERSION = 1`, `schema/debt-ledger.schema.json`, and `npm run debt`.
- **What changed:** every `shortcut:` marker in scope is recorded in the checked-in ledger as resolved or scheduled with
  an owner and rationale, and a hidden or missing marker fails at its source location.
- **Migration:** none.
- **Case:** `acc-0214-debt-closure`.
- **Example:**

```sh
npm run debt
```

## Stability candidate (`stability-candidate`)

- **Public entry:** `mizzen verify <dir> --soak <report>` and `STABILITY_CANDIDATE_VERSION = 1`.
- **What changed:** a built real site is verified against its manifest and a version 1 soak report from continuous
  builds; every scenario must pass or be skipped with a reason, and the candidate output digest must equal the soak
  reference.
- **Migration:** none. It is a new option on `verify`.
- **Case:** `acc-0214-stability-candidate`.
- **Example:**

```sh
npx mizzen verify dist --soak .mizzen/soak.json
```
