# Deprecation Closure

Status: version 1, shipped in 0.2.14 (`0214-deprecation-closure`, epic [#2268](https://github.com/velella-sh/mizzen/issues/2268),
work items #2269, #2270, #2271). The contract is [src/contracts/deprecation.ts](../src/contracts/deprecation.ts), the
reader and check are [src/stability/closure.ts](../src/stability/closure.ts), the published shape is
[schema/deprecation-ledger.schema.json](../schema/deprecation-ledger.schema.json), and the checked-in ledger is
`test/fixtures/verified-change/deprecation-closure/ledger-0.2.14.json`.

A release may deprecate a CLI command, a checked-in schema, or an SDK export, but it may not remove one silently. This
contract is the record that closes each deprecated path: what a consumer moves to, the first release that may remove
the entry, and the upgrade guide that carries the migration. It joins the checked-in public
[stability contract](./verified-change/stability-contract.md) and the [upgrade guide](./upgrade-0.2.14.md), so the
machine-readable promise and the migration a person reads cannot drift apart.

The ledger and the check are deterministic and offline. They sort every list, read no clock and no network, and point
each refusal at the JSON Pointer that justifies it, so the same documents always give the same report.

## Version boundary

`DEPRECATION_CLOSURE_VERSION` is `1`, exported from `@velella/mizzen/contracts`. Every parsed ledger and every closure
report carries `version: 1`.

- Additive fields and new helper functions keep version 1.
- A change to what a field, a status, or a problem code means, or to the report order, bumps the version.
- The ledger version is separate from the package version: the package version is the release that closes the paths,
  and the ledger version says how to read the document.

The contract types live in `src/contracts/deprecation.ts` and are type-only. The implementation lives in
`src/stability/closure.ts`, next to the stability reader it is checked against.

## Shape

```ts
interface DeprecationLedger {
  readonly version: 1;
  readonly package: string;                 // the release that closes these paths, e.g. "0.2.14"
  readonly entries: readonly DeprecationEntry[];
}

interface DeprecationEntry {
  readonly surface: "cli" | "schema" | "sdk";
  readonly id: string;                      // command, schema name, or SDK export
  readonly replacement: string;             // what a consumer moves to, as surface:id
  readonly removeIn: string;                // the first release that may remove it
  readonly migration: string;               // the upgrade-guide document, such as docs/upgrade-0.2.14.md
}
```

An entry is identified by `surface` and `id` together, the same key the stability snapshot compares by. Two entries
with the same identity are refused, so one record never silently overwrites another. `entries` is written sorted by
surface then id.

`parseDeprecationLedger` returns either a ledger with no problems or problems and no ledger. It never returns a
partially valid ledger.

## What the check promises

`closeDeprecations(ledger, snapshot, guide)` takes a parsed ledger, the parsed stability snapshot it describes, and the
text of the upgrade guide. For every entry it records:

- the snapshot must hold the same identity and mark it `deprecated`, or the record is stale;
- the snapshot entry must name a `replacement`;
- the snapshot's `removeIn` must equal the ledger's, so a consumer reads one removal version;
- the ledger's `replacement` must be an identity the snapshot publishes;
- the upgrade guide must name the deprecated identity in a code span, so the migration exists where the ledger says it does.

Then every snapshot entry marked `deprecated` must have a ledger record. A deprecated entry with no record has no
replacement, no removal release, and no migration a consumer can follow, which is exactly the silent removal the
contract exists to prevent.

Each ledger entry gets one closure row, `closed` when all five checks passed and `open` otherwise, sorted by surface
then id. `passed` is true exactly when there are no problems.

## Diagnostics

Every problem is `{ path, code, message }`; `path` is a JSON Pointer and `""` is the whole document. Parse problems point
at the ledger they read; closure problems point at the ledger record or the snapshot entry that broke the promise.

| Code | Path | Meaning |
| --- | --- | --- |
| `deprecation.type` | the value | The document or an entry is not an object, or `entries` is not a list. |
| `deprecation.version` | `/version` | The ledger version is not 1. |
| `deprecation.package` | `/package` | The package is not a release version like `0.2.14`. |
| `deprecation.unknown-key` | `/<key>` or `/entries/<i>/<key>` | A field version 1 does not name; it is refused, never dropped. |
| `deprecation.surface` | `/entries/<i>/surface` | The surface is not `cli`, `schema`, or `sdk`. |
| `deprecation.id` | `/entries/<i>/id` | The id is empty or not a string. |
| `deprecation.replacement` | `/entries/<i>/replacement` | The replacement is not `surface:id`, or it is the deprecated identity itself. |
| `deprecation.remove-in` | `/entries/<i>/removeIn` | The removal version is not a release version. |
| `deprecation.migration` | `/entries/<i>/migration` | The migration is not a relative Markdown path. |
| `deprecation.duplicate-entry` | `/entries/<i>` | The identity appears more than once. |
| `deprecation.stale` | `/entries/<i>` | The snapshot does not mark the recorded identity deprecated. |
| `deprecation.snapshot-replacement` | snapshot `/entries/<i>` | The deprecated entry names no replacement. |
| `deprecation.snapshot-remove-in` | snapshot `/entries/<i>` | The snapshot and the ledger declare different removal versions. |
| `deprecation.unknown-replacement` | `/entries/<i>/replacement` | The replacement is not an entry the snapshot publishes. |
| `deprecation.missing-migration` | `/entries/<i>/migration` | The upgrade guide does not name the deprecated identity. |
| `deprecation.unrecorded` | snapshot `/entries/<i>` | A deprecated entry has no ledger record. |

A refusal always returns no ledger or no passing report. A consumer cannot mistake a failure for an empty set of deprecations.

## Unknown input

The reader is closed: an unknown top-level or entry field is `deprecation.unknown-key` at its path, an unknown surface
is `deprecation.surface`, and a value of the wrong type is `deprecation.type`. Nothing is guessed, defaulted, or
silently dropped.

## The 0.2.14 record

The public stability snapshot for `0.2.13` marks every entry `active`, so the `0.2.14` ledger is empty: nothing is
deprecated, nothing is removed, and no migration is owed. The checked-in ledger is paired with
`test/fixtures/verified-change/contract-freeze/stability-0.2.13.json` and [upgrade-0.2.14.md](upgrade-0.2.14.md), and
the check passes with no closure rows. The release epic regenerates the snapshot for the published surface; a new
deprecation must arrive with its ledger record and its guide section in the same change.

## Fixtures and tests

`test/fixtures/verified-change/deprecation-closure/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `ledger-0.2.14.json` | the release record: no deprecated entry, in canonical bytes |
| `ledger-valid.json` | one deprecated SDK export, its replacement, removal release, and migration |
| `stability-valid.json` | the snapshot it closes: the export deprecated at `0.3.0`, its replacement active |
| `guide-valid.md` | an upgrade guide that names the deprecated identity and its replacement |
| `ledger-invalid.json` | one value for every refusal the reader has |

`test/deprecation-closure-spec.test.ts` parses the fixtures, validates the valid documents against the published
schema, exercises every closure verdict, and checks the release scope. `test/verified-change/deprecation-closure.test.ts`
is case `acc-0214-deprecation-closure`: it packs and installs the tarball, records its SHA-256, and runs the same
scenario twice from the installed package.

## Regenerating the ledger

The ledger is written by hand from the stability snapshot's deprecated entries and serialized with
`serializeDeprecationLedger`, which sorts entries, so two runs write identical bytes. When an entry is removed after its
`removeIn`, delete its record in the release that removes it; the snapshot no longer holds it, and a leftover record is
`deprecation.stale`.
