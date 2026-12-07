# Start a data-driven site

A data-driven site reads its records from a data file and generates one page per record. This recipe copies the `data`
starter, changes one record, and shows the generated page.

## 1. Install and copy the starter

```sh
mkdir my-catalogue && cd my-catalogue
npm init -y
npm install --save-dev @velella/mizzen @velella/lateen
npx mizzen init --starter data --theme node_modules/@velella/lateen catalogue
```

The `data` starter is a catalogue of invented field kits. Its `mizzen.yml` declares one collection:

```yaml
collections:
  kits:
    source: _data/kits.yml
    id: id
    template: _templates/kit.md
    permalink: /kits/{id}/
```

`source` is the data file, `id` names the record's identity, `template` is the Markdown every record page is built
from, and `permalink` gives each record its URL.

## 2. Check and build

```sh
npx mizzen check catalogue
npx mizzen build catalogue --out dist
```

Every record in `catalogue/_data/kits.yml` becomes a page at `/kits/<id>/`, and `catalogue/catalogue.md` lists them.

## 3. Add a record

Append one record to `catalogue/_data/kits.yml` that satisfies `catalogue/_data/kits.schema.json`:

```yaml
- id: repair-roll
  name: Repair roll
  summary: A canvas roll of needles, thread, and patches for field repairs.
  category: Repair
  status: in-service
  added: 2026-02-01
  updated: 2026-02-01
  weight_grams: 180
  pieces: 1
```

Build again and the new record appears:

```sh
npx mizzen build catalogue --out dist
```

A record that does not match the schema fails the build with a positioned diagnostic, so a broken record is reported at
its own line and field instead of producing a silent page.

## 4. Keep URLs stable

The first build writes `urls.lock.json` beside the collection. Commit it: a later data edit that would move a published
URL is reported instead of shipping a broken link. Run a build with `--update-urls` only when a move is intended.

## Where next

- [From a data file to a page](../../site/first-project.md) walks through the same collection keys by hand.
- [Verify a change](verified-change.md) proves a data edit produced the pages it claims.
