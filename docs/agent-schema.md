# Agent schema

Status: version 1, shipped in 0.2.14 (`0214-contract-freeze`, epic [#2264](https://github.com/velella-sh/mizzen/issues/2264)).
The command is `mizzen agent schema [name] [--format json|text]`, implemented in
[src/agent-cli/index.ts](../src/agent-cli/index.ts) over the command contracts in
[src/agent-cli/schema.ts](../src/agent-cli/schema.ts). It is the machine-readable half of the public contract freeze;
the other half is the API snapshot, documented in [api-freeze.md](api-freeze.md), and the frozen versions are in
[contract-freeze.md](contract-freeze.md).

`mizzen agent schema` is how a client discovers what the agent CLI accepts without reading the source: the list of
names, one name's input, output, and exit codes, the whole command surface, and the frozen contract versions. Every
document is JSON, versioned, and deterministic; `--format text` prints one human line instead.

## Version boundary

`SCHEMA_VERSION` (`AGENT_SCHEMA_VERSION` in [src/contracts/version.ts](../src/contracts/version.ts)) is `1`.

- Keeps version 1: a new command name, a new documented field in a command's `input`, `output`, or `exitCodes`, and a
  new entry in the `cli` or `contract` document, because a client that ignores unknown names and fields still works.
- Bumps the version: a renamed or removed name, a removed field, a changed field meaning, a new exit code, or a changed
  problem code.

## Scope

The document describes the agent CLI surface, not the whole CLI: the names below `agent`, plus the two whole-surface
entries. Every name is listed by `mizzen agent schema` with one summary.

| Name | Document |
| --- | --- |
| `cli` | The whole command surface: every command phrase, its arguments and summary, and every documented option, generated from the help registry. |
| `contract` | The frozen contract versions: `package`, `contracts`, and the `policy` that says when one may change. |
| every other name | `cli`, `summary`, `input`, `output`, and `exitCodes` for that command. |

## Shape

Without a name:

```json
{ "version": 1, "ok": true, "command": "agent.schema", "commands": [{ "name": "contract", "summary": "Read the frozen public contracts..." }] }
```

With a name, the shared header is `version`, `ok`, `command`, `name`, and `summary`, followed by the document above.
`input` and `output` are JSON Schema objects; `exitCodes` maps `0` (success), `1` (refused or failed), and `2` (usage or
invalid input) to their meaning. `mizzen agent schema contract` prints:

```json
{
  "version": 1,
  "ok": true,
  "command": "agent.schema",
  "name": "contract",
  "package": "0.2.13",
  "contracts": [{ "surface": "api", "id": "snapshot", "version": "1" }],
  "policy": "A contract version changes only after the baseline deprecates it with a replacement and the candidate reaches removeIn; a theme minor bump is additive."
}
```

## Diagnostics

A refusal writes `{ "version": 1, "ok": false, "command": "agent.schema", "problems": [...] }` to stdout in JSON format,
one `mizzen: <path>: <code>: <message>` line per problem to stderr, and exits `2`.

| Code | Path | Meaning |
| --- | --- | --- |
| `agent.schema-unknown` | `/name` | The name is not documented; the message names the alternatives. |
| `agent.usage` | `/format` or `""` | The format is not `json` or `text`, an option is unknown, or more than one name was passed. |

## Unknown input

Nothing is guessed. An unknown name is refused at `/name`, an unknown option or format at its path, and a second name at
`""`; each refusal names what was wrong and what the command accepts. A client that receives a name or field it does not
know can ignore it, because the version boundary above only adds names and fields.

## Fixtures and tests

- `schema/cli.schema.json` and `schema/contract-freeze.schema.json` - the published shapes of the `cli` and `contract`
  documents.
- `test/cli-schema.test.ts` - validates the real `cli` document and refuses unknown keys and bad fields.
- `test/contract-freeze-spec.test.ts` - the freeze document, its schema, and every diagnostic.
- `test/release-contract-0.2.14.test.ts` - lists both entry points and checks their promised fields.
- `test/verified-change/contract-freeze.test.ts` - case `acc-0214-contract-freeze`; reads the list, the contract, and
  the CLI surface twice from the installed tarball and keeps both refusals stable.
