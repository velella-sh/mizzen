/**
 * The MCP and Session Efficiency benchmark (`0213-gateway-efficiency`, #2224–#2227): measure the four costs the epic is
 * about — startup, a snapshot rebuild, a long read-only session, and a batch of concurrent calls — and return the
 * versioned `SessionBenchmarkReport`.
 *
 * The benchmark runs against a scratch copy of the site, so the snapshot case may add a page and force a rebuild without
 * touching the user's files. Each case reports the work it did beside its time: `fingerprints` and `rebuilds` are the
 * deterministic half, so two runs over the same input agree even though their milliseconds differ.
 */
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { SESSION_BENCHMARK_VERSION } from "../contracts/version.ts";
import type { SessionBenchmarkCase, SessionBenchmarkMeasurement, SessionBenchmarkReport } from "../contracts/session-benchmark.ts";
import { outputDigest } from "../soak/run.ts";
import { loadTools, type Registry } from "./registry.ts";
import { createServer } from "./server.ts";
import { declaresCollections, SiteState } from "./site.ts";

/** Options of {@link runSessionBenchmark}. */
export interface SessionBenchmarkOptions {
  /** The site to measure. It is copied, so the benchmark never writes into it. */
  readonly root: string;
  /** The theme root the site builds with. */
  readonly themeRoot: string;
  /** The layout a page that names none uses; the CLI passes its default. */
  readonly defaultLayout?: string;
  /** The folder the MCP tool modules are loaded from. */
  readonly toolsDir: string;
  /** How many times the startup and snapshot cases run; default 3. */
  readonly runs?: number;
  /** Tool calls the session case makes; default 24. */
  readonly calls?: number;
  /** Tool calls the concurrent case starts at once; default 8. */
  readonly concurrency?: number;
}

/** Files and folders the scratch copy ignores: hidden ones (`.mizzen`, `.git`) and dependencies. */
const SKIPPED = (name: string): boolean => name.startsWith(".") || name === "node_modules";

/** True for a whole number of at least one. */
function positive(value: number): boolean {
  return Number.isInteger(value) && value >= 1;
}

/** One tool call's JSON-RPC request. */
function call(id: number): Record<string, unknown> {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name: "list_pages", arguments: { limit: 1 } } };
}

/** The client hello every measured server reads before its tools run. */
const HELLO = {
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mizzen-benchmark", version: String(SESSION_BENCHMARK_VERSION) },
  },
} as const;

/** Throws when a tool answered with `isError`, so a refused call cannot be counted as a measured call. */
function ok(response: unknown): void {
  const result = (response as { result?: { isError?: boolean; content?: { text?: string }[] } } | undefined)?.result;
  if (result?.isError === true) throw new Error(result.content?.[0]?.text ?? "a benchmark tool call failed");
}

/** Builds one measurement: total time over the operations, and the work counters the case moved. */
function measurement(
  name: SessionBenchmarkCase,
  ms: number,
  calls: number,
  before: { readonly fingerprints: number; readonly rebuilds: number },
  after: { readonly fingerprints: number; readonly rebuilds: number },
): SessionBenchmarkMeasurement {
  return {
    case: name,
    ms,
    calls,
    perCallMs: ms / calls,
    fingerprints: after.fingerprints - before.fingerprints,
    rebuilds: after.rebuilds - before.rebuilds,
  };
}

/** A bench page the snapshot case writes: deterministic content, so the same input builds the same bytes. */
function benchPage(index: number): string {
  return `---\ntitle: Benchmark ${index}\n---\n# Benchmark ${index}\n`;
}

/**
 * Runs the four cases and returns the report. The scratch copy lives under the system temp folder and is removed before
 * the function returns, whatever happened.
 */
