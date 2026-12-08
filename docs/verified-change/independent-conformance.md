# Independent Producer and Consumer Conformance

Status: version 1, specified for 0.2.12 (`0212-independent-conformance`, #2161, #2179, #2180, #2181). This note fixes the
public contract for the two conformance kinds this release adds to `mizzen conformance`; the independent producer and
consumer compile into the package behind that command.

A conformance run answers one question: does every checked-in fixture still produce the outcome its manifest declares? The
[Public Change Conformance](change-conformance.md) note already fixes the manifest, the report, and the `envelope`,
`bundle`, and `chain` checks. This note adds two kinds that answer the harder question — does the contract hold *from
outside the engine*? — and a command line, a schema, and fixtures that make the answer observable.

The value is that a check which calls the engine's own parser only proves the engine agrees with itself. The `producer`
and `consumer` kinds run an implementation written from this note and the contracts, importing no engine parser, and
**cross-check** it against the engine. A case passes only when both agree; when they disagree the case fails with
`change-conformance.disagreement`, so the run cannot pass by agreeing with itself.

## Version boundary

This release adds no new manifest or report version. `CHANGE_CONFORMANCE_VERSION` stays `1`: the manifest's `kind` is
already an open string, so a new kind is additive, and the report's shape does not change. A case that names `producer`
or `consumer` on a build that does not implement it is `unexecuted` and fails, exactly as any unknown kind does. A change
to what the new kinds mean, to their fixtures, or to the report's fields bumps the version as the base note says.

The independent implementation lives in `src/verification/independent.ts`. It imports only `node:crypto` and re-derives
canonical JSON, SHA-256, the snapshot and envelope ids, and the bundle's sorted-entry, policy, and reference rules from
the written contracts. The runner lives in `src/verification/conformance.ts`; the package entry stays `version` only.

## The two kinds

### `producer`

A `producer` fixture is one producer input, the shape `produceChangeEnvelope` accepts: a `source`, explicit `base` and
`target` file-hash maps, a `scope`, `evidence`, and `acceptance`, with no derived ids. The independent producer derives
the snapshot and envelope ids from the canonical body, and the run compares its id and problem codes to the engine's.

### `consumer`

A `consumer` fixture is a bundle wrapper, an object with `document`, one Portable Knowledge Bundle manifest, and `files`,
a map from entry path to UTF-8 text — the same wrapper a `bundle` fixture uses. The independent consumer reads the
manifest, checks its keys, version, digest, sorted entries, and resolved references, then hashes every file it names.
The run compares its derived id and problem codes to the engine's.

## Expectations

The two new kinds are judged by the same expectations the base note defines:

| Expectation | Passes when |
|---|---|
| `valid` | the check accepts the fixture and reports no problem |
| `invalid` | the check refuses the fixture with at least one problem |
| `tampered` | a refusal names a tamper code, such as `knowledge-bundle.content-mismatch` |
| `version-mismatch` | a refusal names a version code, such as `knowledge-bundle.version` |
| `visibility-restricted` | a `consumer` bundle verifies, its policy is not public, and every entry is `restricted` |

When a case names `codes`, every named code must appear in the observed codes. Because the run also requires the
independent check and the engine to agree, a case that meets its expectation through a disagreement still fails.

## Report and command

The report is unchanged: `version`, every case sorted by id, and `passed`. Each case carries its `id`, `kind`,
`expectation`, `fixture`, `status`, sorted unique `codes`, and positioned `problems`. No fixture content is copied, so a
restricted entry's bytes cannot leak through the run.

```text
mizzen conformance <manifest.json> [--format markdown|json]
```

`--format markdown` is the default; `--format json` writes canonical JSON with one trailing LF. Exit `0` when every case
passed, `1` when any failed, was missing, or was unexecuted, and `2` when the manifest cannot be read, is not JSON, or
does not match the version-1 schema. The same manifest and fixtures give byte-identical output in both formats.

## Diagnostics

The two new kinds reuse every code the base note lists and add the one that proves independence:

| Code | Reported at | When |
|---|---|---|
| `change-conformance.disagreement` | the case | the independent check and the engine report a different id or a different code set |
| `change-conformance.invalid-fixture` | the case | a `consumer` wrapper has no `document` or carries a non-text `files` value |

The independent checks report the contracts' own codes — `change-envelope.*` and `knowledge-bundle.*` — positioned by
JSON Pointer, exactly as the engine does. A disagreement is positioned at the case (`""`), because it is a difference
between two implementations, not a fault in the fixture.

## Fixtures

`test/fixtures/verified-change/independent-conformance/` holds the cases:

| Fixture | Kind | Expected |
|---|---|---|
| `producer-valid.json` | `producer` | a complete change assembles; the independent id equals the engine's |
| `producer-invalid.json` | `producer` | an acceptance that cites missing evidence is refused with `change-envelope.evidence-unknown` |
| `consumer-valid.json` | `consumer` | a complete bundle verifies; the independent id equals the engine's |
| `consumer-tampered.json` | `consumer` | one entry's bytes changed, refused with `knowledge-bundle.content-mismatch` |
| `consumer-restricted.json` | `consumer` | a non-public bundle with only restricted entries verifies; no content reaches the report |
| `consumer-version-mismatch.json` | `consumer` | bundle version 2 is refused with `knowledge-bundle.version` |
| `independent-conformance.json` | — | the version-1 manifest naming all six cases |
| `expected.json` | — | the passed report's version, result, and per-case status and codes |

`test/independent-conformance-spec.test.ts` (`acc-0212-independent-conformance-1`) proves the independent producer and
consumer agree with the engine on every fixture. `test/independent-conformance.test.ts`
(`acc-0212-independent-conformance-2`) covers the runner directly, including the disagreement path.
`test/verified-change/independent-conformance.test.ts` (`acc-0212-independent-conformance-3`) installs the tarball in a
clean project and runs the manifest twice, requiring byte-identical output and recording the case id, commit, and tarball
SHA-256.
