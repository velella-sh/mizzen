// acc-0210-sandbox-enforcement-3: the compiled package confines a real run twice from a clean project outside the
// repository, records the same receipt both times, and refuses a run on a host that cannot apply the boundary. The
// package is built into a temporary folder, so this exercises what a consumer installs, not the test sources.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as ContractsModule from "../../src/contracts/index.ts";
import type * as EnforcementModule from "../../src/runtime/sandbox-enforcement.ts";
import type * as RuntimeModule from "../../src/runtime/sandbox.ts";

const PACKAGE = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/verified-change/sandbox-enforcement/", import.meta.url));

const PROFILE = {
  version: 1,
  filesystem: { read: ["**"], write: ["out/**"] },
  network: { allow: [] },
  env: [],
  limits: { cpuMs: 5_000, memoryMb: 256, diskMb: 16, processes: 8, deadlineMs: 5_000, outputBytes: 8_192 },
} as const;

const COMMAND = "/bin/sh";
const ARGS = ["-c", "mkdir -p out; printf 'triangle\\n' > out/result.md; printf 'triangle\\n'"];

let compiled: string;
let project: string;
let runtime: typeof RuntimeModule;
let enforcement: typeof EnforcementModule;
let contracts: typeof ContractsModule;

/** A fixture file copied into the clean project, so the run reads what the reader reads. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(project, name), "utf8")) as T;
}

before(async () => {
  compiled = mkdtempSync(join(tmpdir(), "sandbox-enforcement-package-"));
  execFileSync(
    process.execPath,
    [join(PACKAGE, "node_modules", "typescript", "bin", "tsc"), "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(compiled, "dist")],
    { cwd: PACKAGE, stdio: "pipe" },
  );
  writeFileSync(join(compiled, "package.json"), '{"type":"module"}\n');
  symlinkSync(join(PACKAGE, "node_modules"), join(compiled, "node_modules"), "dir");
  symlinkSync(join(PACKAGE, "schema"), join(compiled, "schema"), "dir");
  project = join(compiled, "fixture");
  // The run happens outside the fixture folder and outside the repository, as a consumer's project would.
  cpSync(FIXTURE, project, { recursive: true });
  const load = async <T>(path: string): Promise<T> => (await import(pathToFileURL(join(compiled, "dist", path)).href)) as T;
  runtime = await load<typeof RuntimeModule>("runtime/sandbox.js");
  enforcement = await load<typeof EnforcementModule>("runtime/sandbox-enforcement.js");
  contracts = await load<typeof ContractsModule>("contracts/index.js");
});

after(() => {
  if (compiled !== undefined) rmSync(compiled, { recursive: true, force: true });
});

test("the installed package reports the sandbox enforcement version", () => {
  assert.equal(contracts.SANDBOX_ENFORCEMENT_VERSION, 1);
});

test("the installed runner confines a real run and accepts the checked-in receipt", async (t) => {
  if (!enforcement.sandboxEnforcementAvailable()) {
    t.skip("the host has no operating-system sandbox");
    return;
  }
  const result = await runtime.runSandbox({ profile: PROFILE, command: COMMAND, args: ARGS });
  assert.equal(result.status, "ok", result.stderr);
  assert.equal(result.stdout, "triangle\n");
  assert.deepEqual(result.receipt?.artifacts.map((artifact) => artifact.path), ["out/result.md"]);
  assert.equal(result.receipt?.enforcement.filesystem, "confined");
  assert.equal(result.receipt?.enforcement.network, "closed");
  assert.ok(result.receipt?.enforcement.method === "sandbox-exec" || result.receipt?.enforcement.method === "bwrap");

  // A receipt this package writes is a receipt its own strict reader accepts.
  const read = runtime.readSandboxReceipt(result.receipt);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.receipt, result.receipt);
  assert.deepEqual(runtime.verifySandboxReceipt(result.receipt!, { stdout: result.stdout, artifacts: [{ path: "out/result.md", data: "triangle\n" }] }).problems, []);

  // The checked-in valid fixture is the shape the package reads and verifies, so the note, the fixture, and the code
  // agree with each other and not only with themselves.
  assert.deepEqual(runtime.readSandboxReceipt(fixture("receipt.valid.json")).problems, []);
});

test("two installed runs of the same command over the same source record the same receipt", async (t) => {
  if (!enforcement.sandboxEnforcementAvailable()) {
    t.skip("the host has no operating-system sandbox");
    return;
  }
  const first = await runtime.runSandbox({ profile: PROFILE, command: COMMAND, args: ARGS });
  const second = await runtime.runSandbox({ profile: PROFILE, command: COMMAND, args: ARGS });
  // `durationMs` is wall-clock time and is documented as never compared; every other field must match exactly, or two
  // runs would not prove the same boundary.
  const stable = (receipt: typeof first.receipt) => {
    assert.ok(receipt !== undefined);
    const { resources, ...rest } = receipt;
    return { ...rest, resources: { diskBytes: resources.diskBytes, outputBytes: resources.outputBytes } };
  };
  assert.deepEqual(stable(first.receipt), stable(second.receipt), "the receipt is deterministic, so two runs prove the same boundary");
});

test("the installed package refuses a write outside the workspace, so the boundary travels with it", async (t) => {
  if (!enforcement.sandboxEnforcementAvailable()) {
    t.skip("the host has no operating-system sandbox");
    return;
  }
  const target = join(realpathSync(compiled), "escaped.txt");
  const result = await runtime.runSandbox({ profile: PROFILE, command: COMMAND, args: ["-c", `printf escaped > '${target}'`] });
  assert.equal(existsSync(target), false, "the write never reached the host");
  // `sandbox-exec` returns `Operation not permitted`; `bwrap`, whose read-only root holds `/tmp`, returns `Read-only
  // file system`. Either way the operating system refused the write.
  assert.match(result.stderr, /Operation not permitted|Permission denied|Read-only file system/u, "the operating system refused the write");
});

test("the installed package denies a network profile instead of running it unconfined", async () => {
  const result = await runtime.runSandbox({
    profile: { ...PROFILE, network: { allow: [{ host: "example.test", port: 443 }] } },
    command: COMMAND,
    args: ["-c", "printf should-not-run"],
  });
  assert.equal(result.status, "denied");
  assert.equal(result.stdout, "");
  assert.deepEqual(result.problems.map((problem) => problem.code), ["sandbox.enforcement-unsupported"]);
  assert.equal(result.receipt, undefined);
});
