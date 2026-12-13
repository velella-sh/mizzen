# Actionable observability

A build and a recorded agent trace already know what they did. This contract connects that record to the three
questions a person asks next: **where is the bottleneck**, **why did this work happen**, and **what do I fix first**.
Nothing here adds off-device telemetry: the report is a projection of the build's own invalidation plan or the trace's
own events.

## Public entry points

```bash
npx mizzen build . --out dist --report
npx mizzen trace show trace.json
npx mizzen trace show trace.json --json
```

Both render one versioned `ActionableReport`. `mizzen build --report` prints the text report of a warm build's rebuild;
a build that had nothing to rebuild prints nothing. `mizzen trace show` prints the trace summary and appends the same
text report; `--json` prints the summary with the report under `actionable`.

The contract version is `ACTIONABLE_REPORT_VERSION` (`1`). The frozen types ship from
`@velella/mizzen/contracts`; the JSON schema is [`schema/actionable-report.schema.json`](../schema/actionable-report.schema.json).

## Scope

The report adds no command and no file of its own: it renders the invalidation plan `mizzen build --diagnose` already writes and the events `mizzen trace` already records. A consumer that needs the raw plan reads `.mizzen/invalidation-plan.json`; a consumer that needs the trace reads the trace file.

## The document

```json
{
  "version": 1,
  "source": "build",
  "bottleneck": {
    "kind": "output",
    "id": "/guide/install/",
    "detail": "/guide/install/ rebuilds from 2 causes; start there.",
    "measure": { "unit": "causes", "value": 2 }
  },
  "rebuild": [
    { "kind": "changed", "detail": "guide/install.md (changed)" },
    {
      "kind": "changed",
      "detail": "output:/guide/install/ → page:guide/install.md (changed)",
      "output": "/guide/install/",
      "pos": { "file": "guide/install.md", "line": 1, "column": 1, "endLine": 1, "endColumn": 9 }
    }
  ],
  "fix": [
    {
      "code": "actionable.inspect-input",
      "detail": "Inspect guide/install.md to confirm /guide/install/ must rebuild.",
      "pos": { "file": "guide/install.md", "line": 1, "column": 1, "endLine": 1, "endColumn": 9 }
    }
  ],
  "failures": []
}
```

| Field | Meaning |
| --- | --- |
| `source` | `build` for a warm build, `trace` for a recorded trace. |
| `bottleneck` | The one thing to look at first: an output or a stage, its id, one sentence, and the measurement (`ms`, `events`, or `causes`). |
| `rebuild` | Why the work happened, in first-appearance order: a changed, deleted, renamed, global, or unknown input, or a recorded decision (`event`). |
| `fix` | The next actions, each with a stable code and an optional exact position. |
| `failures` | The failures the source recorded, each with a stable code, an optional position, and the trace sequence or build output it belongs to. |

The document is closed: `parseActionableReport` refuses a wrong version, an unknown source, bottleneck kind, measure
unit, or cause kind, a value of the wrong type, a negative count, a malformed position, and an unknown key at its own
JSON Pointer, with a stable `actionable.*` code.

## How each entry point fills it

### `mizzen build --report`

The report reads the build's invalidation plan, never a second pass over the site.

- **Bottleneck.** When the plan is narrow, it is the rebuilt output reached by the most causes. When the plan is
  complete (a rename, a plugin, theme, output, or runtime change, or a path the graph cannot model), it is the
  full-build reason, because narrowing was the real bottleneck. A build that rebuilt nothing says so.
- **Rebuild causes.** Every recorded change, every full-build reason, and every output's causal chain, with the input's
  position when the dependency graph recorded one.
- **Fix.** For a narrow plan, the input to inspect at the bottleneck output, or the graph entry to add when the input is
  unknown. For a complete plan, the full-build reason to narrow and any renamed path to register.

### `mizzen trace show`

The report reads the trace's recorded events and timing.

- **Bottleneck.** The stage with the largest summed `durationMs`; when no event recorded a duration, the stage with the
  most events.
- **Rebuild causes.** Every recorded decision, refusal, or approval with a reason, in event order.
- **Failures.** Every `failed` or `refused` event, with the event's file and span when it recorded both.
- **Fix.** Re-run each failed or refused event at its position, then reduce the slowest stage's share.

## Stable codes

| Code | When |
| --- | --- |
| `actionable.failed` / `actionable.refused` | A trace event ended failed or refused. |
| `actionable.rerun-failed` | The fix for a failed or refused event. |
| `actionable.slowest-stage` | The fix that names the trace's slowest stage. |
| `actionable.inspect-input` | The fix that names the changed input behind a narrow rebuild. |
| `actionable.register-input` | The fix for an input the dependency graph cannot name. |
| `actionable.register-rename` | The fix for a rename that forced a full rebuild. |
| `actionable.full-build-reason` | The fix that names why a full rebuild was the only safe answer. |
| `actionable.unknown-key` | The report carries a field version 1 does not name. |
| `actionable.version`, `actionable.enum`, `actionable.string`, `actionable.number`, `actionable.type`, `actionable.pos` | The report's shape is not the one version 1 reads. |

## Determinism

Every list is sorted by the producer: stages in build order, causes in first-appearance order, outputs by URL. A build
report uses no clock and no wall time, so two warm rebuilds of the same edit print the same bytes. A trace report uses
the durations the trace recorded, so two reads of one trace print the same bytes. Nothing is fetched, uploaded, or
sampled off-device.

## Fixtures and verification

- `test/fixtures/actionable/valid-trace.json`, `valid-build.json`, and `invalid.json` pin both sources and every refusal.
- `test/actionable-spec.test.ts` validates the fixtures against the published schema and the parser.
- `test/actionable-build.test.ts` and `test/actionable-trace.test.ts` prove the projections and the text renderer.
- `acc-0213-actionable-observability` runs `mizzen build --report` and `mizzen trace show` twice from the installed
  tarball, requires byte-identical reports, and records the test identifier, commit, and tarball SHA-256.
