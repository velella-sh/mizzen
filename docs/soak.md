# Long-running reliability

Status: version 1, specified for 0.2.12 (`0212-soak-reliability`, #2159, #2173, #2174, #2175). This note fixes the public
contract. The engine that runs the soak lives in `src/soak/run.ts`, the report model and reader in `src/soak/report.ts`,
and the two entry-layer scenarios (the watch session and the gateway) in `src/cli/soak.ts`; the frozen types ship from
`@velella/mizzen/contracts` with `SOAK_REPORT_VERSION`, and the JSON schema ships as `schema/soak.schema.json`.

A docs engine is only dependable if it stays dependable while it keeps running. `mizzen soak` is the public record of
that promise: it takes one reference output — the bytes of one cold build — and exercises the four situations a
long-lived process meets. Each one must reproduce those bytes exactly and leave nothing behind. It writes the versioned
`SoakReport` to `.mizzen/soak.json` beside the site, and a replayable trace to `.mizzen/soak.trace.json`: one verify
event per scenario, pinned to the reference digest, that `mizzen trace replay .mizzen/soak.trace.json` reads back
without running anything. Neither file is publishable, and both are left out of the build hash, like the build report
and the cache proof next to them.

## Version boundary

- `SOAK_REPORT_VERSION` is `1`, exported from `@velella/mizzen/contracts` as an integer constant.
- Version 1 owns the field names below. A top-level field version 1 does not name is refused with `soak.unknown-key`
  instead of being guessed or dropped.
- An additive field keeps version 1. A change to what a scenario means, to the set of scenarios, or to an existing field
  bumps the version.
- The reader is `parseSoakReport(value)`. It returns either the report or a list of `{ path, code, message }` problems
  positioned by JSON Pointer, and never both.

## Shape

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. |
| `digest` | yes | SHA-256 of the reference output: `path\0sha256` of every file, sorted by path, hashed once more. |
| `scenarios` | yes | Every long-running situation, in canonical order; one entry per scenario id. |

A **scenario** is `{ id, status, cycles }`, plus `digest` and `files` when it passed, `leaks` and `pos` when it failed,
and `note` when it was skipped.

- `id` is `repeated-builds`, `watch-session`, `concurrent-gateway`, or `crash-recovery`.
- `status` is `passed` when the reference bytes came back and nothing leaked, `skipped` when the platform cannot run
  the scenario, and `failed` otherwise.
- `cycles` is how many times the scenario repeated its operation: builds, rebuilds, gateway calls, or recovery
  attempts. It is always at least 1, so a run that did nothing cannot read as a pass.
- `digest` is the SHA-256 of the output a `passed` scenario left, which must equal the report's `digest`.
- `files` is how many output files the scenario verified.
- `leaks` names what a `failed` scenario left behind, when it leaked something: a `staging` folder a build or restore
  staged beside the output, a `temporary` or backup folder a cache operation staged, a `lock` that outlived its writer,
  or an open `resource`. Each row is `{ kind, count }`, and `count` is at least 1. A build that wrote the wrong bytes is
  a failure but not a leak, so `leaks` is absent there.
- `note` says why a `skipped` scenario could not run; a `skipped` scenario always names one.
- `pos` is `{ file, line, column, endLine, endColumn }`, 1-based, naming the output or state file a `failed` scenario
  points at. A `failed` scenario always names one, whether it leaked something or wrote the wrong bytes.

## What a report promises

- **A repeated build is the same build.** `repeated-builds` builds the site again with the cache on, cycle after cycle,
  and every cycle must write exactly the reference bytes. A staging folder left beside the output fails the scenario,
  and the report names it as a `staging` leak.
- **A long-running watcher leaks nothing.** `watch-session` drives one `mizzen watch` session through several rebuilds,
  stops it, and checks both the output bytes and the process's open handles. A watcher that did not close shows up as a
  `resource` leak, and the run fails rather than leaving the handle to a later process.
- **Concurrent calls drain.** `concurrent-gateway` runs more gateway calls at once than the in-flight limit allows, so
  the queue has to work. Every call must succeed, and once they settle the health report must show no running or
  waiting call: a retained queue slot is a `resource` leak.
- **A crash is recovered, not inherited.** `crash-recovery` plants the state a killed build leaves — an abandoned cache
  lock from a dead PID, a cache temporary folder, and a cache backup folder — then builds with the cache on. The
  recovery must break the dead lock, sweep the abandoned folders, and reproduce the reference bytes. State that
  outlives the recovery is a `lock` or `temporary` leak.
- **Byte-identical for equivalent runs.** Scenarios are in canonical order, every digest is computed the same way, and
  the run reads no clock, no network, and no unordered map — so two runs over the same site write the same report bytes,
  with one trailing LF.

## Diagnostics

The reader reports every problem it finds before deciding, sorted by path then code, and a shape problem stops the
report.

| Code | When |
| --- | --- |
| `soak.type` | The document, or one field, has the wrong JSON type. |
| `soak.version` | `version` is not 1. |
| `soak.unknown-key` | A top-level field version 1 does not name. |
| `soak.digest` | The report's `digest` is not 64 lowercase hex characters. |
| `soak.scenario` | A scenario has an unknown id, status, or leak kind, an unknown key, a cycle count below 1, a bad digest or count, no digest when it passed, no position when it failed, or no note when it was skipped. |
| `soak.pos` | A position is not five whole numbers of at least 1 with the end not before the start. |
| `soak.duplicate-scenario` | A scenario id appears twice. |
| `soak.missing-scenario` | A scenario this version names is missing from the report. |

## Fixtures and tests

`test/fixtures/verified-change/soak/` holds the representative cases:

- `report-ok.json` — a clean run: all four scenarios reproduced the reference digest and none leaked.
- `report-skipped.json` — the watch scenario is `skipped` on a host that cannot open a recursive watcher; the note says
  why, and the report still passes.
- `report-failed.json` — one scenario left a staging folder, another left a resource and a lock; the report the CLI
  must exit `1` on.
- `report-invalid.json` — one value for every diagnostic above; the positioned problems it must produce.

`test/soak-spec.test.ts` checks the fixtures against the contract and the published schema. `test/soak-diagnose.test.ts`
runs the real CLI: a clean site proves every scenario, two runs write byte-identical reports, `--format json` prints the
file's own bytes, the run writes a trace `mizzen trace replay` reads back, a planted staging folder fails the build
scenario and exits `1`, and a run leaves no cache lock behind. `test/verified-change/soak-reliability.test.ts` is case
`acc-0212-soak-reliability`: it packs the tarball, records its SHA-256, installs it into a clean project, and runs the
scenario twice from the installed binary, confirming the proof from the artifact a user installs.
