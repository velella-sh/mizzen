# Contract changes and upgrade steps for 0.2.12

`0.2.12` hardens `0.2.11` without adding a format, provider, service, or theme surface. It adds the checks a release can
prove instead of remember: a comprehensive security review runs in `mizzen doctor` and closes a private-block leak in
the Markdown twin, the data benchmark budget may only tighten toward its ratchet, `mizzen soak` proves a long-lived
process reproduces the reference bytes and leaves nothing behind, the exported API is frozen against a removal or
signature change the stability contract did not announce, an independent implementation cross-checks producer and
consumer conformance, an upgrade or a migration writes one lossless assurance record, a first-time guide's commands are
proved and a broken block fails at the line a reader copies, module boundaries, complexity, coverage, and runtime
dependencies are gated in CI, and a release candidate is validated on pinned real sites. An existing `0.2.11` site needs
no content migration: every new command, flag, report, and contract is opt-in, and a site that sets none of them writes
the same 197 public files, 33 canonical links, two redirect rules, and 31 sitemap URLs as before. That result is recorded
in `fixtures/compat-0.2.11/README.md` and checked by `test/compat-0.2.11.test.ts`.

The package export map is unchanged: `@velella/mizzen`, `./contracts`, `./producer`, `./consumer`, `./reports`, and
`./package.json` resolve as in `0.2.11`. The theme contract stays major `1` and minor `12`: nothing a theme reads
changed, so a `0.2.11` theme builds the same pages. The security-review, benchmark-ratchet, soak-report, API-snapshot,
migration-assurance, docs-acceptance, maintainability, and production-validation contracts start at version `1`, and
the change-conformance manifest stays version `1` because its `kind` was already open. Each change below names the public
entry point that proves it.

## Update and check

```sh
npm install --save-dev @velella/mizzen@0.2.12
npx mizzen check .
npx mizzen build . --out dist
npx mizzen verify dist
```

Keep the theme you have. Lateen `0.2.8` is the published theme the release compares with. Node 24 or later is still
required.

## Comprehensive security review (`security-assurance`)

- **Public entry:** `mizzen doctor`, `SECURITY_REVIEW_VERSION = 1`, the security-review types, and
  `schema/security-review.schema.json`.
- **What changed:** `mizzen doctor` runs a `security` check over the bytes the build just wrote: it scans for a
  credential or this machine's own folder, proves a private page, record, and block stay out of a public build, probes
  the host's sandbox boundary, and exercises redaction and the provider boundary. A failed check is a stable
  `security-review.*` code at the file it names, in text, JSON, and SARIF. Remediating the one leak the review caught, a
  `:::private` block is now blanked from the Markdown a page publishes, not only from its HTML: the twin and
  `llms-full.txt` keep the block's line count and offsets, so a span still points at the same place.
- **Migration:** none. A site with no private block, credential, or machine path passes and writes the same bytes; a
  site that relied on a private block appearing in its Markdown twin now correctly does not publish it.
- **Case:** `acc-0212-security-review`.
- **Example:**

```sh
npx mizzen doctor . --format json
```

## Performance budget enforcement (`performance-ratchet`)

- **Public entry:** `DATA_BENCHMARK_RATCHET_VERSION = 1`, `readDataBenchmarkRatchet`, `checkRatchet`,
  `ratchetOfBudget`, and `bench/ratchet.json` beside `bench/budget.json`.
- **What changed:** a committed benchmark budget may only tighten toward the ratchet. A limit raised is
  `benchmark.ratchet-loosened`, a case or metric dropped is `benchmark.ratchet-dropped`, and each is reported at the
  budget key's line and column before any build. `--write-ratchet` writes a faster run's tightened ceilings back.
