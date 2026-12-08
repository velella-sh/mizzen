/**
 * The Long-Running Reliability public entry point (#2173, #2174, #2175): `mizzen soak [dir]` repeats a build, drives
 * a long-running watch session, runs concurrent gateway calls, and recovers from a crash, then writes the versioned
 * `SoakReport` to `.mizzen/soak.json` and a replayable trace to `.mizzen/soak.trace.json`, and exits `1` when any
 * scenario left state, a process, or a resource behind.
 *
 * The scenarios run against one reference output — the bytes of one cold build — so every one either reproduces those
 * bytes exactly and leaks nothing, or names the leak it found. The watch session and the gateway are entry-layer
 * surfaces, so they live here and are passed to the engine as {@link SoakRunners}. `mizzen trace replay
 * .mizzen/soak.trace.json` reads the trace back without running anything; `--format json` prints the report file.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SoakScenario } from "../contracts/index.ts";
import { DEFAULT_LIMITS } from "../mcp/limits.ts";
import { createServer } from "../mcp/server.ts";
import { loadTools } from "../mcp/registry.ts";
import { declaresCollections, SiteState } from "../mcp/site.ts";
import type { Diagnostic } from "../contracts/index.ts";
import {
  buildLeaks,
  cacheLeaks,
  coldBuild,
  formatSoak,
  leaksOf,
  outputDigest,
  runSoakRun,
  serializeSoakReport,
  SOAK_REPORT_PATH,
  SOAK_TRACE_PATH,
  soakPasses,
  warmBuild,
  type OutputDigest,
  type SoakOptions,
} from "../soak/run.ts";
import { failed, withLeaks } from "../soak/report.ts";
import { watch as watchSite } from "./watch.ts";

/** What `mizzen soak` takes: the resolved site, output, and theme, and how to print the report. */
export interface SoakCommandOptions {
  /** Site root, already resolved. */
  readonly root: string;
  /** Output folder, already resolved. */
  readonly out: string;
  /** Theme root, already resolved. */
  readonly themeRoot: string;
  /** Folder holding the MCP tool modules the gateway scenario serves; already resolved. */
  readonly gatewayTools: string;
  readonly format: "text" | "json";
  readonly asOf?: string;
  readonly cycles?: number;
  readonly concurrency?: number;
  readonly defaultLayout?: string;
}

export interface SoakCommandResult {
  readonly code: number;
  readonly output: string;
  readonly problems: readonly string[];
}

/** The errors of a build, named for a message. */
function errorText(diagnostics: readonly Diagnostic[]): string | undefined {
  const errors = diagnostics.filter((finding) => finding.severity === "error");
  return errors.length === 0 ? undefined : errors.map((finding) => `${finding.id}: ${finding.message}`).join("; ");
}

/** A count of the handles the process holds open, so a watcher or timer that outlived a scenario shows. */
function activeResources(): number {
  return process.getActiveResourcesInfo().filter((kind) => kind !== "Timeout" && kind !== "Immediate").length;
}

/** `watch-session`: build through one long-running watcher, so a watcher, timer, or staging folder left open shows. */
async function watchSession(options: SoakOptions, out: string, reference: OutputDigest, cycles: number): Promise<SoakScenario> {
  // A watcher holds an OS handle; the count before the session is the baseline a leak is measured against.
  const baseline = activeResources();
  const watcher = await watchSite({
    root: options.root,
    out,
    themeRoot: options.themeRoot,
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
    cache: true,
    ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
  });
  try {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      const rebuilt = await watcher.rebuild(`soak cycle ${cycle + 1}`);
      if (errorText(rebuilt.diagnostics) !== undefined) return failed("watch-session", cycles, [], ".");
    }
    const built = await outputDigest(out);
    if (built.digest !== reference.digest || built.files !== reference.files) return failed("watch-session", cycles, [], ".");
  } finally {
    await watcher.stop();
    await watcher.closed;
  }
  const leaks = [...(await buildLeaks(options.root, out)) ?? []];
  // A watcher that did not close leaves its handle behind; the delta names it as a leaked resource.
  const open = activeResources() - baseline;
  if (open > 0) leaks.push({ kind: "resource", count: open });
  return withLeaks("watch-session", cycles, reference, leaks);
}

/** `concurrent-gateway`: run many gateway calls at once, so a session, queue slot, or build folder left open shows. */
async function concurrentGateway(
  options: SoakOptions,
  gatewayTools: string,
  reference: OutputDigest,
  cycles: number,
  concurrency: number,
): Promise<SoakScenario> {
  const site = await SiteState.open({
    root: options.root,
    themeRoot: options.themeRoot,
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
    ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
  });
  const server = createServer({
    site,
    registry: await loadTools(gatewayTools, { allowEdits: false, collections: declaresCollections(options.root) }),
    info: { name: "mizzen", version: "soak" },
    // Two calls at a time and a queue for the rest: a burst wider than the in-flight limit proves the queue drains
    // instead of holding a slot, while staying within `maxInFlight + maxQueue` so no call is refused as overload.
    limits: { ...DEFAULT_LIMITS, maxInFlight: 2, maxQueue: Math.max(concurrency, 4) * 2 },
  });
  let calls = 0;
  try {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      const pending: Promise<string | undefined>[] = [];
      for (let call = 0; call < concurrency; call += 1) {
        calls += 1;
        const id = calls;
        pending.push(
          server.handle({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name: "list_pages", arguments: { limit: 5 } },
          }).then((response) => {
            const answer = response as { result?: { isError?: boolean }; error?: unknown } | undefined;
            if (answer === undefined || answer.error !== undefined || answer.result?.isError === true) return "a gateway call failed";
            return undefined;
          }),
        );
      }
      const failure = (await Promise.all(pending)).find((answer) => answer !== undefined);
      if (failure !== undefined) return failed("concurrent-gateway", calls, [], ".mizzen/mcp/runtime");
    }
    // Every call must have released its slot; a queued or running call now is a leaked resource.
    const health = server.health();
    if (health.queue.running !== 0 || health.queue.waiting !== 0) {
      return failed("concurrent-gateway", calls, leaksOf({ resource: health.queue.running + health.queue.waiting }), ".mizzen/mcp/runtime");
    }
  } finally {
    await server.close();
    await site.close();
  }
  // The gateway builds into its own scratch folder; only the site's shared cache and output can leak across calls.
  const { temporary, lock } = await cacheLeaks(options.root);
  return withLeaks("concurrent-gateway", calls, reference, leaksOf({ temporary, lock }));
}

