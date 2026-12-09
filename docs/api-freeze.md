# API Stability and Deprecation

Status: version 1, specified for 0.2.12 (`0212-api-freeze`, #2160, #2176, #2177, #2178). This note fixes the public
contract. The runtime that reads a package's exports and answers compatibility lives in `src/api/snapshot.ts`; the
frozen types ship from `@velella/mizzen/contracts` with `API_SNAPSHOT_VERSION`, and the JSON schema ships as
`schema/api-snapshot.schema.json`. The two public entry points are `snapshotPackage` and `checkApiCompatibility`.

A release promises a set of exports a consumer can import and call. This contract is one versioned snapshot of that set,
and one check that answers a single question: does a candidate release break a promise the baseline never announced? It
does not invent a second policy. It joins the checked-in public [stability contract](./verified-change/stability-contract.md):
a removal or a signature change passes only when the baseline stability snapshot deprecated that entry, named its
replacement, and the candidate release reached the declared removal version.

The snapshot and the check are deterministic and offline. They sort every list, read no clock and no unordered map, and
point each refusal at the JSON Pointer of the snapshot entry that justifies it, so the same two documents always give the
same report.

## Version boundary

`API_SNAPSHOT_VERSION` is `1`, exported from `@velella/mizzen/contracts`. Every parsed snapshot, every parse result, and
every compatibility report carries `version: 1`.

- Additive snapshot fields and new helper functions keep version 1.
- A change to what a surface, a kind, or a change kind means, to the report order, or to a diagnostic code bumps the
  contract version.
- The snapshot version is separate from the package version: the package version is a semver string on the snapshot, and
  the contract version says how to read the document.

The contract types live in `src/contracts/api-snapshot.ts` and are type-only. The implementation lives in
`src/api/snapshot.ts`, so the package entry stays `version` only and the public subpaths stay `.`, `./contracts`,
`./producer`, `./consumer`, `./reports`, and the rest of the export map. A consumer reads the compiled module from the
installed package, as the acceptance test does.

## Shape

```ts
interface ApiSnapshot {
  readonly version: 1;
  readonly package: string;                 // the release whose exports this is, e.g. "0.2.11"
  readonly entries: readonly ApiEntry[];
}

interface ApiEntry {
  readonly surface: "cli" | "schema" | "sdk";
  readonly id: string;                      // command phrase, schema file name, or <subpackage>:<export>
  readonly kind: "function" | "class" | "interface" | "type" | "enum" | "variable" | "namespace" | "command" | "schema";
  readonly signature?: string;              // normalized arguments or signature, when the declaration states one
}
```

An entry is identified by `surface` and `id` together, the same key the stability contract compares by. An SDK export's
id is `<subpackage>:<name>`, so `./producer:readKnowledgeSnapshot` is never confused with the consumer's export of the
same name; the `.` subpath's exports carry no prefix. `entries` is written sorted by surface then id, so two runs over
the same package are byte-identical.

`snapshotPackage` reads three surfaces from one built package: every value export under each `package.json` `exports`
subpath (resolving `export { … } from "./x.ts"` through the declaration file it names, so a barrel keeps the signature
of the module that declares it), every checked-in `schema/*.json` by its file name, and every command line the engine's
own registry documents. A type-only export is not part of the callable surface and is not repeated here; a change to a
contract type's shape is a build-time change that `scripts/release-compat.ts` already compares.

## What a report promises

```ts
interface ApiReport {
  readonly version: 1;
  readonly baseline: string;
  readonly candidate: string;
  readonly passed: boolean;                 // true exactly when problems is empty
  readonly changes: readonly ApiChange[];   // sorted by surface, id, then kind
  readonly problems: readonly ApiSnapshotProblem[];
}

interface ApiChange {
  readonly surface: string;
  readonly id: string;
  readonly change: "added" | "removed" | "changed";
  readonly breaking: boolean;               // a removal or a changed signature
  readonly announced: boolean;              // the stability snapshot deprecated it, named a replacement, and removeIn was reached
  readonly path: string;                    // /entries/<i> in the baseline, or the candidate for an addition
}
```

`changes` names every added, removed, and changed export. An addition is `breaking: false` and `announced: true`. A
removal or a changed signature is `breaking: true`; it is `announced: true` only when the baseline stability snapshot
deprecated that identity, named a replacement, and the candidate version reached its `removeIn`. `passed` is true exactly
when `problems` is empty, so an announced removal is still visible in the report without failing it.

`checkApiCompatibility` takes two already-parsed snapshots and the baseline stability snapshot. Parse both first, so an
invalid document is a parse problem rather than a report about unclear input.

## Diagnostics

All codes start with `api.`. Parse problems point at the document they read; compatibility problems point at the baseline
entry that broke the promise.

| Code | Reported at | When |
| --- | --- | --- |
| `api.type` | the document or an entry | the value is not an object, `entries` is not an array, or an entry is not an object |
| `api.version` | `/version` | the snapshot speaks a version this build does not read |
| `api.package` | `/package` | `package` is not a release version like `0.2.11` |
| `api.unknown-key` | `/<key>` or `/entries/<i>/<key>` | the document or an entry names a field version 1 does not |
| `api.surface` | `/entries/<i>/surface` | `surface` is not `cli`, `schema`, or `sdk` |
| `api.id` | `/entries/<i>/id` | `id` is not a non-empty string |
| `api.kind` | `/entries/<i>/kind` | `kind` is not one of the nine this version names |
| `api.signature` | `/entries/<i>/signature` | `signature` is present but empty |
| `api.duplicate-entry` | `/entries/<i>` | two entries share one `surface` and `id` |
| `api.unannounced-breaking` | baseline `/entries/<i>` | a removed or changed export the stability snapshot still declared active |
| `api.missing-replacement` | baseline `/entries/<i>` | a removed or changed export the stability snapshot deprecated without a replacement |
| `api.early-removal` | baseline `/entries/<i>` | a removed or changed export before the declared removal version |

A refusal always returns no snapshot or no passing report. A consumer cannot mistake a failure for an empty surface.

## Fixtures and tests

`test/fixtures/verified-change/api-snapshot/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `baseline-0.2.11.json` | three commands, two schemas, and two SDK exports; the surface a candidate must keep |
| `candidate-compatible.json` | removes the export the stability fixture deprecated at 0.3.0 and adds one; announced and allowed |
| `expected-compatible.json` | the version-1 report for the baseline and `candidate-compatible.json` |
| `candidate-announced.json` | removes the announced export without adding; announced and allowed |
| `candidate-breaking.json` | removes `cli:doctor` without deprecating it; refused as unannounced |
| `candidate-early.json` | removes the deprecated export at 0.2.12; refused as early |
| `candidate-changed.json` | changes `sdk:consumer:readKnowledgeSnapshot`'s signature; refused as unannounced |
| `candidate-missing-replacement.json` | removes a deprecated schema with no replacement; refused |
| `stability-0.2.11.json` | the stability snapshot the check joins with: three active commands, one active schema, one deprecated schema, one active export, one deprecated export with a replacement and `removeIn` |
| `snapshot-invalid.json` | one shape problem for every refusal the reader makes |

`test/api-snapshot-spec.test.ts` pins the fixtures and the expected report, validates the valid documents against the
published schema, and checks the invalid document's positioned problems. `test/api-snapshot.test.ts` exercises the runtime
in process: it snapshots a synthetic package, resolves a barrel re-export to the signature of the module that declares
it, and covers each verdict of the check. `test/verified-change/api-snapshot.test.ts` (`acc-0212-api-freeze`) compiles
the package into a temporary folder and deep-imports the compiled `dist/api/snapshot.js` — the same artifact a consumer
installs — to run the same fixtures from a clean project.

## Release acceptance

`acc-0212-api-freeze` compiles with `tsc -p tsconfig.build.json` into a temporary folder and imports the compiled
`dist/api/snapshot.js` from a clean project outside the repository, with no engine source import and no network. The
observed result:

- `API_SNAPSHOT_VERSION` is `1` in the installed contracts entry;
- a parsed snapshot serializes to its own checked-in bytes, and the compatible candidate returns exactly
  `expected-compatible.json` and passes;
- the breaking candidate returns `api.unannounced-breaking` at its baseline entry, and the early, changed-signature, and
  missing-replacement candidates each return their own code;
- the same input gives the same report twice, and two snapshots of one package are byte-identical.
