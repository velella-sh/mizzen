# Incremental outputs

Status: version 1, specified for 0.2.10 (`0210-incremental-outputs`, #2065, #2077, #2078, #2079). This note fixes the
public contract. The engine that computes the plan lives in `src/pipeline/invalidation.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `INVALIDATION_PLAN_VERSION`, and the JSON schema ships as
`schema/invalidation-plan.schema.json`.

A warm build reuses the pages whose inputs did not change and renders only the ones that did. The invalidation plan is
the public record of that work: what changed, which page outputs it affected, the shortest causal chain from each output
to each changed input, and — when the graph cannot name the affected set — why a full build was the only safe answer.

`mizzen build --diagnose` writes the plan to `.mizzen/invalidation-plan.json` beside the site. The file is not
publishable and is left out of the build hash, like the build report next to it.

## Version boundary

- `INVALIDATION_PLAN_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with
  `invalidation-plan.unknown-key` instead of being guessed or dropped.
- An additive field keeps version 1. A change to what an entry means, to how a chain is chosen, or to an existing field
  bumps the version.
- The reader is `parseInvalidationPlan(value)`. It returns either the plan or a list of `{ path, code, message }`
  problems positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `complete` | yes | `true` when the graph cannot name the affected set and every output is listed; `false` for a narrow plan. |
| `reasons` | yes | The full-build reasons, sorted; empty for a narrow plan, and never empty for a complete one. |
| `changes` | yes | The direct changes, sorted by path. |
| `outputs` | yes | The affected outputs only, sorted by id. An output nothing depends on is absent. |
| `collections` | yes | The affected collections only, sorted by id: the ones whose lists, feeds, and indexes rebuild. |

A **reason** is `{ kind, detail }`, where `kind` is `plugin`, `theme`, `output`, `runtime`, `unknown`, or `renamed`.

A **change** is `{ kind, path }`, plus `from` for a rename and `node` for a path that resolved to a graph node. `kind` is
`changed`, `deleted`, or `renamed`.

An **output** is `{ id, url, action, direct, transitive }`. `action` is `rebuild` or `delete`. `direct` holds the changes
the output depends on itself; `transitive` holds the ones it reaches through another node. Both lists are sorted by chain
length then node id.

A **collection** is `{ id, name, scope, records, causes }`. `scope` is `records` when the plan names the ones that moved,
or `full` when the whole collection is read again, in which case `records` is empty.

A **cause** is `{ kind, node, explanation, chain }`. `kind` is `changed`, `deleted`, `renamed`, `global`, or `unknown`.
`node` is the changed node's id, or a synthetic id for a change outside the graph. `chain` is the shortest walk from the
output to the changed input: the first step is the output, the last is the input, and `explanation` is that walk as one
line.

A **step** is `{ id, kind, path }`, plus `pos` when the dependency has a source position. `kind` is a dependency node
kind (`page`, `include`, `data`, `navigation`, `asset`, `output`, `record`, `collection`) or `external` for a change the
graph could not model.

## What a plan promises

- **Narrow over complete when it can be.** A plan is complete only when the graph cannot name the affected set: a
  rename, a changed path with no node, or a plugin, theme, output, or runtime change. Otherwise it is narrow and lists
  only the outputs a change reaches.
- **A chain is the shortest causal walk.** The graph's edges point from a dependent to a dependency, so a walk from an
  output reaches each changed input along the shortest path. Cycles and duplicate edges collapse to one chain.
- **Byte-identical for equivalent builds.** Every list is sorted and every path is relative, so two builds over
  equivalent graphs and change sets serialize the same bytes, with one trailing LF.
- **A full build says why.** A complete plan always records at least one reason; a complete plan with no reason is
  refused.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the plan.

| Code | When |
| --- | --- |
| `invalidation-plan.type` | The document, or one field, has the wrong JSON type. |
| `invalidation-plan.version` | `version` is not 1. |
| `invalidation-plan.unknown-key` | A top-level field version 1 does not name. |
| `invalidation-plan.reason` | A reason is not `{ kind, detail }`, names an unknown kind, or a complete plan records none. |
| `invalidation-plan.change` | A change names an unknown kind, an empty path, or a field version 1 does not name. |
| `invalidation-plan.output` | An output has no id, no url, or an action that is not `rebuild` or `delete`. |
| `invalidation-plan.collection` | A collection is missing, has a bad scope, or lists non-string records. |
| `invalidation-plan.cause` | A cause names an unknown kind, an empty node or explanation, or no chain. |
| `invalidation-plan.chain` | A cause chain is not a non-empty list. |
| `invalidation-plan.step` | A step has no id, an unknown kind, or no path. |
| `invalidation-plan.pos` | A position is not five whole numbers of at least 1 with the end not before the start. |

## Fixtures and tests

`test/fixtures/verified-change/incremental-outputs/` holds the representative cases:

- `plan-narrow.json` — one output after a page and snippet edit, with direct and transitive chains.
- `plan-complete.json` — every output after a theme change, with one reason.
- `plan-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.
- `expected.json` — the pinned shapes and the exact code and path of each problem.

`test/incremental-outputs-spec.test.ts` checks the fixtures against the contract and the published schema.
`test/incremental-outputs-diagnose.test.ts` runs the real CLI: a cold build writes a complete plan, one edit writes a
narrow plan, both are deterministic and leak no absolute path. `test/verified-change/incremental-outputs.test.ts` is
case `acc-0210-incremental-outputs`: it compiles the package into a temporary folder and runs the installed binary,
confirming the plan from the artifact a user installs.
