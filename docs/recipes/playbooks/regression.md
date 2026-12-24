---
version: 1
scope: regression
title: Fix a regression
---

# Fix a regression

## When to use

Something that worked now fails: a test, a build, or a published page. You want the smallest change that broke it and
a fix that proves itself.

## Steps

1. Reproduce the failure in the smallest tier that shows it.

```sh
node scripts/test.ts unit
npm run typecheck
```

2. Find the change that introduced it with a bisect over this repository.

```sh
git bisect start
git bisect bad
git bisect good <known-good-commit>
git bisect run npm test
git bisect reset
```

3. Write the failing test first, fix the root cause, and prove the fix.

```sh
npm run test:coverage
mizzen check <site>
mizzen build <site> --out dist
mizzen diff <before> <after>
```

`mizzen diff` names each output that changed, so a fix that moves more than the regression is visible before review.

## Diagnostics

| Code | What it means |
| --- | --- |
| `test-suite.failed` | The failing test, its tier, and its first failure line. |
| `diff.patch` | A changed output; read the patch before accepting it. |
| `config.unknown-key` | A configuration key this release does not name; often the regression itself. |

## Recovery

If the bisect lands on a merge, run `git bisect log` and inspect the merged branch. If the failure disappears after
`git bisect reset`, rerun the smallest tier twice: a flaky test is a bug in the test or in what it shares, and it is
fixed before the regression is closed.
