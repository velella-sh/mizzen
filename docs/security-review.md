# Comprehensive security review

Status: version 2, specified for 0.2.14 (`0214-final-security-review`, #2256, #2257, #2258, #2259). This note fixes the
public contract. The engine that runs the review lives in `src/security/review.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `SECURITY_REVIEW_VERSION`, the JSON schema ships as
`schema/security-review.schema.json`, and `mizzen doctor` is the public entry point that runs it.

A release is only as trustworthy as the defenses it can prove. The review names the threat model the engine commits to
— the assets it protects, the trust boundaries an attacker must cross, and the assumptions a reader relies on — and the
outcome of every defense that model rests on. `mizzen doctor` runs the review over the site it just built; a release
records the same report next to the tarball evidence. A check whose status is `failed` is a defense that would have let
an attacker through, and the doctor exits `1` on it.

## Version boundary

- `SECURITY_REVIEW_VERSION` is `2`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 2 owns the field names below. A top-level field version 2 does not name is refused with
  `security-review.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 2. A change to what an asset, a boundary, or a check means, or to the set of checks,
  bumps the version.
- The reader is `parseSecurityReviewReport(value)`. It returns either the report or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Threat model

The report carries a fixed threat model, identical for every release until the version changes.

**Assets.** `published-bytes`, `private-content`, `credentials`, `host-filesystem`, and `host-network`, each with the
one-sentence promise the release makes about it.

**Boundaries.** `untrusted-content` (authored Markdown, front matter, imports), `untrusted-provider` (an external answer
provider through Ask Docs), `untrusted-dependency` (the published package and what it installs, guarded by
`tarball-files` and `dependency-audit`), and `untrusted-command` (a command or example a task asks the engine to run),
each naming the checks that guard it.

**Assumptions.** What the model assumes but does not itself enforce, so a reader knows where the guarantees stop: a host
supplies verified audiences, reads of the host are allowed in a confined run, a credential in the environment is the
host's to protect, and a tampered registry is outside the review.

## Checks

One check per id, in canonical order. `status` is `passed` when the promise held, `failed` when it broke, `skipped` when
the host cannot exercise it, and `not-applicable` when the input it needs is missing.

| Check | What it proves |
| --- | --- |
| `tarball-files` | The files `npm pack` publishes are public files only — no test, fixture, coverage, or CI folder, and no `.env`, key, or `.npmrc`. |
| `no-machine-path` | No published file carries the running machine's own home or temp folder. |
| `no-credential` | No published file carries an unambiguous live credential — a private key, a cloud access key, or a provider token. |
| `private-withheld` | A self-contained probe builds a site with a private page, a private record, and a `:::private` block, and finds none of them in the output — in HTML, the Markdown twin, `llms-full.txt`, the page JSON, the source map, the sitemap, or the search index. |
| `sandbox-filesystem` | The host can confine a run's writes; a host that cannot reports `skipped` with the reason rather than a boundary it did not get. |
| `sandbox-network` | The host closes a confined run's network, or reports why it cannot. |
| `redaction` | A machine path and a credential in free text come back replaced. |
| `uncited-refused` | An answer from an external provider with no valid citation is refused as `unsupported-answer`/`unknown`, so untrusted text never becomes a published claim. |
| `dependency-audit` | The advisory counts `npm audit` measured stay within the committed budget (`footprint/budget.json`); a tree over budget fails at `package-lock.json` with the advisories named. |

The `dependency-audit` check is fed the measured footprint and the budget by the release test, which runs `npm audit`;
`mizzen doctor` hands it neither, so there it is `not-applicable` and the audit stays a release-gate check
(`npm run footprint`).

A `failed` check carries a `detail` sentence, and — when it points at a file — a `pos` of `{ file, line, column,
endLine, endColumn }`, 1-based, so a reader opens the file instead of a summary.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
report.

| Code | When |
| --- | --- |
| `security-review.type` | The document, or the `checks` field, has the wrong JSON type. |
| `security-review.version` | `version` is not 2. |
| `security-review.unknown-key` | A top-level field version 2 does not name. |
| `security-review.threat-model` | An asset or boundary is malformed, names an unknown id, carries an unknown key, or an assumption is empty. |
| `security-review.missing-asset` | An asset this version names is missing from the model. |
| `security-review.missing-boundary` | A boundary this version names is missing from the model. |
| `security-review.check` | A check has an unknown id or status, an unknown key, a bad `inspected`, or an empty `detail`. |
| `security-review.pos` | A position is not five fields with whole numbers of at least 1, the end not before the start. |
| `security-review.duplicate-check` | A check id appears twice. |
| `security-review.missing-check` | A check this version names is missing from the report. |

`mizzen doctor` publishes a failed check as `security-review.<check-id>` at its position, so text, JSON, and SARIF name
the same file and code.

## Fixtures and tests

`test/fixtures/verified-change/security-review/` holds the representative cases:

- `report-ok.json` — every check passed.
- `report-skipped.json` — the filesystem boundary is `skipped` on a host that cannot confine writes and the dependency
  audit is `not-applicable` without a measured footprint; the report still passes.
- `report-failed.json` — a published credential is `failed` at the output file that carries it; the report the doctor
  exits `1` on.
- `report-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.

`test/security-review-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/security-review-doctor.test.ts` runs the review through `mizzen doctor`: a clean site passes, a leaked credential
fails at the output file, and a machine folder in a page fails at that page. `test/private-blocks-leak.test.ts` proves a
`:::private` block is absent from the Markdown twin and `llms-full.txt`, not only the HTML.
`test/verified-change/security-review.test.ts` is case `acc-0212-security-review`: it packs and installs the package and
runs `mizzen doctor` twice from the installed binary against a clean site and a leaking one, confirming both are
deterministic and recording the test identifier, commit, and tarball SHA-256.
