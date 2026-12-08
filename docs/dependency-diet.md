# Dependency and package footprint

Status: version 1, specified for 0.2.11 (`0211-dependency-diet`, #2151, #2152, #2153). This note fixes the public
contract. The engine that reads and checks the report lives in `src/runtime/footprint.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `DEPENDENCY_FOOTPRINT_VERSION`, and the JSON schema ships as `schema/footprint.schema.json`.

The footprint has two public entry points, both npm's: `npm audit` names every advisory that reaches the package through
its dependency tree, and `npm pack --dry-run` names every file the tarball would publish and its size. The report rolls
both observations into one versioned `DependencyFootprint` document, and a committed budget (`footprint/budget.json`)
turns it into a gate. `npm run footprint` measures the checkout through both commands and fails on a finding; the readers
and the check are the one place the shape and the codes live, so `mizzen`, a test, and a consumer refuse the same
document the same way.

## Version boundary

- `DEPENDENCY_FOOTPRINT_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A key version 1 does not name is refused with `footprint.unknown-key` instead of
  being guessed or dropped.
- An additive field keeps version 1. A change to what a field means bumps the version.
- The readers are `readDependencyFootprint(value)` and `readDependencyFootprintBudget(value)`. Each returns either the
  value or a list of `{ path, code, message }` problems positioned by JSON Pointer, and never both.
- `footprintFromNpm(audit, pack)` builds a report from the two npm documents and reads it back through the same reader.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `audit` | yes | `{ counts, advisories }`: what `npm audit` reported. |
| `pack` | yes | `{ files, bytes, unpackedBytes, groups }`: what `npm pack --dry-run` reported. |

An **audit** carries `counts` — `info`, `low`, `moderate`, `high`, `critical`, and their `total` — and one `advisory` per
affected package: `{ name, severity, range, direct, via }`. `via` is the chain the advisory reaches the tree through.

A **pack** carries the tarball's `files` count, its packed `bytes`, its `unpackedBytes`, and one `group` per top-level
entry: `{ path, files, bytes }`. `path` is the entry's first segment, or `(root)` for a file beside `package.json`, so the
published set is observable from a handful of rows rather than the full file list.

## Budget

`footprint/budget.json` is read by `readDependencyFootprintBudget` and checked by `checkDependencyFootprint`:

- `audit.max` allows a count per severity and for the total. An advisory above its allowance is `footprint.audit-count`.
- `pack.maxFiles`, `pack.maxBytes`, and `pack.maxUnpackedBytes` cap the tarball: `footprint.pack-files`,
  `footprint.pack-bytes`, and `footprint.pack-unpacked-bytes`.
- `pack.required` names the entries the tarball must carry (`footprint.pack-missing`); `pack.allowed` names the only ones
  it may carry, so a file that leaked into the package is `footprint.pack-unexpected`.
- `pack.groupMaxFiles` caps how many files one entry may carry (`footprint.pack-group-files`).

Findings are sorted by path then code, so two checks of the same report agree.

## Diagnostics

The readers report every problem before deciding, sorted by path then code, and a shape problem stops the document.

| Code | When |
| --- | --- |
| `footprint.type` | The document, or one field, has the wrong JSON type. |
| `footprint.version` | `version` is not 1. |
| `footprint.unknown-key` | A field version 1 does not name. |
| `footprint.audit` | An audit or one of its parts is malformed. |
| `footprint.advisory` | An advisory has no name, an unknown severity, no range, a non-boolean `direct`, or a bad `via`. |
| `footprint.count` | A count is not a whole number of at least 0. |
| `footprint.pack` | A pack or one of its parts is malformed. |
| `footprint.group` | A group has no path, non-count files, or non-count bytes. |
| `footprint.audit-budget` | The audit budget is not an object with `max`. |
| `footprint.pack-budget` | The pack budget is not an object with the limits and entry lists. |
| `footprint.budget` | A budget number or entry is malformed. |

## DOMPurify and the dependency diet

The DOMPurify advisory (GHSA-hrxw-jjj6-2g2j and its siblings) reaches the product only through the theme's `mermaid`
dependency, never through this engine: `@velella/mizzen` carries no `dompurify` in its own tree, and the theme resolves a
patched `dompurify@3.5.1`, which clears every open advisory. The gate keeps that true — an advisory above its allowance
fails `npm run footprint`, and the checked-in `footprint-with-advisory.json` fixture pins exactly that failure — and it
holds the published tarball to a size and file budget, so a stray file or a growing bundle is caught instead of shipped.

## Fixtures and tests

`test/fixtures/verified-change/dependency-diet/` holds the representative cases:

- `footprint-clean.json` — a measured footprint: no advisory, and the package's real published groups.
- `footprint-with-advisory.json` — the same footprint carrying the DOMPurify `high` advisory; the budget refuses it.
- `footprint-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.
- `npm-audit-clean.json`, `npm-audit-advisory.json` — the `npm audit --json` shapes the report is built from.
- `expected.json` — the pinned groups, counts, and the exact code and path of each problem and finding.

`test/dependency-diet-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/dependency-diet-check.test.ts` measures a real `npm pack --dry-run` and runs the gate: a clean package passes, an
advisory package fails with the audit codes, and a saved report checks without measuring again.
`test/verified-change/dependency-diet.test.ts` is case `acc-0211-dependency-diet`: it packs the tarball, records its
SHA-256, extracts it as a consumer receives it, and runs both public entry points twice, confirming byte-identical
reports from the artifact a user installs.
