# Content-addressed artifact storage

Status: version 1, specified for 0.2.11 (`0211-artifact-store`, #2121, #2139, #2140, #2141). This note fixes the public
contract. The runtime that builds and reads the manifest lives in `src/pipeline/contents.ts`; the store lives in
`src/pipeline/cache.ts`; the frozen types ship from `@velella/mizzen/contracts` with `CONTENT_MANIFEST_VERSION`, and the
JSON schema ships as `schema/content-manifest.schema.json`.

A build writes files. Today it writes the same bytes again on the next build, and again on the one after, so a cache
kept a full copy of every build. The engine now keeps a build's bytes once, in a content-addressed store under
`.mizzen/cache/artifacts/`, keyed by the SHA-256 of the bytes. A file whose content is already in the store is not
written again; a file restored from the store is linked, not copied, so an unchanged artifact costs no I/O and no extra
space. The content manifest is the public record of that: `BuildResult.contents` returns it, and `mizzen build
--diagnose` writes it to `.mizzen/contents.json` beside the site.

## Where it applies

`BuildResult.files` stays what it was: every file the build wrote, relative to the output folder, sorted by path. The
new field is `BuildResult.contents`, the content manifest described below. Both name the same files; `files` is the list
of paths, `contents` is the same list with each file's content.

The store is `<root>/.mizzen/cache/artifacts`, beside the whole-build entries and the per-page render cache that share
the same cache root (`.mizzen/cache`, overridden by `cacheDir`). It holds one file per distinct content, named by its
SHA-256. The store is only used when the build's cache is on (`mizzen build`, `mizzen watch`, and the library's `cache:
true`); a build with the cache off hashes its files once for the manifest and writes no store entry.

## Version boundary

`CONTENT_MANIFEST_VERSION` is `1` and ships from `@velella/mizzen/contracts`. Version 1 owns the field names below and
the `content.*` codes. An additive field keeps version 1; a change to what a field means, or removing one, bumps it.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `files` | yes | Every file the build wrote, sorted by path comparing code points. |
| `store` | yes | What the run did with the content-addressed store. |

A **file** is `{ path, sha256, bytes }`: the path relative to the output folder with forward slashes and no `.` or `..`
segment, the SHA-256 of the file's bytes as 64 lowercase hex characters (the store's key), and the file's size in bytes.

**store** is `{ blobs, stored, reused, linked, copied }`, each a whole number of at least 0:

- `blobs` — distinct blobs the manifest's files need: the store space one build occupies once, however many builds wrote
  it.
- `stored` — blobs this run wrote because the store did not hold them yet.
- `reused` — blobs this run found already in the store, so their bytes were not written again.
- `linked` — files this run restored by linking a stored blob, so their bytes were not copied.
- `copied` — files this run restored by copying a stored blob, because the filesystem refused a link across devices.

## What the contract promises

- **Content is the identity.** A file is named by the SHA-256 of its bytes. Two files with the same bytes are one blob,
  and two builds that write the same file store it once.
- **`files` is deterministic.** For the same input the `files` list is the same, byte for byte, on every build and on
  every machine: paths are relative, sorted by code point, and nothing reads the clock. `store` counts what one run did,
  so a cold and a warm build of the same input agree on `files` and differ on `store`.
- **A restore never copies unchanged bytes.** A warm build links each restored file to its stored blob; it copies only
  when the filesystem refuses the link. This is what "unchanged artifacts are not copied between builds" means here.
- **The store never keeps bytes no build can restore.** After a write, entries beyond the newest four are pruned, and a
  blob no retained entry names is removed, so the store holds exactly the union of the retained builds' content.
- **A corrupt or missing blob is a miss, never bad output.** A restore hashes each distinct blob once before linking it;
  a blob that does not match its key is removed and the build runs cold. A tampered blob is never written into a site.
- **The bytes end in one LF.** The serialized manifest uses two-space JSON with one trailing newline, so a saved file
  and a printed document agree.

## Diagnostics

The reader, `parseContentManifest(value, positions?)`, returns either the manifest or a list of `{ path, code, message }`
problems positioned by JSON Pointer, and never both. A shape problem stops the manifest. `positions` is optional: when a
caller parsed the document with its own line counter, each finding carries a source position at its own value; without
it, the reader still reports the JSON Pointer.

| Code | When |
| --- | --- |
| `content.type` | The document, `files`, or a file is not the JSON type this version names. |
| `content.version` | `version` is not 1. |
| `content.unknown-key` | A field this version does not name, at the top level or in a file. |
| `content.path` | A file's `path` is not relative with forward slashes and no `.` or `..` segment. |
| `content.hash` | A file's `sha256` is not 64 lowercase hex characters. |
| `content.bytes` | A file's `bytes` is not a whole number of at least 0. |
| `content.store` | `store` is not a block, names an unknown key, or has a count that is not a whole number of at least 0. |
| `content.duplicate-path` | Two files name the same path. |
| `content.invalid` | A value this version cannot place, such as a list where an object is required. |

## Fixtures and tests

`test/fixtures/verified-change/artifact-store/` holds the representative cases:

- `contents-cold.json` — a cold build's manifest: every blob stored, nothing reused.
- `contents-warm.json` — a warm build of the same input: the same `files`, every blob reused and linked.
- `contents-invalid.json` — one value for every problem the reader refuses.
- `expected.json` — the pinned files, store counts, codes, and paths for each fixture.

`test/content-manifest-spec.test.ts` is the contract case: it pins the version, validates both valid fixtures against the
published schema, checks that the cold and warm fixtures agree on `files` and differ only on `store`, and proves every
refused shape gives its own positioned code.

`test/content-manifest-build.test.ts` runs real builds: two builds of one site share the store (the second writes no
blob and links every restored file), editing one page stores only the new blobs, the manifest reads back through the
contract reader, and a cache hit reports the entry's recorded content.

`test/verified-change/artifact-store.test.ts` is case `acc-0211-artifact-store-3`: it packs the tarball, records its
SHA-256, installs it into a clean project, and builds one site twice. Both runs name the same files; the second reports
`stored: 0` and reuses every blob; the store does not grow.

The CLI case is `acc-0211-artifact-store` in `scripts/acceptance/cases.ts`.

## Release acceptance

The case is `acc-0211-artifact-store-3`. Its evidence is the test identifier, the commit, and the tarball SHA-256 the
test asserts, so a release summary can cite the exact artifact that passed.
