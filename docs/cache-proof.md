# Cache correctness

Status: version 1, specified for 0.2.11 (`0211-cache-proof`, #2122, #2142, #2143, #2144). This note fixes the public
contract. The engine that runs the proof lives in `src/pipeline/cache-proof.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `CACHE_PROOF_VERSION`, and the JSON schema ships as
`schema/cache-proof.schema.json`.

A whole-build cache is worth having only if it can never change the bytes a build writes. `mizzen reproduce
--cache-proof` is the public record of that promise: it builds a site, records the finished output through the same
`writeCache` a later build uses, and restores it through the same `restoreCache`, under every hazard a real cache meets.
It writes the versioned `CacheProofReport` to `.mizzen/cache-proof.json` beside the site. The file is not publishable
and is left out of the build hash, like the build report and the invalidation plan next to it.

## Version boundary

- `CACHE_PROOF_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with
  `cache-proof.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a hazard means, to the set of hazards, or to an existing field
  bumps the version.
- The reader is `parseCacheProofReport(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `digest` | yes | SHA-256 of the reference output: `path\0sha256` of every file, sorted by path, hashed once more. |
| `scenarios` | yes | Every hazard, in canonical order; one entry per hazard id. |

A **scenario** is `{ id, status }`, plus `reason` when it missed, `digest` and `files` when it restored, and `pos` when
it failed.

- `id` is `clean-hit`, `missing-entry`, `corrupt-manifest`, `corrupt-file`, `incompatible-format`, `symlink-entry`,
  `interrupted-write`, `concurrent-readers`, or `fuzz-tamper`.
- `status` is `restored` when the reference bytes came back, `missed` when the entry was refused, `skipped` when the
  platform cannot exercise the hazard (a Windows host without the symlink privilege), and `failed` otherwise.
- `reason` is `missing`, `corrupt`, or `incompatible`, the same three reasons `restoreCache` reports; a `missed`
  scenario always names one.
- `note` says why a `skipped` scenario could not run; a `skipped` scenario always names one.
- `digest` is the SHA-256 of the bytes a `restored` scenario published, which must equal the report's `digest`.
- `pos` is `{ file, line, column, endLine, endColumn }`, 1-based, naming the cache file a `failed` scenario points at.

## What a report promises

- **A cache may cost a build its speed, never its bytes.** Every hazard either restores the reference bytes exactly or
  refuses the entry as a miss. A `failed` scenario is a cache that would have handed a build wrong output, and the CLI
  exits `1` on it.
- **A miss is clean.** An absent entry, a corrupt manifest, a corrupt blob, a foreign format, or an entry that threw
  while it was read leaves the build to run cold. It never restores a partial or blended entry.
- **A hazard is proven, not assumed.** The fuzz scenario refuses every mutated byte and fails if no mutation was
  actually refused; the concurrency scenario fails if no reader ran; the symlink scenario restores a link to the
  reference blob and refuses a link to other bytes.
- **Byte-identical for equivalent builds.** Scenarios are in canonical order, every digest is computed the same way,
  and the run reads no clock, no network, and no unordered map — so two equivalent builds write the same report bytes,
  with one trailing LF.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
report.

| Code | When |
| --- | --- |
| `cache-proof.type` | The document, or one field, has the wrong JSON type. |
| `cache-proof.version` | `version` is not 1. |
| `cache-proof.unknown-key` | A top-level field version 1 does not name. |
| `cache-proof.digest` | The report's `digest`, or a restored scenario's, is not 64 lowercase hex characters. |
| `cache-proof.scenario` | A scenario has an unknown id or status, an unknown key, a bad digest or files count, no digest when it restored, no reason when it missed, or no note when it skipped. |
| `cache-proof.pos` | A position is not five whole numbers of at least 1 with the end not before the start. |
| `cache-proof.duplicate-scenario` | A hazard id appears twice. |
| `cache-proof.missing-scenario` | A hazard this version names is missing from the report. |

## Fixtures and tests

`test/fixtures/verified-change/cache-proof/` holds the representative cases:

- `report-ok.json` — a clean run: five hazards restored the reference digest, four refused their entry, none failed.
- `report-skipped.json` — the symlink hazard is `skipped` on a platform that refuses to create a link; the note says
  why, and the report still passes.
- `report-failed.json` — one hazard published bytes that differ, one restored the wrong digest, and one reader was
  refused; the report the CLI must exit `1` on.
- `report-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.

`test/cache-proof-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/cache-proof-diagnose.test.ts` runs the real CLI: a clean build proves every hazard, two equivalent builds write
byte-identical reports, `--format json` prints the file's own bytes, and a site with an error is refused before a
proof is written. `test/verified-change/cache-proof.test.ts` is case `acc-0211-cache-proof`: it packs the tarball,
records its SHA-256, installs it into a clean project, and runs the scenario twice from the installed binary,
confirming the proof from the artifact a user installs.
