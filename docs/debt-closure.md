# Debt Closure or Scheduling

Status: version 1, shipped in 0.2.14 (`0214-debt-closure`, epic [#2284](https://github.com/velella-sh/mizzen/issues/2284),
work items #2285, #2286, #2287). The contract is [src/contracts/debt.ts](../src/contracts/debt.ts), the reader, scanner,
and review are [src/gates/debt.ts](../src/gates/debt.ts), the published shape is
[schema/debt-ledger.schema.json](../schema/debt-ledger.schema.json), and the checked-in ledger is
`test/fixtures/verified-change/debt-closure/ledger-0.2.14.json`.

A shortcut in the engine is a code comment whose content starts with `shortcut:`. It records a deliberate limit that a
future change must resolve or keep scheduling with an owner and a reason. This contract is the debt ledger that closes
every such marker: each one is either `resolved` after its marker left the source, or `scheduled` with an owner and a
rationale. The review outcome is `closed` when every recorded debt agrees with the source and no marker is hidden.

The ledger, scanner, and review are deterministic and offline. They sort every list, read no clock and no network, and
point every failure at its JSON Pointer or source location, so the same sources always give the same report.

## Version boundary

`DEBT_CLOSURE_VERSION` is `1`, exported from `@velella/mizzen/contracts`. Every parsed ledger and every review report
carries `version: 1`.

- Additive fields and new helper functions keep version 1.
- A change to what a field, a status, or a problem code means, or to the report order, bumps the version.
- The ledger version is separate from the package version: the package version is the release that closes the debt,
  and the ledger version says how to read the document.

The contract types live in `src/contracts/debt.ts` and are type-only. The implementation lives in `src/gates/debt.ts`,
next to the maintainability gates that read the same source tree.

## Scope and shape

The ledger's `scope` names the repository-relative source roots it covers. Version 1 of this repository covers `src`
and `test`; the scanner reads every `.ts` and `.tsx` file under those roots, sorted by path. A marker is a line of a
real comment (`//`, `/*`, `/**`, or `*`) whose comment content starts with `shortcut:`, including the JSX
`{/* shortcut: ... */}` form. The scanner reads comments through the shared source scanner, so prose that mentions a
shortcut inside a sentence, quoted strings, and template-literal bodies are not markers.

```ts
interface DebtLedger {
  readonly version: 1;
  readonly package: string;                 // the release that records this debt, e.g. "0.2.14"
  readonly scope: readonly string[];        // repository-relative source roots, e.g. ["src", "test"]
  readonly entries: readonly DebtEntry[];
}

interface DebtEntry {
  readonly id: string;                      // stable lowercase-hyphenated identifier
  readonly path: string;                    // repository-relative .ts or .tsx source path
  readonly line: number;                    // 1-based line of the marker
  readonly column: number;                  // 1-based column of the shortcut: token
  readonly status: "resolved" | "scheduled";
  readonly owner?: string;                  // required when scheduled
  readonly rationale?: string;              // required when scheduled
}
```

Every entry is positioned at its marker, so the ledger and the source agree on the exact location. `id` and the
`path:line:column` location are each unique. A `scheduled` entry requires a non-empty `owner` and `rationale`; a
`resolved` entry records that the marker is gone.

`parseDebtLedger` returns either a ledger with no problems or problems and no ledger. It never returns a partially
valid ledger.

## What the review promises

`reviewDebt(ledger, markers)` or `reviewDebtAt(root, ledger)` takes a parsed ledger and the markers
`scanShortcutMarkers` or `collectShortcutMarkers` found, refusing a scope root that is not a directory before scanning.
It reports one row per ledger entry and decides:

- a `scheduled` entry must sit on a `shortcut:` marker at its exact `path:line:column`, or the marker is missing;
- a `resolved` entry must find its marker gone, or the debt is still present;
- every marker must match a ledger entry, or it is a hidden shortcut.

The report's `outcome` is `closed` exactly when there are no problems. Any failure returns `open`, never a silently
empty set of debts.

`node scripts/debt.ts` (also `npm run debt`) reviews the checked-in ledger against the repository with the same
functions and exits `1` on any problem. It takes an optional ledger path, so a test can exercise its refusals.

## Diagnostics

Parse problems are `{ path, code, message }` with a JSON Pointer into the ledger. Review problems add `line` and
`column` and use the repository-relative source path in `path`.

| Code | Path | Meaning |
| --- | --- | --- |
| `debt.type` | the value | The document or an entry is not an object, or `entries` is not a list. |
| `debt.version` | `/version` | The ledger version is not 1. |
| `debt.package` | `/package` | The package is not a release version like `0.2.14`. |
| `debt.unknown-key` | `/<key>` or `/entries/<i>/<key>` | A field version 1 does not name; it is refused, never dropped. |
| `debt.scope` | `/scope`, `/scope/<i>`, `/entries/<i>/path`, or a scope root with `line` and `column` | A scope root is malformed, repeated, or not a directory under the repository root, or an entry path sits outside the scope. |
| `debt.id` | `/entries/<i>/id` | The id is empty or not lowercase words joined by dashes. |
| `debt.path` | `/entries/<i>/path` | The path is not a relative `.ts` or `.tsx` source path. |
| `debt.line` | `/entries/<i>/line` | The line is not a positive integer. |
| `debt.column` | `/entries/<i>/column` | The column is not a positive integer. |
| `debt.status` | `/entries/<i>/status` | The status is not `resolved` or `scheduled`. |
| `debt.owner` | `/entries/<i>/owner` | The owner is empty or missing on a scheduled entry. |
| `debt.rationale` | `/entries/<i>/rationale` | The rationale is empty or missing on a scheduled entry. |
| `debt.duplicate-id` | `/entries/<i>/id` | The id appears more than once. |
| `debt.duplicate-entry` | `/entries/<i>` | The same source location appears more than once. |
| `debt.missing-shortcut` | source `path`, `line`, `column` | A scheduled entry has no marker at its location. |
| `debt.resolved-shortcut` | source `path`, `line`, `column` | A resolved entry still has its marker in the source. |
| `debt.hidden-shortcut` | source `path`, `line`, `column` | A marker is not recorded in the ledger. |

## Unknown input

The reader is closed: an unknown top-level or entry field is `debt.unknown-key` at its path, an unknown status is
`debt.status`, and a value of the wrong type is refused at its field. Nothing is guessed, defaulted, or silently
dropped.

## The 0.2.14 record

The checked-in ledger records all 22 `shortcut:` markers under `src` and `test`, each scheduled with owner
`mizzen-maintainers` and the rationale from its comment. The review passes with no problems and every row is
`scheduled`. When a future change removes a shortcut, its entry becomes `resolved` with no marker; a new shortcut must
arrive with its scheduled entry in the same change or `npm run debt` fails at the marker's line and column.

## Fixtures and tests

`test/fixtures/verified-change/debt-closure/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `ledger-0.2.14.json` | the release record: every repository shortcut scheduled with an owner and rationale |
| `ledger-valid.json` | one scheduled entry and one resolved entry in canonical bytes |
| `ledger-invalid.json` | one value for every shape and scope refusal the reader has |
| `sample.ts.txt` | a source file whose `shortcut:` marker sits at the scheduled entry's location |

`test/debt-closure-spec.test.ts` parses the fixtures, validates the valid documents against the published schema,
exercises every review verdict, checks the release scope, and reviews the repository's own sources.
`test/verified-change/debt-closure.test.ts` is case `acc-0214-debt-closure`: it packs and installs the tarball, records
its SHA-256, and runs the same scenario twice from the installed package.
