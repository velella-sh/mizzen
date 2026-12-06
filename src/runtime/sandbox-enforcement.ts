/**
 * Confines one sandbox run with an operating-system control before its command starts (#0210-sandbox-enforcement).
 *
 * The workspace copy, the environment allowlist, and the post-run diff in `sandbox.ts` are policy: they decide what a
 * run may do and report it afterwards. They are not a boundary, because a command that ignores them still reaches the
 * host. This module adds the boundary: macOS runs the command through `sandbox-exec` with a profile that refuses every
 * write outside the run's folders and closes the network, and Linux runs it through `bwrap` with a read-only root and a
 * writable workspace. The result names what was applied, so a receipt proves the boundary instead of assuming it.
 *
 * The filesystem boundary fails closed: a host that cannot confine writes refuses the run, never downgrades it. The
 * network boundary is applied where the host can express it — macOS with `(deny network*)`, Linux with `--unshare-net` —
 * and a host that forbids the namespace records `network: "unavailable"` rather than a boundary it did not get. A profile
 * that names a network destination is refused either way, because this version never opens one.
 *
 * Version 1 confines writes to the run's overlay, home, and temp folders. Reads of the host stay allowed on both
 * platforms: refusing them is not expressible in a stable profile on macOS, so this version does not claim it.
 */
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { AccessPolicyProblem, SandboxEnforcement, SandboxProfile } from "../contracts/permissions.ts";

/** The folders one run owns; the operating-system boundary is built around them. */
export interface SandboxEnforcementWorkspace {
  /** The temporary run folder that holds the snapshot, overlay, home, and temp folders. */
  readonly root: string;
  /** The writable folder the command runs in. */
  readonly overlay: string;
  /** The private home folder the command's `HOME` points at. */
  readonly home: string;
  /** The private temp folder the command's `TMPDIR` points at. */
  readonly tmp: string;
}

/** How to start a command under the boundary, and what the boundary is. */
export interface SandboxEnforcementPlan {
  /** What the receipt records once the command has run. */
  readonly enforcement: SandboxEnforcement;
  /** The executable to spawn: the boundary tool, never the command itself. */
  readonly command: string;
  /** Its arguments, ending with the command and its own arguments. */
  readonly args: readonly string[];
  /** The canonical working folder, so the boundary and the spawn agree on one path. */
  readonly cwd: string;
  /** Removes the temporary profile a macOS plan writes. Total: it never throws. */
  readonly cleanup: () => Promise<void>;
}

/** What {@link planSandboxEnforcement} needs. */
export interface SandboxEnforcementRequest {
  /** The valid, parsed profile this run executes under. */
  readonly profile: SandboxProfile;
  readonly workspace: SandboxEnforcementWorkspace;
}

/** Plans the boundary, or names why it cannot be applied. */
export interface SandboxEnforcementResult {
  readonly plan?: SandboxEnforcementPlan;
  readonly problems: readonly AccessPolicyProblem[];
}

/** True when `command` starts and exits zero. Used only to probe an optional tool. */
function canRun(command: string, args: readonly string[]): boolean {
  const result = spawnSync(command, args, { stdio: "ignore", timeout: 5_000 });
  return !result.error && result.status === 0;
}

/** Compares by code point, never by locale, so a profile's rule order never depends on the host. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function problem(code: string, message: string): AccessPolicyProblem {
  return { path: "", code, message };
}

/**
 * True when this host has a tool that can apply the boundary, probed once so a host that has the binary but forbids the
 * sandbox reports false. A real launch, not `--version`: `bwrap` needs user namespaces, and `sandbox-exec` needs its
 * profile validation to accept a trivial profile.
 */
export function sandboxEnforcementAvailable(): boolean {
  if (process.platform === "darwin") {
    return existsSync("/usr/bin/sandbox-exec") &&
      canRun("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/bin/sh", "-c", "true"]);
  }
  if (process.platform === "linux") {
    // A real launch with the exact flags this module uses: a host may have bwrap but forbid the user namespaces or the
    // network namespace `--unshare-net` needs.
    return canRun("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-net", "--", "/bin/sh", "-c", "true"]);
  }
  return false;
}

/**
 * True when this host can create the network namespace `--unshare-net` needs. A hosted runner may allow the sandbox but
 * forbid the namespace (`RTM_NEWADDR: Operation not permitted`); the boundary is then filesystem-only and the receipt
 * says so. Probed with a real launch so a host that has `bwrap` but forbids the namespace reports false.
 */
export function bwrapNetworkAvailable(): boolean {
  return canRun("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-net", "--", "/bin/sh", "-c", "true"]);
}