/** Runs the scenarios, writes the report and the trace beside the site, and prints or reports the failure. */
export async function soakCommand(options: SoakCommandOptions): Promise<SoakCommandResult> {
  const soakOptions: SoakOptions = {
    root: options.root,
    out: options.out,
    themeRoot: options.themeRoot,
    ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
    ...(options.cycles === undefined ? {} : { cycles: options.cycles }),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
  };
  const { report, trace } = await runSoakRun(soakOptions, {
    watchSession: (out, reference, cycles) => watchSession(soakOptions, out, reference, cycles),
    concurrentGateway: (reference, cycles, concurrency) => concurrentGateway(soakOptions, options.gatewayTools, reference, cycles, concurrency),
  });

  const text = serializeSoakReport(report);
  const reportFile = join(options.root, SOAK_REPORT_PATH);
  await mkdir(dirname(reportFile), { recursive: true });
  await writeFile(reportFile, text, "utf8");
  // The trace `mizzen trace replay` reads back: same bytes for equivalent runs, so a release can replay the proof.
  const traceFile = join(options.root, SOAK_TRACE_PATH);
  await writeFile(traceFile, `${JSON.stringify(trace, null, 2)}\n`, "utf8");

  const pass = soakPasses(report);
  return {
    code: pass ? 0 : 1,
    output: options.format === "json" ? text : formatSoak(report),
    problems: pass ? [] : [`the soak left state or a resource behind; see ${SOAK_REPORT_PATH}`],
  };
}

/** What the parser reads, before the dispatcher resolves the output folder and the theme root. */
export interface SoakArgs {
  readonly root: string;
  readonly format: "text" | "json";
  readonly out?: string;
  readonly theme?: string;
  readonly asOf?: string;
  readonly cycles?: number;
  readonly concurrency?: number;
}

/** The result of parsing `mizzen soak`'s arguments: the options, or a usage error. */
export type SoakParse = { readonly values: SoakArgs } | { readonly error: string };

/**
 * Parses `soak [dir] [--out <dir>] [--theme <dir>] [--as-of <date>] [--cycles <n>] [--concurrency <n>] [--format json]`.
 * It lives beside the command so the dispatcher stays inside its line budget and the flags have one home. `resolveAsOf`
 * is the caller's `--as-of` reader, so `today` stays the dispatcher's one clock read. `""` is the help request.
 */
export function parseSoakArgs(args: readonly string[], resolveAsOf: (raw: string) => string | { readonly error: string }): SoakParse {
  let root: string | undefined;
  let out: string | undefined;
  let theme: string | undefined;
  let asOf: string | undefined;
  let format: "text" | "json" = "text";
  let cycles: number | undefined;
  let concurrency: number | undefined;

  /** A whole number of at least 1, or an error naming the flag. */
  const count = (raw: string, flag: string): number | string => {
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1) return `${flag} must be a whole number of at least 1, not ${raw}`;
    return value;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (): string | { readonly error: string } => {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: `${arg} needs a value` };
      return next;
    };
    if (arg === "-h" || arg === "--help") return { error: "" };
    if (arg.startsWith("-")) {
      // An unknown flag is named as unknown, not as a missing value it was never going to take.
      const known = ["--out", "--theme", "--as-of", "--format", "--cycles", "--concurrency"];
      if (!known.includes(arg)) return { error: `unknown option for soak: ${arg}` };
      const given = value();
      if (typeof given !== "string") return given;
      if (arg === "--out") out = given;
      else if (arg === "--theme") theme = given;
      else if (arg === "--as-of") {
        const read = resolveAsOf(given);
        if (typeof read !== "string") return read;
        asOf = read;
      } else if (arg === "--format") {
        if (given !== "text" && given !== "json") return { error: `--format for soak must be text or json, not ${given}` };
        format = given;
      } else if (arg === "--cycles") {
        const read = count(given, "--cycles");
        if (typeof read === "string") return { error: read };
        cycles = read;
      } else {
        const read = count(given, "--concurrency");
        if (typeof read === "string") return { error: read };
        concurrency = read;
      }
      continue;
    }
    if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }

  return {
    values: {
      root: root ?? ".",
      format,
      ...(out === undefined ? {} : { out }),
      ...(theme === undefined ? {} : { theme }),
      ...(asOf === undefined ? {} : { asOf }),
      ...(cycles === undefined ? {} : { cycles }),
      ...(concurrency === undefined ? {} : { concurrency }),
    },
  };
}

