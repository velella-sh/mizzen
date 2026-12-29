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

## Cache controls

`mizzen build` defaults to cache on, with every kind kept. Three controls bound what a build reads and writes; the flag
wins over its environment variable, which wins over the default. Precedence is fixed and documented in `mizzen --help`:

| Control | Flag | Environment | Meaning |
| --- | --- | --- | --- |
| Whole cache | `--no-cache` | `MIZZEN_CACHE=0` | Skip every `.mizzen/cache` read and write. Output, diagnostics, and the build hash are byte-identical to a cached build; no cache directory is created. `--no-cache` wins over `MIZZEN_CACHE=1`. |
| Cache kinds | `--cache-kinds <kinds>` | `MIZZEN_CACHE_KINDS=<kinds>` | Comma-separated subset of `build`, `render`, `pages`, `search`, `social`, `deps`, `examples`, or `all` (default). The store and entries live in `.mizzen/cache/artifacts` and the 64-hex entry folders; the other kinds live in `.mizzen/cache/render`, `pages`, `search`, `social-images`, `deps`, and `examples`. |
| Size cap | `--cache-max-bytes <n>` | `MIZZEN_CACHE_MAX_BYTES=<n>` | After the build, prune the cache folder to at most `n` bytes. The current whole-build entry, its blobs, and the active render folder are live and are never removed; old entries leave whole with any blob no remaining entry names. If the live set alone exceeds the cap, it stays intact instead of being corrupted. |

For an ephemeral CI job (`mizzen build` on a runner whose workspace vanishes) pass `--no-cache` or set
`MIZZEN_CACHE=0` at job level. The whole-build artifact store is usually invalidated by a data change and costs more to
write than a fresh parse saves; on a 9,346-page Ebb checkout `.mizzen/cache` grew to about 2.7 GB (1.7 GB artifacts,
501 MB render, 423 MB social images, 64 MB search) and `write` took 13–18 s. A cold `--no-cache` build hashes each
output file once while it is written instead of rereading the artifact store and hashes the manifest from those same
staging records. On the synthetic 10,000-record large-site corpus (`profile/large-site.json`, 10,101 pages, 50,482
files and about 82 MB), the median `writeMs` is about 2.65 s on Apple M5 with Node 26 (budget 4,078 ms).

When a CI job does restore a cache, keep only the reusable kinds and bound them. A GitHub Actions pattern for render and
search caches looks like this:

```yaml
- uses: actions/cache@v4
  with:
    path: |
      .mizzen/cache/render
      .mizzen/cache/search
    key: mizzen-${{ runner.os }}-${{ hashFiles('mizzen.yml', 'package-lock.json') }}
    restore-keys: mizzen-${{ runner.os }}-
- run: npx mizzen build . --cache-kinds render,search --cache-max-bytes 750000000
  env:
    MIZZEN_CACHE_KINDS: render,search
    MIZZEN_CACHE_MAX_BYTES: "750000000"
```

Dependency slices (`deps`) reuse render-cache keys, so they require the `render` kind and are written on warm builds that narrow work or with `--diagnose`. For finer control use `actions/cache/restore@v4` before the build and `actions/cache/save@v4` after it with the same key and path list, so a cache is only saved on a miss; the flag and environment variables are equivalent, with the flag winning. For Ebb/Offing-sized sites the render, search, and social caches together are roughly 1 GB and only pay for themselves
when a workflow restores them across runs with stable keys and the output content does not change wholesale. Restoring
the whole `.mizzen/cache` (artifacts included) is not a good default: the artifacts are keyed by every input, so a data
change misses them, while the render and search caches still hit. When in doubt, prefer `--no-cache`; the cache is a
speed-up, never a correctness requirement, and a corrupt or partial entry is always a miss.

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
