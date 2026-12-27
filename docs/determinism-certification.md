# Deterministic Output Certification

Status: version 1, shipped in 0.2.14 (`0214-determinism-certification`, epic [#2272](https://github.com/velella-sh/mizzen/issues/2272),
work items #2273, #2274, #2275). The contract is [src/contracts/determinism.ts](../src/contracts/determinism.ts), the
builder is [src/reproduce/certification.ts](../src/reproduce/certification.ts), and the fixtures are
`test/fixtures/verified-change/determinism-certification/`.

A build is deterministic when the same locked inputs and the same producer give the same publishable bytes, whatever
operating system, Node version, locale, or time zone ran it. `mizzen reproduce` rebuilds one recorded report here and
compares it; this contract certifies a whole matrix of recorded builds together, and it verifies each record on its
own before comparing any two.

The certification reuses the [Public Reproducibility Comparison](verified-change/reproducibility-challenge.md)'s
build record. It adds no second build format: every run is a `ReproducibilityBuild`, and the operating system is the
`environment.os` the build report now records. The build report stays format 1: `os` is an additive environment field,
like `lang` and `sourceDateEpoch`, and a report without it reads as before.

The certification is deterministic and offline. It reads no file, network, clock, or environment value, and every list
is sorted by code point, so the same records always give the same bytes.

## Version boundary

- `DETERMINISM_CERTIFICATION_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level or run field version 1 does not name is refused with
  `determinism-certification.unknown-key` instead of being guessed or dropped.
- Additive fields and new helper functions keep version 1. A change to what `certified` means, to the verdict rule, or
  to an existing field bumps the version.

The contract types live in `src/contracts/determinism.ts` and are type-only. The builder compiles into the package as
`dist/reproduce/certification.js`, so a consumer can import it from an installed package:

```ts
import { createDeterminismCertification, determinismCertificationJson } from "./node_modules/@velella/mizzen/dist/reproduce/certification.js";
```

The CLI is the public entry point; the acceptance case drives `mizzen reproduce --certify` instead of importing.

## Input shape

`createDeterminismCertification(input)` accepts:

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `runs` | yes | Two or more build records; they are sorted by id, so input order changes nothing. |

Each run is the comparison's build record: `id`, `inputs` (`{ locks, data, content }`, each a map of relative path to
SHA-256), `config` (`{ sha256 }`, plus `referenceDate` when the build pinned a day), `tools`
(`{ mizzen, node, theme: { name, version } }`), `environment` (`{ timezone, locale }`, plus `os`, `lang`, and
`sourceDateEpoch` when the build recorded them), and `outputs` (`{ hash, files }`). Every digest is 64 lowercase
hexadecimal characters, and every path is relative, uses forward slashes, and has no `..` segment.

## Independent verification

A record is verified before it is trusted:

- The whole-output digest is recomputed from the published file digests with the same rule the build uses,
  `buildHashOf(files)`. A record whose `outputs.hash` is not that value is refused at `/runs/<i>/outputs/hash`; it never
  reaches the comparison.
- Every output path must be one a build identity can name: relative, `/`-separated, and free of control characters.
- Each run's `receipt` in the report is the SHA-256 of its canonical record, so a reader can recompute it from the
  record it names. The report's `id` is the SHA-256 of the canonical report without it.

## The verdict

`verdict` is `certified` exactly when every run recorded the same locked inputs, the same `config.sha256` and
`referenceDate`, the same `tools.mizzen`, theme name, and theme version, and the same output digests. Two different
bytes are never called certified.

The operating system, Node version, locale, and time zone may differ: that is the matrix this document certifies over.
A run whose `environment.os`, `tools.node`, `environment.locale`, `environment.timezone`, `environment.lang`, or
`environment.sourceDateEpoch` differs is listed in `differences` and does not change the verdict; the first four are
also the values `axes` summarizes, while `lang` and `sourceDateEpoch` appear only in `differences`. Every other
difference - an input, the config, the producer, or an output - does.

## Output shape

The builder returns exactly one of:

- a `DeterminismCertification` with every list sorted;
- a list of `{ path, code, message }` problems, and no report.

The report carries `version`, `format` (`"mizzen-determinism-certification"`), `id`, `runs`, `axes`, `verdict`,
`reason`, `first`, and `differences`.

| Field | Meaning |
| --- | --- |
| `runs` | Every run, sorted by id: its `id`, `os`, `node`, `locale`, `timezone`, `receipt`, and whole-output digest `outputs`. |
| `axes` | The distinct `os`, `node`, `locale`, and `timezone` values the matrix took, each sorted. `os` is `unknown` for a record that names none. |
| `verdict` | `certified` or `diverged`. |
| `reason` | One sentence saying what the verdict rests on. |
| `first` | The first difference that bears on the verdict, in category then path order; absent when certified. |
| `differences` | Every difference of every run against the reference run (the first by id), each with the `run` it belongs to, its `category`, its `path`, and the two values when both sides have one. |

## Canonical representation

`determinismCertificationJson(report)` is the text a producer writes and a consumer hashes: canonical JSON with object
keys sorted at every level, no insignificant whitespace, and exactly one trailing LF.
`determinismCertificationText(report)` is the short summary the CLI prints: the verdict and reason, the four axes, one
line per run, and the first difference.

## CLI

```bash
mizzen reproduce --certify linux.json darwin.json windows.json --format json
```

Every positional is a build report `mizzen build --diagnose` wrote, from any environment; the run id is the report path
relative to the working directory without `.json`, or the file name when that path leaves the directory. No site is
built and no theme is needed. The command exits `0` when certified, `1` when diverged, and `2` when a report cannot be
read or the input is invalid.

## Diagnostics

The run is the comparison's build record, so its shape problems keep the `reproducibility-comparison.*` codes; the
certification adds the codes for what only it checks. Every problem names a JSON Pointer and one sentence that says
what to write instead.

| Code | When |
| --- | --- |
| `determinism-certification.version` | `version` is not 1, or the input is not an object. |
| `determinism-certification.unknown-key` | A top-level or run field version 1 does not name. |
| `determinism-certification.type` | `runs` is not a list. |
| `determinism-certification.runs` | `runs` holds fewer than two records. |
| `determinism-certification.duplicate-run` | Two runs share an id. |
| `determinism-certification.outputs` | `outputs.hash` is not the hash of `outputs.files`. |
| `determinism-certification.path` | An output path is absolute, uses backslashes, escapes with `..`, or has a control character. |
| `reproducibility-comparison.build` | A run lacks a non-empty id or one of the five required sections. |
| `reproducibility-comparison.digest` | A value that must be a SHA-256 is not 64 lowercase hexadecimal characters. |
| `reproducibility-comparison.path` | An input or output path is absolute, uses backslashes, or escapes with `..`. |
| `reproducibility-comparison.config` | `referenceDate` is not a single `YYYY-MM-DD` day. |
| `reproducibility-comparison.environment` | `timezone` or `locale` is empty or not a string, or another environment field is not a string. |

The builder reports every problem it finds before deciding; any problem stops report building, because a report over a
guessed record would not be the one a consumer reads. Problems are sorted by path, then code, then message.

## Fixtures and tests

`test/fixtures/verified-change/determinism-certification/` holds the representative cases:

| Fixture | Expected |
| --- | --- |
| `input-valid.json` | Three cells - Linux/Node 24/UTC, macOS/Node 24/Asia-Tehran, Windows/Node 22/UTC - with the same inputs, config, and output digests. The verdict is `certified`, 7 environment or Node differences are listed, and the four axes name every cell. |
| `input-diverged.json` | The same matrix with one changed output file on the Windows cell, and its whole-output digest rebuilt. The verdict is `diverged`, and the first blocking difference is the `outputs` path. |
| `input-invalid.json` | A version 2 document with an unknown top-level field, an empty locale, an unknown run field, a repeated id, a bad digest, an escaping path, a bad reference date, a non-string operating system, an empty id, and a whole-output digest that is not its file map. |
| `expected.json` | The pinned verdicts, reasons, axes, run order, difference count, first difference, and the positioned refusal of each invalid value. |

`test/determinism-certification-spec.test.ts` recomputes every receipt and whole-output digest from the fixtures,
checks the report id, the canonical JSON and summary text, the order independence, every refusal, the CLI parsing, and
the release scope. `test/verified-change/determinism-certification.test.ts` is case
`acc-0214-determinism-certification`: it packs and installs the tarball, records its SHA-256, and runs the same
scenario twice from the installed package.
