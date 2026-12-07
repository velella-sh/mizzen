// acc-0210-sandbox-enforcement-2: the operating-system boundary is applied before the command runs, a host that cannot
// apply it refuses the run, and the receipt names what confined it. The escape and network checks need a real tool, so a
// host without one takes the fail-closed path and the escape checks skip; the refusal itself never skips.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SandboxProfile } from "../../src/contracts/permissions.ts";
import { readSandboxReceipt, removeSandboxWorkspace, runSandbox, verifySandboxReceipt } from "../../src/runtime/sandbox.ts";
import {
  planSandboxEnforcement,
  sandboxBwrapArgs,
  sandboxEnforcementAvailable,
  sandboxProfileText,
} from "../../src/runtime/sandbox-enforcement.ts";
import { parseSandboxProfile } from "../../src/runtime/sandbox-profile.ts";

const hasEnforcement = sandboxEnforcementAvailable();

const limits = { cpuMs: 5_000, memoryMb: 256, diskMb: 16, processes: 16, deadlineMs: 5_000, outputBytes: 8_192 };

function profileOf(network: readonly { host: string; port: number }[] = []): SandboxProfile {
  const parsed = parseSandboxProfile({
    version: 1,
    filesystem: { read: ["**"], write: ["**"] },
    network: { allow: network },
    env: [],
    limits,
  });
  assert.deepEqual(parsed.problems, [], JSON.stringify(parsed.problems));
  assert.ok(parsed.profile !== undefined);
  return parsed.profile;
}

test("#0210-sandbox-enforcement-2 a run records the operating-system control that confined it", async (t) => {
  if (!hasEnforcement) {
    t.skip("the host has no operating-system sandbox");
    return;
  }
  const result = await runSandbox({ profile: profileOf(), command: "/bin/sh", args: ["-c", "printf ok"] });
  assert.equal(result.status, "ok", result.stderr);
  assert.equal(result.stdout, "ok");
  assert.deepEqual(result.receipt?.enforcement, {
    version: 1,
    method: process.platform === "darwin" ? "sandbox-exec" : "bwrap",
    filesystem: "confined",
    network: "closed",
  });
  assert.deepEqual(verifySandboxReceipt(result.receipt!, { stdout: result.stdout }).problems, []);
});

