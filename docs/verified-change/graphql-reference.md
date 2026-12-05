# GraphQL schema reference

Commit a pinned GraphQL SDL schema alongside the site and opt in to the reader:

```yaml
apiReference:
  format: graphql
  source: source/v1/schema.graphql
  baseline: source/v2/schema.graphql # optional: keep URLs for removed types, operations, or fields
  path: /reference/                 # optional: this is the default
```

Mizzen reads only local UTF-8 `.graphql` / `.gql` SDL files inside the site. Builds and previews never execute GraphQL queries, introspect live endpoints, or fetch external files.

## Supported SDL and canonical identities

The reader extracts `schema` root bindings (defaulting to `Query`, `Mutation`, and `Subscription` when omitted), `type`, `interface`, `union`, `enum`, `input`, and `scalar` definitions, fields, arguments, descriptions (`"..."` and `"""..."""`), and `@deprecated(reason: "...")` directives.

Each extracted item has a deterministic canonical identity:

- Root operation: `symbol:graphql:query:<field>`, `symbol:graphql:mutation:<field>`, `symbol:graphql:subscription:<field>`
- Type definition: `symbol:graphql:<kind>:<Type>` (`type`, `interface`, `union`, `enum`, `input`, `scalar`)
- Non-root field: `symbol:graphql:field:<Type>.<field>`
- Enum value: `symbol:graphql:enum-value:<Enum>.<VALUE>`

Each page route is the SHA-256 hex digest of the UTF-8 identity under `apiReference.path` and the site base. Entries are sorted in code-point order by canonical identity, producing byte-identical output across runs. Every page includes its 1-based source position (`<file>:<line>:<column>`) and links to referenced types.

## Diagnostics and unsupported content

Errors fail the import atomically without writing partial reference pages:

- `graphql.input` (error): missing, unreadable, outside-site, or empty schema file, positioned at `1:1`.
- `graphql.syntax` (error): malformed SDL syntax or unterminated string/block string, positioned at the offending token.
- `graphql.duplicate` (error): duplicate type name or duplicate field/enum-value name within a type, positioned at the duplicate definition.
- `graphql.schema` (error): `schema { ... }` references an undefined or non-object root type, positioned at the reference.
- `graphql.link` (warning): field, argument, union member, or `implements` reference to an undefined non-builtin type, positioned at the reference and rendered as `<Name> (unresolved)`.
- `graphql.unsupported` (warning): unsupported top-level SDL construct (such as `directive` or `extend`), positioned at the keyword and skipped without failing the build.

## Preview and compare

`mizzen surface <site> --json` is a read-only preview that inventories GraphQL types, operations, fields, and enum values in the `api` area with their signatures, stability (`stable` or `deprecated`), parent links, source positions, and diagnostics. Comparing a newer schema against an earlier surface report with `--baseline` surfaces added and removed types, operations, and fields; setting `apiReference.baseline` preserves removed reference URLs on build.

## Release evidence

`release/scope.json` requires `acc-030-graphql-reference` through the compiled package CLI. The fixtures in `test/fixtures/verified-change/graphql-reference/` verify tracing type links and field/operation diffs from `source/v1/schema.graphql` to `source/v2/schema.graphql`, `@deprecated` stability on `Document.excerpt`, and positioned `graphql.syntax` at `source/invalid.graphql:2:10`.
