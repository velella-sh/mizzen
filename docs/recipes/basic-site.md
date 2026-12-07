# Start a basic site

This is the shortest path from an empty folder to a built site. It uses one theme starter, one copied `mizzen.yml`, and
no repository checkout or script.

## 1. Install the engine and a theme

```sh
mkdir my-site && cd my-site
npm init -y
npm install --save-dev @velella/mizzen @velella/lateen
```

## 2. Copy a starter

```sh
npx mizzen init --list --theme node_modules/@velella/lateen
npx mizzen init --starter docs --theme node_modules/@velella/lateen my-docs
```

`init` copies the theme's `starters/docs/` folder into `my-docs`, leaves out the starter's own `starter.json`, and
refuses a folder that is not empty. The copied `mizzen.yml` already names `@velella/lateen` as its theme, so later
commands find it from the project's `node_modules`.

## 3. Check and build

```sh
npx mizzen check my-docs
npx mizzen build my-docs --out dist
```

`check` builds into a temporary folder and prints only diagnostics; it exits `1` on an error. `build` writes the site
into `dist/`. Every page keeps the exact source position of its text, and two builds of the same input are byte
identical.

## 4. Change one page

Edit `my-docs/index.md` and build again:

```sh
npx mizzen build my-docs --out dist
```

The page at `/` changes; every other output is the same. To stop a copied starter from inheriting optional languages,
pass `--lang ""` to `init`; to keep one of its optional languages, pass `--lang fa` or `--lang fa,ar`. A language the
starter does not declare is refused with `starter.unknown-language` and the position of its `languages` block.

## Where next

- [Start a data-driven site](data-driven-site.md) generates pages from a data file.
- [Verify a change](verified-change.md) hashes a build and reproduces it.
- [Install and quickstart](../../site/install.md) covers every configuration key.
