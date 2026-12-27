# Support and backport policy

Status: version 1, specified for 0.2.14 (`0214-support-policy`, epic [#2280](https://github.com/velella-sh/mizzen/issues/2280),
work items #2281, #2282, #2283). The contract is [src/contracts/support-policy.ts](../src/contracts/support-policy.ts),
the reader and check are [src/support/policy.ts](../src/support/policy.ts), the published shape is
[schema/support-matrix.schema.json](../schema/support-matrix.schema.json), the checked-in matrix is
[support/matrix.json](../support/matrix.json), and the public policy is [SECURITY.md](../SECURITY.md).

The matrix records the supported releases, the Node.js range they run on, the support period, and which releases
receive security backports. `SECURITY.md` carries the rendered matrix table, so the policy a reader sees and the
document a consumer parses cannot drift apart. The reader and check are deterministic and offline: they sort releases
newest first, read no clock, and point each refusal at the JSON Pointer or `SECURITY.md` line that justifies it.

## Version boundary

`SUPPORT_POLICY_VERSION` is `1`, exported from `@velella/mizzen/contracts`. Every parsed matrix and every policy report
carries `version: 1`.

- Additive fields and new helper functions keep version 1.
- A change to what a field, a check, or a problem code means, or to the report order, bumps the version.
- The matrix version is separate from the package version: the package version is the release being supported, and the
  matrix version says how to read the document.

The contract types live in `src/contracts/support-policy.ts` and are type-only. The implementation lives in
`src/support/policy.ts`, and `node scripts/support-policy.ts` checks this repository's own matrix and `SECURITY.md`.

## Shape

```json
{
  "version": 1,
  "node": ">=24",
  "supportMonths": 6,
  "securityBackportMonths": 12,
  "releases": [
    { "version": "0.2.13", "released": "2026-12-13", "securityBackport": true }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `version` | `1`. |
| `node` | The Node.js engines range every supported release runs on, such as `>=24`. It must equal `package.json` `engines.node`. |
| `supportMonths` | Months after `released` a release receives regular fixes. |
| `securityBackportMonths` | Months after `released` security fixes are backported when `securityBackport` is true; at least `supportMonths`. |
| `releases` | Supported releases, newest first, one entry per version. |

Each release names its exact `version` (`0.2.13`), its `released` date (a real `YYYY-MM-DD` date), and whether it
receives security backports. `securityBackport: false` writes `none` in the `SECURITY.md` table.

`parseSupportMatrix` returns either a canonical matrix (releases sorted newest first) or every positioned problem, and
never both. `serializeSupportMatrix` writes the canonical JSON bytes; the checked-in matrix is its own serialization.

## What the check promises

`checkSupportPolicy(matrix, input)` compares a parsed matrix with `package.json`'s `version` and `engines.node`, and
with the text of `SECURITY.md`:

- The matrix `node` range must equal `engines.node`, or `/node` is `support.node-mismatch`.
- The current package version must be one of the releases, or `/releases` is `support.current-unlisted`.
- `SECURITY.md` must carry the block between `<!-- support-policy:start -->` and `<!-- support-policy:end -->`, and the
  block must equal `renderSupportMatrix(matrix)` line for line. A missing block is `support.security-block` at
  `SECURITY.md:1:1`; the first line that differs is `support.security-mismatch` at that line.

Each release gets one row with `supportUntil` equal to `released` plus `supportMonths` and `securityUntil` equal to
`released` plus `securityBackportMonths` when backports are enabled (`null` otherwise). Month arithmetic clamps to the
last day of a shorter month. `passed` is true exactly when there are no problems.

The block itself has this shape:

```md
<!-- support-policy:start -->
| Version | Released | Supported until | Security backports until |
| --- | --- | --- | --- |
| `0.2.13` | 2026-12-13 | 2027-06-13 | 2027-12-13 |

Node.js: `>=24`. Support period: `6` months. Security backports: `12` months.
<!-- support-policy:end -->
```

## Diagnostics

Every problem is `{ path, code, message }`, with `line` and `column` when the problem is in `SECURITY.md`. `path` is a
JSON Pointer into the matrix (`""` is the whole document) or `SECURITY.md` for a document problem.

| Code | Path | When |
| --- | --- | --- |
| `support.type` | the value | The document or a release is not an object. |
| `support.unknown-key` | `/<key>` or `/releases/<i>/<key>` | A field version 1 does not name; it is refused, never dropped. |
| `support.version` | `/version` | The matrix version is not 1. |
| `support.node` | `/node` | `node` is not a `>=N` engines range. |
| `support.support-months` | `/supportMonths` | `supportMonths` is not a positive whole number. |
| `support.security-months` | `/securityBackportMonths` | The backport window is not positive, or is shorter than `supportMonths`. |
| `support.releases` | `/releases` | `releases` is not a non-empty list. |
| `support.version-format` | `/releases/<i>/version` | The release version is not `major.minor.patch`. |
| `support.released` | `/releases/<i>/released` | The release date is not a real `YYYY-MM-DD` date. |
| `support.security-backport` | `/releases/<i>/securityBackport` | The flag is not `true` or `false`. |
| `support.duplicate-version` | `/releases/<i>` | The release version appears more than once. |
| `support.node-mismatch` | `/node` | The matrix Node.js range differs from `package.json` `engines.node`. |
| `support.current-unlisted` | `/releases` | The current package version is not listed. |
| `support.security-block` | `SECURITY.md` | `SECURITY.md` has no matrix block or the markers are malformed. |
| `support.security-mismatch` | `SECURITY.md` | The block disagrees with `renderSupportMatrix(matrix)`. |

The reader is closed: an unknown top-level or release field is `support.unknown-key` at its path, and a value of the
wrong type is the field's own code. Nothing is guessed, defaulted, or silently dropped. An invalid matrix returns no
matrix, and the check returns `passed: false` for every problem.

## Fixtures and tests

`test/fixtures/support-policy/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `matrix-valid.json` | two releases, one with and one without security backports |
| `matrix-invalid.json` | one value for every reader refusal |
| `security-valid.md` | the rendered block for `matrix-valid.json` |
| `security-stale.md` | the block with a stale support period, refused at line 9 |
| `expected.json` | the pinned rows and problems |

`test/support-policy-spec.test.ts` checks the fixtures, the schema, every reader and check refusal, and the release
scope. `test/support-policy.test.ts` checks this repository's own matrix against `SECURITY.md` and `package.json`.
`test/verified-change/support-policy.test.ts` is case `acc-0214-support-policy`: it packs and installs the package,
records its SHA-256, and runs the scenario twice from the installed module.

## The checked-in matrix

`support/matrix.json` lists `0.2.14` released `2026-12-27`, supported for `6` months until `2027-06-27`, with security
backports for `12` months until `2027-12-27`, beside `0.2.13` released `2026-12-13`, supported until `2027-06-13`, with
security backports until `2027-12-13`, on Node.js `>=24`. It matches `package.json` `engines.node` and the block in
`SECURITY.md`, and `node scripts/support-policy.ts` passes with no problems. A release adds its own entry and
regenerates the `SECURITY.md` block; the check refuses a matrix and document that disagree.
