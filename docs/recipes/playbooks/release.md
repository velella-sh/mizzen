---
version: 1
scope: release
title: Cut a release
---

# Cut a release

## When to use

The version is ready: `main` is green and you are about to tag it and publish it to npm.

## Steps

1. Prove the candidate.

```sh
npm run typecheck
npm test
npm run test:coverage
npm run gates
node bin/mizzen.ts check site
```

2. Bump the version, move the changelog fragments, and regenerate the tables.

```sh
node scripts/docs-truth.ts --write
npm run build
```

3. Run the release acceptance from the candidate binary.

```sh
node scripts/acceptance.ts --mizzen bin/mizzen.ts
```

4. Tag it, or create the GitHub Release for the tag, and let the release workflow publish the exact tested tarball.

```sh
git tag v<version>
git push origin v<version>
gh release create v<version> --verify-tag
```

The `release` workflow checks that the tag is `v<package.json version>` and on `main`, runs the gates, packs one
tarball, runs `release/scope.json` from it, and publishes that tarball with provenance. Do not publish by hand.

5. Verify what a reader receives.

```sh
npm pack
gh attestation verify <tarball> --repo velella-sh/mizzen
```

## Diagnostics

| Code | What it means |
| --- | --- |
| `docs-truth.stale-table` | A generated version or theme-contract table is out of date; run the `--write` step. |
| `footprint.pack-missing` | A file the package must publish is missing from the tarball. |
| `footprint.pack-unexpected` | A file that must not publish is in the tarball. |
| `benchmark.margin` | A benchmark case is inside its budget but closer than the committed margin. |

## Recovery

If the release workflow fails before publish, fix the cause, then run the workflow by hand with the same tag. If it
fails after publish, do not republish that version: run the workflow by hand with the same tag, and it creates the
missing GitHub Release without publishing a second time. A version already on npm is never republished.