test("#0210-sandbox-enforcement-2 a write outside the workspace is refused by the operating system", async (t) => {
  if (!hasEnforcement) {
    t.skip("the host has no operating-system sandbox");
    return;
  }
  const parent = mkdtempSync(join(tmpdir(), "mizzen-0210-escape-"));
  // The boundary matches canonical paths, and macOS `tmpdir()` sits behind a symlink.
  const target = join(realpathSync(parent), "escaped.txt");
  try {
    const result = await runSandbox({
      profile: profileOf(),
      command: "/bin/sh",
      args: ["-c", `printf escaped > '${target}'`],
    });
    assert.equal(existsSync(target), false, "the write never reached the host");
    // The boundary tool names the refusal itself: `sandbox-exec` returns `Operation not permitted` and `bwrap`, whose
    // read-only root holds `/tmp`, returns `Read-only file system`.
    assert.match(result.stderr, /Operation not permitted|Permission denied|Read-only file system/u, "the operating system refused the write");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("#0210-sandbox-enforcement-2 an offline run cannot open a network route", async (t) => {
  if (!hasEnforcement) {
    t.skip("the host has no operating-system sandbox");
    return;
  }
  // The target is 192.0.2.1 (RFC 5737 TEST-NET-1), which is never routable. A loopback target cannot prove anything:
  // inside a Linux network namespace loopback is up, so a dead loopback port also answers `ECONNREFUSED` on the host. An
  // external TEST-NET address is refused before it leaves the process: `EPERM` under `sandbox-exec`, and `ENETUNREACH`
  // in a `bwrap` network namespace that has no route. A host that is not confined reaches `TIMEOUT`, so a silent pass is
  // impossible. The memory ceiling is raised because Linux enforces it through `ulimit -v`, and Node needs more space
  // than the example profile's 256 MiB. The child writes its outcome to the kept workspace, because a sandboxed `node`
  // can abort on startup and lose stdout.
  const profile = parseSandboxProfile({
    version: 1,
    filesystem: { read: ["**"], write: ["**"] },
    network: { allow: [] },
    env: [],
    limits: { ...limits, memoryMb: 4_096 },
  }).profile;
  assert.ok(profile !== undefined);
  const source = [
    "const { writeFileSync } = require('node:fs');",
    "let done = false;",
    "const finish = (value) => { if (done) return; done = true; writeFileSync('result.txt', value); process.exit(0); };",
    "const s = require('net').connect(80, '192.0.2.1');",
    "s.on('connect', () => finish('OPEN'));",
    "s.on('error', (e) => finish(e.code));",
    "const timer = setTimeout(() => finish('TIMEOUT'), 3000);",
    "timer.unref();",
  ].join(" ");
  const result = await runSandbox({ profile, command: process.execPath, args: ["-e", source], keepWorkspace: true });
  try {
    if (result.receipt?.enforcement.network !== "closed") {
      t.skip("this host cannot close the network, so there is no boundary to test");
      return;
    }
    assert.ok(result.workspace !== undefined);
    const written = join(result.workspace.overlay, "result.txt");
    assert.ok(existsSync(written), `the check ran and wrote its outcome: ${result.stderr}`);
    assert.match(readFileSync(written, "utf8"), /^EPERM$|^ENETUNREACH$|^EHOSTUNREACH$/u, "the operating system refused the route before the packet left the process");
  } finally {
    if (result.workspace !== undefined) await removeSandboxWorkspace(result.workspace);
  }
});

test("#0210-sandbox-enforcement-2 a profile that names a network destination is refused, not run unconfined", async () => {
  // This version enforces a closed network. A destination it cannot open fails closed with a stable code.
  const result = await runSandbox({
    profile: profileOf([{ host: "example.test", port: 443 }]),
    command: "/bin/sh",
    args: ["-c", "printf should-not-run"],
  });
  assert.equal(result.status, "denied");
  assert.equal(result.stdout, "", "the command never ran");
  assert.deepEqual(
    result.problems.map((problem) => problem.code),
    ["sandbox.enforcement-unsupported"],
  );
  assert.equal(result.receipt, undefined, "a run that did not start leaves no receipt");
});

test("#0210-sandbox-enforcement-2 the macOS profile confines writes to the run folders and closes the network", () => {
  const text = sandboxProfileText({ root: "/run", overlay: "/run/overlay", home: "/run/home", tmp: "/run/tmp" });
  assert.match(text, /^\(version 1\)$/mu);
  assert.match(text, /^\(deny file-write\*\)$/mu, "every write is denied by default");
  assert.match(text, /\(allow file-write\* \(subpath "\/run\/home"\) \(subpath "\/run\/overlay"\) \(subpath "\/run\/tmp"\)/u);
  assert.match(text, /^\(deny network\*\)$/mu, "the network is closed with no rule after it");
  assert.doesNotMatch(text, /\(allow network/u);
});

test("#0210-sandbox-enforcement-2 the Linux command line binds the run folders writable, the root read-only, and no network", () => {
  const workspace = { root: "/run", overlay: "/run/overlay", home: "/run/home", tmp: "/run/tmp" };
  const args = sandboxBwrapArgs(workspace, "/bin/sh", ["-c", "true"], true);
  // The arguments are pinned here so the Linux branch is checked on every host, not only on Linux.
  assert.deepEqual(args, [
    "--ro-bind", "/", "/",
    "--bind", "/run/overlay", "/run/overlay",
    "--bind", "/run/home", "/run/home",
    "--bind", "/run/tmp", "/run/tmp",
    "--dev", "/dev",
    "--proc", "/proc",
    "--chdir", "/run/overlay",
    "--unshare-net",
    "/bin/sh", "-c", "true",
  ]);
  assert.ok(args.includes("--unshare-net"), "the network namespace is unshared");
  assert.equal(args.includes("--new-session"), false, "the command stays in the process group the deadline kills");
  assert.equal(args.filter((arg) => arg === "--ro-bind").length, 1, "the root is read-only");
  // A host that forbids the namespace still confines writes; the command line then omits `--unshare-net`.
  const unconfinedNetwork = sandboxBwrapArgs(workspace, "/bin/sh", ["-c", "true"], false);
  assert.equal(unconfinedNetwork.includes("--unshare-net"), false);
  assert.deepEqual(unconfinedNetwork.filter((arg) => arg === "--bind"), ["--bind", "--bind", "--bind"], "the writable binds stay");
});

test("#0210-sandbox-enforcement-2 a host with no tool refuses the run instead of recording it unconfined", async () => {
  const root = mkdtempSync(join(tmpdir(), "mizzen-0210-plan-"));
  try {
    for (const name of ["overlay", "home", "tmp"]) mkdirSync(join(root, name));
    const workspace = { root, overlay: join(root, "overlay"), home: join(root, "home"), tmp: join(root, "tmp") };
    const plan = await planSandboxEnforcement({ profile: profileOf(), workspace }, "/bin/sh", ["-c", "true"]);
    if (sandboxEnforcementAvailable()) {
      assert.ok(plan.plan !== undefined, JSON.stringify(plan.problems));
      assert.deepEqual(plan.problems, []);
      assert.equal(plan.plan.enforcement.filesystem, "confined");
      assert.equal(plan.plan.enforcement.network, "closed");
    } else {
      assert.equal(plan.plan, undefined);
      assert.deepEqual(
        plan.problems.map((problem) => problem.code),
        ["sandbox.enforcement-unavailable"],
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("#0210-sandbox-enforcement-2 the strict reader refuses a receipt that names no boundary", async () => {
  const good = await runSandbox({ profile: profileOf(), command: "/bin/echo", args: ["hi"] });
  assert.ok(good.receipt !== undefined);
  const { enforcement: _omit, ...withoutEnforcement } = good.receipt;
  const missing = readSandboxReceipt(withoutEnforcement);
  assert.equal(missing.receipt, undefined);
  assert.ok(missing.problems.some((problem) => problem.code === "sandbox.receipt-missing"));

  const unknown = readSandboxReceipt({ ...good.receipt, surprise: true });
  assert.equal(unknown.receipt, undefined);
  assert.ok(unknown.problems.some((problem) => problem.code === "sandbox.receipt-unknown-key"));

  const tampered = readSandboxReceipt({ ...good.receipt, enforcement: { ...good.receipt.enforcement, network: "open" } });
  assert.equal(tampered.receipt, undefined);

  const read = readSandboxReceipt(good.receipt);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.receipt, good.receipt);
});

test("#0210-sandbox-enforcement-2 a receipt without a boundary proves no confinement", async () => {
  const receipt = await runSandbox({ profile: profileOf(), command: "/bin/echo", args: ["hi"] });
  assert.ok(receipt.receipt !== undefined);
  const forged = { ...receipt.receipt, enforcement: { ...receipt.receipt.enforcement, filesystem: "unconfined" as "confined" } };
  assert.deepEqual(
    verifySandboxReceipt(forged).problems.map((problem) => problem.code),
    ["sandbox.unconfined"],
  );
});