- **Migration:** none for a site. A contributor's `node scripts/bench-data.ts --check bench/budget.json --ratchet
  bench/ratchet.json` gates the budget a release runs against.
- **Example:**

```sh
node scripts/bench-data.ts --check bench/budget.json --ratchet bench/ratchet.json
```

## Long-running reliability (`soak-reliability`)

- **Public entry:** `mizzen soak`, `SOAK_REPORT_VERSION = 1`, the `SoakReport` types, and `schema/soak.schema.json`.
- **What changed:** `mizzen soak` repeats a build, drives one `mizzen watch` session, runs more concurrent gateway calls
  than the in-flight limit allows, and recovers from a planted crash. Each scenario must reproduce the reference bytes
  and leave no state, process, or resource behind. It writes `.mizzen/soak.json` and a replayable
  `.mizzen/soak.trace.json`, and exits `1` on a failed or leaking scenario.
- **Migration:** none. The report and trace are written beside the site, are not publishable, and are left out of the
  build hash like the build report and the cache proof.
- **Case:** `acc-0212-soak-reliability`.
- **Example:**

```sh
npx mizzen soak . --cycles 3 --concurrency 8
```

## API stability and deprecation (`api-freeze`)

- **Public entry:** `API_SNAPSHOT_VERSION = 1`, `snapshotPackage`, `checkApiCompatibility`, the `ApiSnapshot` and
  `ApiReport` types, and `schema/api-snapshot.schema.json`.
- **What changed:** `snapshotPackage` records the exports a release publishes — CLI command phrases, checked-in schema
  file names, and SDK exports with their normalized signatures — sorted so two runs write byte-identical bytes.
  `checkApiCompatibility` refuses a removal or a signature change the baseline stability contract never deprecated and
  announced, naming the code and the snapshot position; an announced change that reached its removal version passes.
- **Migration:** none. The snapshot and the check read a built package offline and change no output.
- **Case:** `acc-0212-api-freeze`.
- **Example:**

```ts
import { checkApiCompatibility, snapshotPackage } from "@velella/mizzen/contracts";
```

## Independent producer and consumer conformance (`independent-conformance`)

- **Public entry:** `mizzen conformance` with the new `producer` and `consumer` kinds.
- **What changed:** the two kinds are judged by an implementation written from the contract rather than the engine's
  own parser, and cross-checked against the engine. A case passes only when both agree; a disagreement fails with
  `change-conformance.disagreement`. The manifest and report stay version `1` because `kind` was already open.
- **Migration:** none. Existing `envelope`, `bundle`, and `chain` cases run unchanged.
- **Case:** `acc-0212-independent-conformance`.
- **Example:**

```sh
npx mizzen conformance conformance.json --format json
```

## Lossless upgrades and migrations (`migration-assurance`)

- **Public entry:** `MIGRATION_ASSURANCE_VERSION = 1`, `mizzen diff --assurance <file>`,
  `mizzen import --assurance <file>`, and `schema/migration-assurance.schema.json`.
- **What changed:** both commands write one versioned record that says whether every address, the content behind it,
  the published order, and a way back to the previous state were kept. The command exits `1` when anything is lost, and a
  record is created with `wx` so a stale file cannot hide a changed result.
- **Migration:** none. The record is opt-in and no build output changes.
- **Case:** `acc-0212-migration-assurance`.
- **Example:**

```sh
npx mizzen diff dist-before dist-after --assurance assurance.json
```

## Documentation acceptance (`docs-acceptance`)

- **Public entry:** `DOCS_ACCEPTANCE_VERSION = 1`, the `docs-acceptance.json` manifest, the
  `.mizzen/docs-acceptance.json` report, `node scripts/docs-acceptance.ts --root site`, and `mizzen check site`.
- **What changed:** a manifest names each guide fence and the repository test that proves its command; a run executes
  those tests and writes one outcome per check; `mizzen check site` reports `docs-acceptance.failed` at the block's own
  line, `docs-acceptance.not-run` for an unproved block, and `docs-acceptance.no-report` when a manifest has no report.
- **Migration:** none. A site with no manifest gets no new finding.
- **Case:** `acc-0212-docs-acceptance`.
- **Example:**

```sh
node scripts/docs-acceptance.ts --root site
npx mizzen check site
```

## CI checks for maintainability (`maintenance-gates`)

- **Public entry:** `npm run gates`, `npm run test:coverage`, `MAINTAINABILITY_GATES_VERSION = 1`,
  `maintenance/budget.json`, and `schema/maintainability.schema.json`.
- **What changed:** four gates run in CI — module boundaries (no engine module imports an entry layer, no unrecorded
  contracts leak or value-import cycle), file complexity, line coverage, and runtime dependencies. Each failure carries
  a stable `maintenance.*` code and its source line, and every pin is the debt `0.2.11` shipped, so a pin may shrink but
  not grow.
- **Migration:** none for a site. A contributor runs the same gates locally; `coverage/maintainability.json` records the
  report.
- **Case:** `acc-0212-maintainability`.
- **Example:**

```sh
npm run gates
npm run test:coverage
```

## Validation on real sites and workflows (`production-proof`)

- **Public entry:** `mizzen verify --validation <report> [--out <file>]`, `PRODUCTION_VALIDATION_VERSION = 1`,
  `readProductionValidation`, and `schema/production-validation.schema.json`.
- **What changed:** a checked-in report pins real sites and the workflows run on them — each site built, verified,
  rebuilt and diffed, or packed. `mizzen verify --validation` reproduces the recorded build hash, file count,
  diagnostics, and pack digest, and exits `1` when a site regresses, a case cannot run, or the recorded facts change.
- **Migration:** none. `--validation` cannot be combined with `--hash` or `--runtime`, and it writes nothing to the site
  unless `--out` names a fresh file.
- **Case:** `acc-0212-production-proof`.
- **Example:**

```sh
npx mizzen verify --validation production-validation.json
```
