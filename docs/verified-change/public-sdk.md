# Public SDK entry points

Status: version 1, specified for 0.2.10 (`0210-public-sdk`, #2067, #2083, #2084, #2085). This note fixes the public
contract: two package subpaths, `@velella/mizzen/producer` and `@velella/mizzen/consumer`, that a clean project imports
directly. Neither requires a `dist/` deep import, and neither adds a contract of its own — each re-exports the engine's
own producer, consumer, evidence, and permissions modules.

An external generator and an external consumer should reach the same functions a consumer of the compiled package
reads, from one stable name. The subpaths are that name. They do not build a site, parse Markdown, render, load a
theme, read the clock, or reach the network; a function that does one of those stays out of the entry.

## Version boundary

Each entry reports the SDK versions it exposes, and they are the same integer constants the contracts entry publishes:

- `PRODUCER_SDK_VERSION` is `1`, on `@velella/mizzen/producer`;
- `CONSUMER_SDK_VERSION` is `1`, on `@velella/mizzen/consumer`;
- `EVIDENCE_VOCABULARY_VERSION`, `EVIDENCE_REPORT_INTEROP_VERSION`, and `POLICY_DECISION_VERSION` are `1` on both.

A change to what a subpath exports, to a function's input or output meaning, or to a diagnostic code bumps the SDK
version it belongs to. Adding a function that keeps these shapes and codes is additive and keeps version 1. A removal
or a changed meaning is a new SDK version; a caller that reads an older entry keeps the older version it installed.

## Public subpaths

The package export map names four runtime subpaths beside the entry and the manifest:

| Subpath | What it is |
| --- | --- |
| `@velella/mizzen` | `version` only. |
| `@velella/mizzen/contracts` | The frozen contract types and the integer version constants, type-only plus the constants. |
| `@velella/mizzen/producer` | The producer, evidence, and permissions surface (§ Producer). |
| `@velella/mizzen/consumer` | The read-only consumer, evidence, and permissions surface (§ Consumer). |
| `@velella/mizzen/reports` | `collectDoctorRun`, unchanged. |

`test/contracts-import.test.ts` builds the package and imports each subpath the way a consumer does, so the table
above is checked against the artifact.

## Producer

`@velella/mizzen/producer` exports:

| Group | Exports |
| --- | --- |
| Assembly | `produceChangeEnvelope`, `produceKnowledgeBundle`, `writeKnowledgeBundle` |
| Validation and canonical bytes | `parseChangeEnvelope`, `canonicalChangeEnvelope`, `readPortableKnowledgeBundle`, `verifyPortableKnowledgeBundle`, `knowledgeBundleText` |
| Evidence | `readEvidenceReport`, `readEvidenceVocabulary`, `createClaimCoverage`, `claimCoverageJson`, `claimCoverageHtml`, `createUnknownEvidenceMap`, `unknownEvidenceJson`, `unknownEvidenceHtml`, `reconcileUnknownEvidenceMaps` |
| Permissions | `parseAccessPolicy`, `parseAccessPolicyText`, `defaultAccessPolicy`, `accessPolicyFingerprint`, `decideAccess`, `denialOf`, `portableDecisionOf`, `replayPolicyDecisions`, `canonicalPolicyDecisionReport`, `ACCESS_POLICY_VERSION`, `ACCESS_STAGES` |
| Versions | `PRODUCER_SDK_VERSION`, `EVIDENCE_VOCABULARY_VERSION`, `EVIDENCE_REPORT_INTEROP_VERSION`, `POLICY_DECISION_VERSION` |

The producer, evidence, and permissions contracts themselves keep their own notes ([Producer SDK](producer-sdk.md),
[Evidence vocabulary](evidence-vocabulary.md), [Evidence report interop](evidence-report-interop.md),
[Portable policy decisions](policy-decision-spec.md)). This entry adds no rule to any of them.

## Consumer

`@velella/mizzen/consumer` exports the read-only half. It writes nothing and imports no renderer:

| Group | Exports |
| --- | --- |
| Read, verify, diff | `readKnowledgeSnapshot`, `verifyKnowledgeSnapshot`, `diffKnowledgeSnapshots` |
| Manifest reader and verifier | `readPortableKnowledgeBundle`, `verifyPortableKnowledgeBundle` |
| Public projection | `publicDeclarationOf`, `publicSpan`, `REDACTED_RATIONALE`, `REDACTED_CITATION` |
| Evidence | `readEvidenceReport`, `readEvidenceVocabulary`, `createClaimCoverage`, `claimCoverageJson`, `claimCoverageHtml`, `createUnknownEvidenceMap`, `unknownEvidenceJson`, `unknownEvidenceHtml`, `reconcileUnknownEvidenceMaps` |
| Permissions | `parseAccessPolicy`, `parseAccessPolicyText`, `defaultAccessPolicy`, `accessPolicyFingerprint`, `decideAccess`, `denialOf`, `portableDecisionOf`, `ACCESS_POLICY_VERSION`, `ACCESS_STAGES` |
| Versions | `CONSUMER_SDK_VERSION`, `EVIDENCE_VOCABULARY_VERSION`, `EVIDENCE_REPORT_INTEROP_VERSION`, `POLICY_DECISION_VERSION` |

The consumer's read, verify, and diff keep the [Consumer SDK](consumer-sdk.md) contract. The producer's writer and
assembly functions are deliberately absent from the consumer entry, so a read-only consumer cannot import a function
that writes a file.

## Unknown inputs

An input that names a field the version 1 contract does not define is refused at that field's JSON Pointer, with the
delegated contract's own code, before any document is assembled or written:

| Input | Code | Example path |
| --- | --- | --- |
| A producer change input | `change-envelope.unknown-key` | `/extra` |
| A producer bundle input | `knowledge-bundle.unknown-key` | `/extra` |

The SDK never drops an unknown field and returns a partial document. Every problem keeps the `{ path, code, message }`
shape, where `path` is a JSON Pointer and `message` is one sentence that says what to write instead.

## Diagnostics and source positions

Every refusal a subpath returns carries a stable code and a source position:

- a producer problem is positioned by JSON Pointer in its input, and the envelope and bundle codes are the ones the
  contracts define, such as `change-envelope.evidence-unknown` and `knowledge-bundle.invalid-policy`;
- an evidence report problem carries the `SourcePos` of the fault inside the report text when the format gives one;
- a permissions problem carries the JSON Pointer of the offending policy member;
- a consumer problem is positioned at the JSON Pointer in the manifest, with the three directory-level codes
  `consumer-sdk.missing`, `consumer-sdk.unreadable`, and `consumer-sdk.invalid-json` at the empty pointer.

## Acceptance evidence

`test/verified-change/public-sdk.test.ts` (`acc-0210-public-sdk`) compiles the package, packs the tarball a consumer
installs, unpacks it into a clean project's `node_modules/@velella/mizzen`, and imports `@velella/mizzen/producer` and
`@velella/mizzen/consumer` by subpath — never a `dist/` deep import. From that clean project it:

- builds the checked-in change and bundle and compares their bytes to the fixtures;
- verifies the bundle offline, reads evidence offline, and decides an allow on a read request;
- refuses a change input with an unknown field at `/extra` with `change-envelope.unknown-key`;
- runs the scenario twice and requires byte-identical output, then records the test id, commit, and tarball SHA-256.

`test/contracts-import.test.ts` pins the export map and proves each subpath resolves from the built package.
`test/producer-sdk.test.ts` covers the unknown-input rejection in the source tree. An absent or unexecuted case fails
the release gate.
