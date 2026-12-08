# Node and OS compatibility

Status: version 1, specified for 0.2.11 (`0211-runtime-matrix`, #2124, #2148, #2149, #2150). This note fixes the public
contract. The runtime lives in `src/cli/runtime-matrix.ts`; the frozen types ship from `@velella/mizzen/contracts` with
`RUNTIME_MATRIX_VERSION`, and the JSON schema ships as `schema/runtime-matrix.schema.json`.

A build is reproducible only if the same input gives the same bytes everywhere it runs. Yet a checkout, a filesystem,
and a runtime each spell a path its own way: macOS may hand back a decomposed Unicode name where Linux keeps the
composed one, and a folder may hold a name in either form. The compatibility matrix is the public record of what one run
actually observed, so two runtimes — Node 24 and Node 26, say — or two operating systems can prove they wrote the same
bytes by agreeing on the same facts.

There are two public entry points, and the matrix is what they share:

- **`mizzen verify <dir> --runtime <file>`** records the matrix to that file on a first run, and compares this run
  against the recording when the file is already a matrix. A comparison that agrees on every path exits `0`; a
  difference exits `1` and names each file.
- **The CI matrix** (`.github/workflows/ci.yml`, job `runtime-matrix`) builds one site with a Unicode name and a long
  path, records the matrix twice, and compares a run against the recording — on Node 24 and 26 across Linux, macOS, and
  Windows. The job needs no theme checkout: a committed minimal theme renders the site.

## Source identity

The engine canonicalizes a source path before it becomes an output. `discover()` returns both names for every file: a
`path` that is the file's identity, and a `disk` name that is what the checkout actually stores. Only a file read uses
`disk`; the output file name, the page URL, source positions, data keys, and the build hash all use `path`.

`path` is Unicode NFC. So a site checked out with `café.md` stored composed and the same site stored decomposed describe
one identity, and write the same bytes. Before this contract the two produced different build hashes, because the
decomposed name reached the output folder and the hash unchanged. Two names that normalize to one identity are ordered
by their disk name, so a checkout that holds both forms still lists deterministically.

## Version boundary

- `RUNTIME_MATRIX_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A field version 1 does not name is refused with `runtime-matrix.unknown-key`
  instead of being guessed or dropped.
- An additive field keeps version 1. A change to what an entry means, to what is compared, or to an existing field
  bumps the version.
- The reader is `parseRuntimeMatrix(value)`. It returns either the matrix or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `build` | yes | The whole-build hash the folder hashes to, the same value `mizzen verify` checks (64 lowercase hex). |
| `paths` | yes | Every written file, sorted by path. |
| `runtime` | yes | The runtime and machine the run happened on. Recorded, never compared. |

A **path** is `{ path, length, normalization }`. `path` is relative to the output folder with `/`, in Unicode NFC, and
never absolute. `length` is its number of Unicode code points, so a long path is a recorded fact instead of a hidden
failure; it is checked against `path`, not trusted. `normalization` is `nfc` when the filesystem returned the path already
composed, and `changed` when NFC had to rewrite it.

A **runtime** is `{ node, platform, arch }`: the running Node version, the operating system (`linux`, `darwin`, `win32`,
or `unknown`), and the architecture, exactly as Node reports them.

## What a comparison promises

- **Evidence, not the machine.** Two runs prove compatibility exactly when they agree on `build` and on every path's
  identity, length, and form. `runtime` is recorded so a report says where each run happened, and deliberately ignored by
  the comparison: a pass means the two runtimes wrote the same bytes, not that they ran on the same machine.
- **One difference per file.** A path the baseline wrote and this run did not is `runtime-matrix.missing`; one this run
  wrote and the baseline did not is `runtime-matrix.extra`; a path whose form or length differs is
  `runtime-matrix.normalization` or `runtime-matrix.length`; a different whole-build hash is `runtime-matrix.build`. Each
  difference is located at the output file it concerns.
- **A folder that does not match its own build records nothing.** `--runtime` runs the ordinary verify first. Recording
  compatibility over a folder that already differs from its manifest would make every later comparison meaningless, so a
  mismatch exits `1` before any matrix is written.
- **Byte-identical for equivalent observations.** Paths are sorted by code point, so two runs over equal output serialize
  the same bytes with one trailing LF; a second recording of the same folder is a byte-for-byte copy of the first.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
matrix.

| Code | When |
| --- | --- |
| `runtime-matrix.type` | The document is not a JSON object. |
| `runtime-matrix.version` | `version` is not 1. |
| `runtime-matrix.unknown-key` | A field version 1 does not name, at the top, in a path, or in `runtime`. |
| `runtime-matrix.build` | `build` is not 64 lowercase hex characters. |
| `runtime-matrix.paths` | `paths` is not a list. |
| `runtime-matrix.path` | A path is absolute, backslash-separated, empty, decomposed, or not it at all. |
| `runtime-matrix.length` | `length` is not a whole number of at least 1, or not the number of code points in `path`. |
| `runtime-matrix.normalization` | `normalization` is neither `nfc` nor `changed`. |
| `runtime-matrix.duplicate-path` | A path appears twice. |
| `runtime-matrix.order` | `paths` is not sorted by code point. |
| `runtime-matrix.runtime` | `runtime` is not `{ node, platform, arch }` with a known platform, or a string field is empty. |

The comparison uses its own codes, listed above: `runtime-matrix.build`, `.missing`, `.extra`, `.normalization`, and
`.length`.

## Fixtures and tests

`test/fixtures/verified-change/runtime-matrix/` holds the representative cases:

- `matrix-complete.json` — a clean recording with three paths, two of them non-ASCII.
- `matrix-decomposed.json` — a recording made where the filesystem returned a decomposed name; the path is its NFC
  identity and its form is `changed`.
- `matrix-invalid.json` — one value for every reader diagnostic above; the positioned problems it must produce.
- `expected.json` — the exact code and path of each problem.

`test/runtime-matrix-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/cli-verify-runtime.test.ts` runs the real CLI: a first run records, a second run of the same folder agrees and is
byte-identical, a difference from the baseline is located at the file it concerns, a malformed matrix is refused, and a
folder that does not match its own build records nothing. `test/verified-change/runtime-matrix.test.ts` is case
`acc-0211-runtime-matrix-3`: it packs and installs the tarball and runs the acceptance scenario from the binary a user
installs, recording the test id, commit, and tarball SHA-256.
