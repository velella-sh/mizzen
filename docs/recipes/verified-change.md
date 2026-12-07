# Verify a change

A verified change is a build you can prove: the files hash to the recorded manifest, the recorded build reproduces from
the same source, and a later edit moves only the outputs it should. This recipe uses the `docs` starter.

## 1. Copy a starter and build with a report

```sh
mkdir my-verified-site && cd my-verified-site
npm init -y
npm install --save-dev @velella/mizzen @velella/lateen
npx mizzen init --starter docs --theme node_modules/@velella/lateen site

npx mizzen build site --out dist --diagnose
npx mizzen verify dist
```

`--diagnose` writes `.mizzen/build-report.json` beside the source: the input and output hashes, the effective config,
the tool and theme versions, and the environment. `verify` hashes the built folder by the same rule the build used and
compares it with `.mizzen/manifest.json`; it exits `1` on a mismatch.

## 2. Record the build and reproduce it

```sh
cp site/.mizzen/build-report.json build-1.json
npx mizzen reproduce build-1.json site --out dist-replay
```

`reproduce` preflights the report (a missing lock or data file, a changed input hash, or a different tool or theme
version stops before the build), rebuilds with the cache disabled, and exits `1` when the output hash differs. With the
same source it writes the same publishable bytes and exits `0`.

## 3. Make one change and read the impact

Edit `site/index.md`, then:

```sh
npx mizzen build site --out dist-2 --diagnose
npx mizzen diff dist dist-2 --format markdown
npx mizzen verify dist-2
```

`diff` compares the two built folders by their manifests and names the pages that changed, the records that changed,
and any URL that stopped answering. `verify` proves the second build matches its own manifest. The invalidation plan in
`site/.mizzen/invalidation-plan.json` names the outputs the warm build rebuilt and the shortest causal chain to the
edited file.

## 4. The same change, twice

Run steps 1 and 3 again in a fresh folder with the same source. The build hashes, the manifests, and the two
`invalidation-plan.json` files are byte identical, so the change is verified from the installed package rather than from
a particular machine.

## Where next

- [Diagnose and reproduce builds](../reproduce.md) covers `compare` and `reproduce` in full.
- [Verifiable publishing](../verifiable-publishing.md) signs a built bundle for a consumer to check offline.