/** Quotes one path for an SBPL string. The paths here come from `mkdtemp` and `realpath`, never from user input. */function sbplPath(path: string): string {
  return path.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

/**
 * The macOS profile: allow what the host offers, then deny every write and the whole network, and allow writes back only
 * inside the run's folders. The writable device nodes a normal process writes to are allowed; the network stays denied
 * with no `allow` rule after it, so a closed profile is enforced rather than merely unpassed.
 */
export function sandboxProfileText(workspace: SandboxEnforcementWorkspace): string {
  const lines = ["(version 1)", "(allow default)", "(deny file-write*)"];
  const dirs = [workspace.overlay, workspace.home, workspace.tmp].map(sbplPath).sort(byCodePoint);
  const allows = dirs.map((dir) => `(subpath "${dir}")`).join(" ");
  lines.push(
    `(allow file-write* ${allows} (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/dtracehelper"))`,
  );
  lines.push("(deny network*)");
  return `${lines.join("\n")}\n`;
}

/**
 * The Linux command line: a read-only root, a writable workspace, its own devices, and a network namespace when one.
 *
 * Deliberately no `--new-session`: it calls `setsid`, which moves the command into its own session and out of the process
 * group the runner kills on a deadline or a cancellation, so a timed-out run would leak its child. Without it the
 * command stays in the group and the existing kill reaches it on every platform.
 */
export function sandboxBwrapArgs(
  workspace: SandboxEnforcementWorkspace,
  command: string,
  args: readonly string[],
  closeNetwork: boolean,
): readonly string[] {
  return [
    "--ro-bind",
    "/",
    "/",
    "--bind",
    workspace.overlay,
    workspace.overlay,
    "--bind",
    workspace.home,
    workspace.home,
    "--bind",
    workspace.tmp,
    workspace.tmp,
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--chdir",
    workspace.overlay,
    ...(closeNetwork ? ["--unshare-net"] : []),
    command,
    ...args,
  ];
}

/**
 * Builds the boundary for one run, or names why it cannot be applied. Writes are confined and the network is closed; a
 * profile that names a destination cannot be enforced by this version and is refused rather than silently narrowed.
 */
export async function planSandboxEnforcement(
  request: SandboxEnforcementRequest,
  command: string,
  args: readonly string[],
): Promise<SandboxEnforcementResult> {
  const { profile, workspace } = request;
  if (profile.network.allow.length > 0) {
    return {
      problems: [
        problem(
          "sandbox.enforcement-unsupported",
          "This host enforces a closed network only; a profile that names a network destination is refused instead of run with it closed.",
        ),
      ],
    };
  }
  if (process.platform === "darwin") {
    if (!sandboxEnforcementAvailable()) {
      return { problems: [problem("sandbox.enforcement-unavailable", "This host has no `sandbox-exec` that accepts a profile.")] };
    }
    const profileDir = await mkdtemp(join(tmpdir(), "mizzen-enforcement-"));
    const cleanup = async (): Promise<void> => {
      await rm(profileDir, { recursive: true, force: true }).catch(() => {});
    };
    try {
      const [root, overlay, home, tmp] = await Promise.all([
        realpath(workspace.root),
        realpath(workspace.overlay),
        realpath(workspace.home),
        realpath(workspace.tmp),
      ]);
      const file = join(profileDir, "profile.sb");
      await writeFile(file, sandboxProfileText({ root, overlay, home, tmp }));
      return {
        plan: {
          enforcement: { version: 1, method: "sandbox-exec", filesystem: "confined", network: "closed" },
          command: "/usr/bin/sandbox-exec",
          args: ["-f", file, command, ...args],
          cwd: overlay,
          cleanup,
        },
        problems: [],
      };
    } catch {
      await cleanup();
      return { problems: [problem("sandbox.enforcement-unavailable", "The macOS sandbox profile could not be written.")] };
    }
  }
  if (process.platform === "linux") {
    // The filesystem boundary is required: without it the run is refused. The network boundary needs a network
    // namespace, which some hosted runners forbid, so it is applied and recorded where the host allows it.
    if (!sandboxEnforcementAvailable()) {
      return { problems: [problem("sandbox.enforcement-unavailable", "`bwrap` cannot start an unprivileged sandbox on this host.")] };
    }
    const cwd = await realpath(workspace.overlay);
    const network = bwrapNetworkAvailable() ? "closed" : "unavailable";
    return {
      plan: {
        enforcement: { version: 1, method: "bwrap", filesystem: "confined", network },
        command: "bwrap",
        args: sandboxBwrapArgs({ ...workspace, overlay: cwd }, command, args, network === "closed"),
        cwd,
        cleanup: async () => {},
      },
      problems: [],
    };
  }
  return {
    problems: [
      problem(
        "sandbox.enforcement-unavailable",
        `This host (${process.platform}) has no operating-system sandbox; the run is refused rather than unconfined.`,
      ),
    ],
  };
}
