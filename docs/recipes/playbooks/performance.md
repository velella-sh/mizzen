---
version: 1
scope: performance
title: Measure and protect performance
---

# Measure and protect performance

## When to use

A build got slower, a benchmark crossed its budget, or a change touches the pipeline, Markdown, data, or search and you
want its cost before review.

## Steps

1. Measure the data benchmark against its committed budget and ratchet.

```sh
node scripts/bench-data.ts --check bench/budget.json
node scripts/bench-data.ts --check bench/budget.json --ratchet bench/ratchet.json
```

2. Profile the build you are changing.

```sh
mizzen build <site> --diagnose
node scripts/bench-incremental.ts --pages 300
node scripts/bench-diff.ts
node scripts/profile-corpus.ts --corpus profile/docs-site.json
node scripts/profile-large-site.ts --corpus profile/large-site.json
```

3. Check the footprint and the gates.

```sh
npm run footprint
npm run gates
```

A budget may only tighten: after a real improvement, `node scripts/bench-data.ts --write-ratchet bench/ratchet.json`
records the new ceilings.

## Diagnostics

| Code | What it means |
| --- | --- |
| `benchmark.ratchet-loosened` | The committed budget raised a limit the ratchet forbids. |
| `benchmark.ratchet-dropped` | The budget dropped a row the ratchet still names. |
| `benchmark.margin` | A case is inside its budget but closer to it than the committed margin. |
| `footprint.pack-budget` | The packed tarball grew past its committed limit. |
| `footprint.audit-budget` | An advisory count grew past its committed limit. |

## Recovery

Re-run the measurement on an idle machine before believing a regression: `bench-data.ts` gates CPU time, not wall time,
so a busy shared runner does not move the gate. If the cost is real, profile first with `mizzen build --diagnose`, fix
the stage that grew, and re-record the corpus only after the fix.
