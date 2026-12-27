# Deterministic build, export, and recovery check for 0.2.14

`test/release-determinism-0.2.14.test.ts` runs the candidate's determinism, incremental, and recovery checks on one
machine with pinned inputs and no network.

| Check | What it proves | Result |
| --- | --- | --- |
| Repeat build | The same site, theme, and `--as-of` date built twice into two folders hashes every file the same, including HTML, page JSON, Markdown, the source map, search index, and `trust.json`. | pass |
| Warm build equals a clean build | A build, then a build after one edit through the cache, writes the same bytes as a clean build of the edited input, so incremental outputs cannot drift from a cold build. | pass |
| Crash recovery | A durable task whose `verify` step fails after `compile` keeps its last healthy checkpoint; a fresh run resumes at `verify`, skips `compile`, never repeats an applied step, and finishes `done`. | pass |
| Terminal replay | Replaying a finished task is refused with `durable.terminal` and applies no step, so the stored receipt is still the recorded one. | pass |

Bounded-memory builds at scale are exercised by `test/build-memory.test.ts`, and the soak's repeat-build scenario by
`test/verified-change/soak-reliability.test.ts`; the certified environment matrix is exercised by
`test/verified-change/determinism-certification.test.ts`; this check is the release-level gate over the same pipeline.

Run it alone:

```sh
node --test test/release-determinism-0.2.14.test.ts
```
