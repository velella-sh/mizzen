// acc-0210-receipt-chain-2: the two public entry points expose the receipt chain. `mizzen conformance` runs a `chain`
// case kind, and `mizzen trace replay --chain` verifies a chain against the trace that recorded the run, in text and
// JSON. A tampered chain, a foreign trace, and a mismatched approval each exit 1 with a stable code; a usage error
// exits 2.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main, parseArgs } from "../src/cli/index.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/receipt-chain/", import.meta.url));
const MANIFEST = `${DIR}chain-conformance.json`;
const TRACE = `${DIR}trace.json`;
const OTHER_TRACE = `${DIR}other-trace.json`;
const CHAIN = `${DIR}chain.json`;
const TAMPERED = `${DIR}tampered-chain.json`;

/** A capture sink for the command's streams. */
function capture() {
  const writes: string[] = [];
  const errors: string[] = [];
  const logs: string[] = [];
  return {
    writes,
    errors,
    logs,
    io: {
      write: (text: string) => void writes.push(text),
      error: (message: string) => void errors.push(message),
      log: (message: string) => void logs.push(message),
    },
  };
}

test("#2090 the parser accepts --chain only for trace replay", () => {
  assert.deepEqual(parseArgs(["trace", "replay", "t.json", "--chain", "c.json"]), {
    options: { command: "trace", args: ["replay", "t.json", "--chain", "c.json"] },
  });
  // The trace command is pass-through, so a wrong subcommand is refused by the trace parser, not here.
  const c = capture();
  return main(["trace", "show", TRACE, "--chain", CHAIN], c.io).then((code) => {
    assert.equal(code, 2);
    assert.match(c.errors.join("\n"), /--snapshot, --expect, and --chain are only valid for trace replay/u);
  });
});

test("#2090 conformance runs a chain case and passes the checked-in manifest", async () => {
  const c = capture();
  assert.equal(await main(["conformance", MANIFEST, "--format", "json"], c.io), 0, c.errors.join("\n"));
  const report = JSON.parse(c.writes.join("")) as {
    readonly passed: boolean;
    readonly cases: readonly { readonly id: string; readonly status: string; readonly codes: readonly string[] }[];
  };
  assert.equal(report.passed, true);
  assert.deepEqual(report.cases.map((entry) => entry.id), ["invalid-chain", "tampered-chain", "valid-chain", "version-mismatch"]);
  assert.ok(report.cases.every((entry) => entry.status === "passed"));
  const tampered = report.cases.find((entry) => entry.id === "tampered-chain")!;
  assert.deepEqual(tampered.codes, ["receipt-chain.check-id"]);
});

test("#2090 a chain that does not match the trace fails conformance with the chain's code", async () => {
  // The tampered chain meets no `valid` expectation, so a manifest that declares it valid must fail the run.
  const forced = { version: 1, cases: [{ id: "forced", kind: "chain", expectation: "valid", fixture: "tampered-chain.json" }] };
  const dir = mkdtempSync(join(tmpdir(), "chain-conformance-"));
  try {
    writeFileSync(join(dir, "tampered-chain.json"), readFileSync(TAMPERED));
    const path = join(dir, "forced.json");
    writeFileSync(path, JSON.stringify(forced));
    const failed = capture();
    assert.equal(await main(["conformance", path, "--format", "json"], failed.io), 1);
    const report = JSON.parse(failed.writes.join("")) as { readonly passed: boolean; readonly cases: readonly { readonly status: string }[] };
    assert.equal(report.passed, false);
    assert.equal(report.cases[0]?.status, "failed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2090 trace replay --chain verifies a matching chain in text and JSON, writing nothing", async () => {
  const text = capture();
  assert.equal(await main(["trace", "replay", TRACE, "--chain", CHAIN], text.io), 0, text.errors.join("\n"));
  assert.match(text.writes.join(""), /replay ok/u);
  assert.match(text.writes.join(""), /receipt chain [0-9a-f]{64} verifies against trace [0-9a-f]{64}/u);
  assert.match(text.writes.join(""), /nothing was written/u);

  const json = capture();
  assert.equal(await main(["trace", "replay", TRACE, "--chain", CHAIN, "--json"], json.io), 0, json.errors.join("\n"));
  const result = JSON.parse(json.writes.join("")) as {
    readonly replay: { readonly ok: boolean };
    readonly chain: { readonly id: string };
    readonly verification: { readonly ok: boolean; readonly trace: string };
  };
  assert.equal(result.replay.ok, true);
  assert.equal(result.verification.ok, true);
  assert.match(result.chain.id, /^[0-9a-f]{64}$/u);
});

test("#2090 a tampered chain fails replay --chain at the chain's own code", async () => {
  const c = capture();
  assert.equal(await main(["trace", "replay", TRACE, "--chain", TAMPERED], c.io), 1);
  assert.match(c.errors.join("\n"), /receipt-chain\.check-id/u);
});

test("#2090 a chain paired with a trace that recorded another run fails with the phase and path codes", async () => {
  const c = capture();
  assert.equal(await main(["trace", "replay", OTHER_TRACE, "--chain", CHAIN], c.io), 1);
  const errors = c.errors.join("\n");
  assert.match(errors, /receipt-chain\.trace-approval/u);
  assert.match(errors, /receipt-chain\.trace-publish|receipt-chain\.trace-phase/u);
});

test("#2090 an unknown option and an unreadable chain are usage errors", async () => {
  const unknown = capture();
  assert.equal(await main(["trace", "replay", TRACE, "--chain", CHAIN, "--nope", "x"], unknown.io), 2);
  assert.match(unknown.errors.join("\n"), /unknown option: --nope/u);

  const missing = capture();
  assert.equal(await main(["trace", "replay", TRACE, "--chain", `${DIR}missing.json`], missing.io), 2);
  assert.match(missing.errors.join("\n"), /cannot read/u);
});
