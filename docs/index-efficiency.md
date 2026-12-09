# Index and sync efficiency

Status: version 1, specified for 0.2.13 (`0213-index-efficiency`, #2228, #2229, #2230, #2231). The frozen types ship
from `@velella/mizzen/contracts` with `SEARCH_EFFICIENCY_VERSION`; the readers, serializers, and builder live in
`src/search-efficiency/report.ts`, the Pagefind cache in `src/search-efficiency/pagefind-cache.ts`, and the JSON schema
ships as `schema/search-efficiency.schema.json`.

A build makes one provider-neutral search index, stores it for the next sync, and reports what Pagefind cost:
`.mizzen/search-index.json` is the index a provider sync receives, and `mizzen build --diagnose` writes the report. The
Pagefind files themselves are unchanged; the build caches the index Pagefind wrote by a digest of the exact documents it
parsed, so an unchanged search surface returns those bytes without parsing them again.

## The public entry points

- `mizzen build` writes `.mizzen/search-index.json` at the site root, next to `mizzen.yml`: the version 1
  `SearchIndex` the build wrote. It is not a published file and is not part of the build hash. A read-only site root
  still publishes; a write that fails only costs the next sync the whole index.
- `mizzen build --diagnose` also writes `.mizzen/search-efficiency.json`: the version 1 report below, derived from the
  same index. A whole-build cache hit runs no outputs stage, so it leaves the report from the run that wrote the entry.
- `syncSearch` in `src/outputs/search-sync.ts` reads a `SearchIndex` as `previous`, sends only additions, updates, and
  deletions, and returns a receipt whose `digest`, `previousDigest`, and counts match the report's `index`,
  `previous`, and `change` for the same pair of indexes.

## The report

```json
{
  "version": 1,
  "index": { "version": 1, "digest": "<64 hex>", "documents": 3 },
  "pagefind": { "mode": "records", "records": 3, "reused": false },
  "previous": { "digest": "<64 hex>", "documents": 2 },
  "change": { "added": 1, "updated": 0, "deleted": 0, "unchanged": 2 }
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `index` | yes | `{ version, digest, documents }` for the index this build wrote. `digest` is the SHA-256 a provider sync names. |
| `pagefind` | yes | `{ mode, records, reused }`: `records` when the Pagefind output ran, `disabled` when it is off; `records` is how many documents it indexed; `reused` is true when the build returned Pagefind files already written for the same documents. |
| `previous` | yes | `{ digest, documents }` for the index `.mizzen/search-index.json` held before this build, or `null` when there was none. |
| `change` | yes | `{ added, updated, deleted, unchanged }` between `previous` and `index`, or `null` exactly when `previous` is `null`. |

The change is the same difference `diffIndex` sends to a provider, by stable document id: a new id is `added`, an id
with different bytes is `updated`, an id the new index no longer holds is `deleted`, and an identical id is
`unchanged`. So a report a build writes is a preview of the work the next sync does, without calling a provider.

## Version boundary

- `SEARCH_EFFICIENCY_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names above. A top-level or nested key version 1 does not name is refused with
  `search-efficiency.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a field means, to the order of `change`, or to the rule that a
  report compares two indexes or neither bumps the version.
- `readSearchEfficiencyReport(value)` returns either the report or a list of `{ path, code, message }` problems
  positioned by JSON Pointer, and never both. `readSearchIndex(value)` reads the stored index with the same rules.

## Pagefind cost

`src/outputs/search.ts` passes Pagefind the same documents it always did: the page's rendered body inside
`data-pagefind-body`, with the title as metadata, the section and a record's declared facets as filters, the declared
sort values, and the aliases, so a published site's `pagefind/` bytes do not change. What changes is when Pagefind runs:

- The output hashes the exact documents it would hand Pagefind. When the build has a cache folder, the files Pagefind
  wrote are stored by that SHA-256.
- A later build whose documents hash the same returns those files without running Pagefind; `pagefind.reused` records
  that, and the bytes are identical to a fresh run.
- The provider-neutral index is built once for the same build, `.mizzen/search-index.json` stores it, and the report
  reads that one value, so the model is not walked a second time for the documents a provider sync receives.

## Incremental sync

The build's index is the `previous` a sync reads:

```ts
import { readFileSync } from "node:fs";
import { syncSearch } from "@velella/mizzen/dist/outputs/search-sync.js";

const previous = JSON.parse(readFileSync(".mizzen/search-index.json", "utf8"));
const receipt = await syncSearch({ index, previous, target });
```

A repeat sync sends no document writes when the index did not move; only the verification query runs. The receipt
carries `digest`, `previousDigest`, and the same `counts` an efficiency report names under `change`. A different
`previousDigest` is how a consumer sees that it synced against another snapshot.

`diffIndex` keeps one SHA-256 per document instead of each document's canonical JSON, so comparing two indexes holds
64 bytes per id rather than a second copy of both indexes. `visibleIndex` reuses the source digest when the audience
drops no document; the digest covers the documents, not the audience.

## Diagnostics

| Code | Severity | When |
| --- | --- | --- |
| `search-efficiency.type` | error | The report, index, `pagefind`, `previous`, or `change` is not an object. |
| `search-efficiency.version` | error | `version` is not 1. |
| `search-efficiency.unknown-key` | error | A top-level, `index`, `pagefind`, `previous`, `change`, index, or document key version 1 does not name. |
| `search-efficiency.field` | error | `pagefind.mode` is not `records` or `disabled`, `reused` is not a boolean, or `change` is null exactly when `previous` is not (or the reverse). |
| `search-efficiency.digest` | error | A report digest is not 64 lower-case hexadecimal characters. |
| `search-efficiency.number` | error | A count is not a non-negative integer. |
| `search-efficiency.index-type` | error | The stored index is absent JSON it cannot read, or not an object. |
| `search-efficiency.index-version` | error | The stored index's `version` is not 1. |
| `search-efficiency.index-field` | error | The stored index's `audience` or `documents` is the wrong type. |
| `search-efficiency.index-digest` | error | The stored index's `digest` is not 64 lower-case hexadecimal characters. |
| `search-efficiency.index-document` | error | A stored document is not an object, or its `id`, `url`, `lang`, `title`, `text`, `block`, `version`, `visibility`, or `facets` is the wrong type. |
| `search-efficiency.previous-invalid` | warning | A build with a stored index that cannot be read reports it at `.mizzen/search-index.json:1:1` and treats the build as the first one. |
| `search.index-failed` | error | Pagefind refused a record or the index; the finding is at the page's own source position. |

The readers report every problem they find before deciding, sorted by path then code, and a shape problem produces no
document.

## Fixtures and tests

`test/fixtures/verified-change/index-efficiency/` holds the representative cases:

- `report-first.json` — a first build: Pagefind records, no previous index, no change.
- `report-incremental.json` — a reused Pagefind index, a previous digest, and one added document.
- `report-invalid.json` — one value for every report diagnostic, with its JSON Pointer.
- `index-valid.json` — a stored index with a public and an audience-only document.
- `expected.json` — the valid cases, the stored index, and the exact `[path, code]` of every invalid one.

`test/index-efficiency-spec.test.ts` is case `acc-0213-index-efficiency-1`: it reads the fixtures through the contract,
checks the published schema, and proves the builder counts the same difference a sync sends.
`test/index-efficiency-build.test.ts` is case `acc-0213-index-efficiency-2`: it builds a site twice, proves the report
and the stored index are deterministic, that a second build sees the first index as `previous`, that a changed page is
one `updated` document, that Pagefind reuses its files for the same documents, and that `syncSearch` sends every
document once and no writes on the repeat.
`test/verified-change/index-efficiency.test.ts` is case `acc-0213-index-efficiency-3`: it compiles and packs the
tarball, records its SHA-256, builds a clean site twice at two paths with the installed binary, and runs the installed
`syncSearch` twice from `.mizzen/search-index.json`, requiring byte-identical results and recording the case id,
commit, and tarball digest.

## Conformance

- One provider-neutral index per build: the stored index, the report, and a provider sync read the same documents.
- Pagefind's published bytes are unchanged from the previous release.
- An unchanged Pagefind input returns the files already written for it.
- A previous index is stored for the next sync; a repeat sync writes no document.
- The report is closed and deterministic: a key version 1 does not name, a wrong version, a malformed digest, or a
  count that is not a non-negative integer is a stable, positioned finding.
