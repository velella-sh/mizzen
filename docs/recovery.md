# Recovery without state loss

Status: version 1, specified for 0.2.13 (`0213-recovery-assurance`, #2240, #2241, #2242, #2243). This note fixes the
public contract. The runtime lives in `src/recovery/report.ts`, `src/recovery/run.ts`, and `src/recovery/rollback.ts`;
the frozen types ship from `@velella/mizzen/contracts` with `RECOVERY_VERSION` and `RECOVERY_RECEIPT_VERSION`, and the
JSON schemas ship as `schema/recovery.schema.json` and `schema/recovery-receipt.schema.json`.

A build and a migration leave state behind: a cache lock, a cache entry, a staging folder, a replaced output, or an
import journal. A process that dies can leave that state half-written. `mizzen reproduce` runs one recovery pass before
it reads a report: it moves abandoned state into quarantine, never deletes it, and writes a versioned record of what it
did. Healthy state stays exactly where it is.

## Public entry points

```bash
mizzen reproduce <report> [dir] --out dist --theme <dir>
mizzen reproduce [dir] --recover
mizzen reproduce --rollback <receipt> [dir]
```

- The first form recovers, preflights, rebuilds, and compares as before. Its text and JSON output now include the
  recovery pass, and it exits `1` when an action failed even if the rebuild itself succeeded.
- `--recover` runs only the pass. It reads no report and builds nothing, so a project whose migration died can be
  cleaned before it has a build report.
- `--rollback` reads the receipt a pass wrote and puts the quarantined bytes back. It writes nothing but those paths.

## Files

| File | When | Meaning |
| --- | --- | --- |
| `.mizzen/recovery.json` | every pass | The versioned `RecoveryReport`: the outcome and one action per hazard. |
| `.mizzen/recovery-receipt.json` | only when the pass moved something | The versioned `RecoveryReceipt`: every move from its original path to quarantine. |
| `.mizzen/recovery/<id>/…` | only when the pass moved something | The quarantine. Each action's bytes keep their original relative path below a stable 16-character id. |

The report and receipt are not publishable. They are left out of the build hash, like the build report and the
invalidation plan next to them.

## Hazards

| Hazard | What recovery does |
| --- | --- |
| `cache-lock` | Moves a cache `.lock` or `.lock.recover` whose recorded owner is dead, or whose owner was never recorded and is older than the grace period. A lock whose owner is alive is `preserved`. |
| `cache-staging` | Moves a cache staging or backup folder (`.tmp-*`, `.old-*`) older than two minutes. A fresh folder may belong to a live build, so it is `preserved`. |
| `cache-entry` | Moves an entry folder whose manifest is unreadable, whose checksum does not match, whose recorded blob is missing or truncated, or whose format this engine does not read. Healthy entries and every blob are left alone. |
| `build-staging` | Moves a build staging folder (`.<out>-build-*`) beside the output when it is older than two minutes. |
| `build-replaced` | When the output folder is missing and exactly one `-replaced` folder exists, restores that complete output to the output folder first. Otherwise moves an old replaced folder aside. Two replaced folders with no output are `failed` (`recovery.build-ambiguous`): recovery never guesses which one is the site. |
| `migration-journal` | Reads `.mizzen/import-journal.json`, moves exactly the files it names, then the journal itself. An owner that is still running is `preserved`; an unreadable journal is `failed`. |

Build recovery names paths relative to the site root, so it covers an output folder inside the site (for example
`dist` or `_site`). An output outside the site root is left to the build that owns it.

## Version boundary

- `RECOVERY_VERSION` and `RECOVERY_RECEIPT_VERSION` are `1`, exported from `@velella/mizzen/contracts` as integer
  constants.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with
  `recovery.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a hazard means, to the action set, or to an existing field bumps
  the version.
- The readers are `parseRecoveryReport(value)` and `parseRecoveryReceipt(value)`. Each returns either the document or a
  list of `{ path, code, message }` problems positioned by JSON Pointer, and never both.

## Report shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `outcome` | yes | `clean` when there was nothing to handle, `recovered` when every found hazard was handled, `failed` otherwise. It must match the actions. |
| `actions` | yes | Every action, sorted by hazard then path. |
| `receipt` | when a move was made | `.mizzen/recovery-receipt.json`. |

An **action** is `{ id, hazard, status, path }`, plus `quarantine` when `status` is `recovered`, and `code` and `pos`
when the action names a reason or a location.

- `id` is the hazard and the affected path (`cache-lock:.mizzen/cache/.lock`), so two equivalent runs name the same
  action.
- `hazard` is one of the six ids above.
- `status` is `recovered` when state was moved, `preserved` when a live owner kept it, and `failed` when it could not be
  handled.
- `path` is the affected path relative to the site root, with `/` separators and no `..` segment.
- `quarantine` is where the moved bytes now live, relative to the site root. It is required on `recovered` and absent
  otherwise.
- `code` is a stable diagnostic code. `pos` is a 1-based source position at a preserved or failed path.

## Receipt shape

The receipt is `{ version, id, actions, moves }`.

- `id` is the SHA-256 of the sorted action ids and the moves, so an equivalent pass writes the same id.
- `actions` names the action ids the receipt belongs to, sorted.
- A **move** is `{ from, to, kind }`: the original site-relative path, the quarantine that now holds it, and
  `quarantine` (moved aside) or `restore` (a replaced output put back).

`mizzen reproduce --rollback <receipt>` reverses every move in order, but only when the quarantine still holds the
bytes and the original path is free. An original path that a later build or edit made healthy is `preserved`, never
overwritten. A `restore` move is never reversed, because removing the output recovery repaired would lose healthy
bytes; rollback returns quarantined state, not the broken state. A missing or malformed receipt exits `2`.

## Diagnostics

The readers report every problem they find before deciding, and a shape problem stops the document.

| Code | When |
| --- | --- |
| `recovery.type` | The document, or one field, has the wrong JSON type. |
| `recovery.version` | `version` is not 1. |
| `recovery.unknown-key` | A field version 1 does not name. |
| `recovery.outcome` | `outcome` is unknown or does not match the actions. |
| `recovery.action` | An action has a bad id, hazard, status, path, quarantine, code, or receipt path. |
| `recovery.duplicate-action` | An action id appears twice. |
| `recovery.pos` | A position is not five whole numbers of at least 1 with the end not before the start. |
| `recovery.receipt` | The receipt or one move has a bad id, action, path, or kind, or lists a value twice. |

The runtime uses stable codes of its own, and every failed action carries one:

| Code | Meaning |
| --- | --- |
| `recovery.cache-lock-abandoned` | An abandoned cache lock moved to quarantine. |
| `recovery.cache-lock-guard-abandoned` | An abandoned break guard moved to quarantine. |
| `recovery.cache-lock-live` | A live owner kept its lock. |
| `recovery.cache-staging-abandoned` | An abandoned cache staging folder or blob moved. |
| `recovery.cache-entry-corrupt` / `-incompatible` | A corrupt or foreign cache entry moved. |
| `recovery.build-interrupted` / `recovery.build-leftover` | A staging or replaced build folder moved. |
| `recovery.build-restored` | A complete replaced output was put back. |
| `recovery.build-ambiguous` | Two replaced outputs with no output folder; nothing was moved. |
| `recovery.migration-interrupted` / `-active` / `-invalid` | An import journal was recovered, preserved for a live owner, or refused. |
| `recovery.*-unmovable` | The quarantine could not be created; the source stays where it was. |

## Determinism

The report and receipt have no timestamp, absolute path, host name, or unordered map. Actions sort by hazard then
path, and the quarantine name is a digest of the hazard and path. Two equivalent runs in fresh copies write identical
report and receipt bytes with one trailing LF.

## Fixtures and tests

`test/fixtures/verified-change/recovery/` holds the representative cases:

- `report-clean.json` — nothing to do.
- `report-recovered.json` — one recovered action for every hazard, with a receipt.
- `report-failed.json` — an invalid migration journal, positioned.
- `report-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.
- `receipt-ok.json` and `receipt-invalid.json` — one valid move and one value for every receipt diagnostic.

`test/recovery-spec.test.ts` checks the fixtures against the contract and both published schemas.
`test/recovery.test.ts` drives every hazard, preservation, ambiguity, deterministic bytes, and rollback.
`test/recovery-cli.test.ts` runs `mizzen reproduce` with planted state, `--recover`, and `--rollback`, including every
usage error. `test/import-journal.test.ts` pins the migration journal. `test/verified-change/recovery-assurance.test.ts`
is case `acc-0213-recovery-assurance`: it packs the tarball, records its SHA-256, installs it into a clean project, and
runs the scenario twice from the installed binary, confirming deterministic recovery from the artifact a user installs.