export async function runSessionBenchmark(options: SessionBenchmarkOptions): Promise<SessionBenchmarkReport> {
  const runs = options.runs ?? 3;
  const calls = options.calls ?? 24;
  const concurrency = options.concurrency ?? 8;
  if (!positive(runs)) throw new RangeError(`runs must be a whole number of at least 1, not ${runs}.`);
  if (!positive(calls)) throw new RangeError(`calls must be a whole number of at least 1, not ${calls}.`);
  if (!positive(concurrency)) throw new RangeError(`concurrency must be a whole number of at least 1, not ${concurrency}.`);

  const workspace = await mkdtemp(join(tmpdir(), "mizzen-session-benchmark-"));
  const base = join(workspace, "site");
  await cp(options.root, base, { recursive: true, filter: (path) => !SKIPPED(basename(path)) });
  const site = {
    root: base,
    themeRoot: options.themeRoot,
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
  } as const;
  try {
    return await measure(site, options, runs, calls, concurrency);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

/** Measures every case over the scratch site. */
async function measure(
  site: { readonly root: string; readonly themeRoot: string; readonly defaultLayout?: string },
  options: SessionBenchmarkOptions,
  runs: number,
  calls: number,
  concurrency: number,
): Promise<SessionBenchmarkReport> {
  // Startup: open the site `runs` times. The first open's output is the digest the acceptance compares.
  let digest = "";
  let startupFingerprints = 0;
  let startupRebuilds = 0;
  const startupTimes: number[] = [];
  for (let index = 0; index < runs; index++) {
    const started = performance.now();
    const state = await SiteState.open(site);
    startupTimes.push(performance.now() - started);
    const stats = state.stats;
    startupFingerprints += stats.fingerprints;
    startupRebuilds += stats.rebuilds;
    if (index === 0) digest = (await outputDigest(state.out)).digest;
    await state.close();
  }
  const startup = measurement(
    "startup",
    startupTimes.reduce((sum, ms) => sum + ms, 0),
    runs,
    { fingerprints: 0, rebuilds: 0 },
    { fingerprints: startupFingerprints, rebuilds: startupRebuilds },
  );

  // Snapshot: add one page, force one rebuild, `runs` times. One walk and one build per cycle.
  const snap = await SiteState.open(site);
  try {
    const before = snap.stats;
    const times: number[] = [];
    for (let index = 0; index < runs; index++) {
      await writeFile(join(site.root, `bench-${index}.md`), benchPage(index));
      const started = performance.now();
      await snap.refresh(true);
      times.push(performance.now() - started);
    }
    const after = snap.stats;
    const snapshot = measurement("snapshot", times.reduce((sum, ms) => sum + ms, 0), runs, before, after);
    const session = await measureSession(site, options.toolsDir, calls, concurrency);
    const concurrent = await measureConcurrent(site, options.toolsDir, concurrency);
    return {
      version: SESSION_BENCHMARK_VERSION,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      runs,
      digest,
      measurements: [startup, snapshot, session, concurrent],
    };
  } finally {
    await snap.close();
  }
}

/** A server over the copied site with the in-flight limit the benchmark needs, after its client hello. */
async function readyServer(
  site: { readonly root: string; readonly themeRoot: string; readonly defaultLayout?: string },
  toolsDir: string,
  inFlight: number,
): Promise<{ state: SiteState; registry: Registry; server: ReturnType<typeof createServer> }> {
  const state = await SiteState.open(site);
  const registry = await loadTools(toolsDir, { allowEdits: false, collections: declaresCollections(site.root) });
  const server = createServer({
    site: state,
    registry,
    info: { name: "mizzen", version: String(SESSION_BENCHMARK_VERSION) },
    limits: { maxInFlight: inFlight, maxQueue: inFlight },
  });
  await server.handle(HELLO);
  return { state, registry, server };
}

/** A long read-only session: `calls` sequential calls, each one fingerprint and no build. */
async function measureSession(
  site: { readonly root: string; readonly themeRoot: string; readonly defaultLayout?: string },
  toolsDir: string,
  calls: number,
  concurrency: number,
): Promise<SessionBenchmarkMeasurement> {
  const { state, server } = await readyServer(site, toolsDir, concurrency);
  try {
    const before = state.stats;
    const started = performance.now();
    for (let index = 0; index < calls; index++) ok(await server.handle(call(index + 1)));
    const ms = performance.now() - started;
    return measurement("session", ms, calls, before, state.stats);
  } finally {
    await server.close();
    await state.close();
  }
}

/** A batch of concurrent calls: the calls share one refresh, so the batch walks the tree once. */
async function measureConcurrent(
  site: { readonly root: string; readonly themeRoot: string; readonly defaultLayout?: string },
  toolsDir: string,
  concurrency: number,
): Promise<SessionBenchmarkMeasurement> {
  const { state, server } = await readyServer(site, toolsDir, concurrency);
  try {
    const before = state.stats;
    const started = performance.now();
    const responses = await Promise.all(Array.from({ length: concurrency }, (_, index) => server.handle(call(index + 1))));
    const ms = performance.now() - started;
    for (const response of responses) ok(response);
    return measurement("concurrent", ms, concurrency, before, state.stats);
  } finally {
    await server.close();
    await state.close();
  }
}
