/**
 * The Long-Running Reliability runtime: it repeats a build, recovers from a crash, and orchestrates all four
 * scenarios against one reference output, then names what each left behind. It writes the versioned `SoakReport` that
 * `mizzen soak` records to `.mizzen/soak.json`.
 *
 * A docs engine is only dependable if it stays dependable while it keeps running. Each scenario takes the reference
 * output — the bytes of one cold build — repeats its operation against a private scratch area, and then checks that
 * the output is still exactly those bytes and that nothing was left behind. A scenario that leaves a build staging
 * folder, a cache temporary or backup folder, a cache lock, or an unreleased gateway slot names that leak, and a
 * report holding any leak fails the run.
 *
 * The watch session and the gateway are entry-layer surfaces, so this engine receives them as injected
 * {@link SoakRunners}: the `src/cli` layer supplies the watcher and the server, and this module names only the build
 * and the report it can reach itself. Nothing here reads a clock, a network, or an unordered map, so two runs over the
 * same site serialize byte-identical reports.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Diagnostic, SoakReport, SoakScenario } from "../contracts/index.ts";
import type { TraceDocument } from "../contracts/trace.ts";
import { build } from "../pipeline/build.ts";
import { cacheRootOf } from "../pipeline/cache.ts";
import { TraceRecorder } from "../trace/record.ts";
import { inputHashOf } from "../trace/safe.ts";
import { taskSnapshot } from "../tasks/snapshot.ts";
import { failed, leaksOf, SOAK_SCENARIO_ORDER, withLeaks, type OutputDigest } from "./report.ts";

/** Where `mizzen soak` writes the report, relative to the site root. */
export const SOAK_REPORT_PATH = ".mizzen/soak.json";

/** Where `mizzen soak` writes the replayable trace of the run, relative to the site root. */
export const SOAK_TRACE_PATH = ".mizzen/soak.trace.json";

/** The defaults a run uses when the CLI does not lower them. */
export const DEFAULT_CYCLES = 3;
export const DEFAULT_CONCURRENCY = 8;

/** What one site's build needs, and how hard the run works. */
export interface SoakOptions {
  /** Absolute site root. */
  readonly root: string;
  /** Absolute output folder the repeated builds write. */
  readonly out: string;
  /** Absolute theme root. */
  readonly themeRoot: string;
  /** Layout for a page that names none. */
  readonly defaultLayout?: string;
  /** The as-of date every build uses. */
  readonly asOf?: string;
  /** How many times each scenario repeats its operation. Default {@link DEFAULT_CYCLES}. */
  readonly cycles?: number;
  /** How many gateway calls run at once. Default {@link DEFAULT_CONCURRENCY}. */
  readonly concurrency?: number;
}

/**
 * The two scenarios that run an entry-layer surface. A caller in `src/cli` supplies them, so this module never imports
 * the `watch` command or the MCP server. Each gets a scratch output folder, the reference digest, and the cycle count.
 */
export interface SoakRunners {
  /** Drives one long-running watch session into `out` and reports what it left behind. */
  readonly watchSession: (out: string, reference: OutputDigest, cycles: number) => Promise<SoakScenario>;
  /** Runs concurrent gateway calls and reports what the run left behind. */
  readonly concurrentGateway: (reference: OutputDigest, cycles: number, concurrency: number) => Promise<SoakScenario>;
}

/** SHA-256 of a value's bytes. */
function hashOf(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Every file under `dir`, relative to it, `/`-separated, sorted. */
async function filesUnder(dir: string, prefix = ""): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(join(dir, prefix), { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await filesUnder(dir, path));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

/** The digest of a finished output: `path\0sha256` per file, sorted by path, hashed once more. */
export async function outputDigest(dir: string): Promise<OutputDigest> {
  const files = await filesUnder(dir);
  const lines: string[] = [];
  for (const path of files) lines.push(`${path}\0${hashOf(await readFile(join(dir, path)))}`);
  lines.sort();
  return { digest: hashOf(lines.join("\n")), files: files.length };
}

/** The direct child folders of `parent` whose name starts with `prefix`, sorted. */
async function childFolders(parent: string, prefix: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => entry.name)
    .sort();
}

/** A staging folder a build or restore left beside `out`. */
async function stagingLeaks(out: string): Promise<number> {
  return (await childFolders(dirname(out), `.${basename(out)}-build-`)).length;
}

/** A temporary or backup folder a cache operation left in its root, and any lock folder that outlived it. */
export async function cacheLeaks(root: string): Promise<{ temporary: number; lock: number }> {
  const cacheRoot = cacheRootOf(root);
  const temporary =
    (await childFolders(cacheRoot, ".tmp-")).length +
    (await childFolders(cacheRoot, ".old-")).length;
  const locked = await stat(join(cacheRoot, ".lock")).then(() => 1, () => 0);
  return { temporary, lock: locked };
}

/** The leaks of one build, as a scenario checks them. */
export async function buildLeaks(root: string, out: string): Promise<SoakScenario["leaks"]> {
  const { temporary, lock } = await cacheLeaks(root);
  const staging = await stagingLeaks(out);
  return leaksOf({ staging, temporary, lock });
}

/** The errors of a build, named for a message. */
function errorText(diagnostics: readonly Diagnostic[]): string | undefined {
  const errors = diagnostics.filter((finding) => finding.severity === "error");
  return errors.length === 0 ? undefined : errors.map((finding) => `${finding.id}: ${finding.message}`).join("; ");
}

/** One build into `dir`; `cache` decides whether it may restore an unchanged output. */
async function buildInto(options: SoakOptions, dir: string, cache: boolean): Promise<OutputDigest> {
  const result = await build({
    root: options.root,
    out: dir,
    themeRoot: options.themeRoot,
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
    cache,
    ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
  });
  const failure = errorText(result.diagnostics);
  if (failure !== undefined) throw new Error(failure);
  return outputDigest(dir);
}

/** A cold build into `dir`: the reference output every scenario must reproduce. */
export async function coldBuild(options: SoakOptions, dir: string): Promise<OutputDigest> {
  return buildInto(options, dir, false);
}

/** One checked build into `dir` with the cache on, as a repeated build and a crash recovery both run it. */
export async function warmBuild(options: SoakOptions, dir: string): Promise<OutputDigest> {
  return buildInto(options, dir, true);
}

/** `repeated-builds`: build the same site over and over, so a leaked staging folder or cache entry would show. */
async function repeatedBuilds(options: SoakOptions, reference: OutputDigest, cycles: number, out: string): Promise<SoakScenario> {
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    const built = await warmBuild(options, out);
    if (built.digest !== reference.digest || built.files !== reference.files) {
      return failed("repeated-builds", cycles, [], ".");
    }
  }
  return withLeaks("repeated-builds", cycles, reference, await buildLeaks(options.root, out));
}

/** A PID that has already exited, so a planted cache lock reads as abandoned. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""], { stdio: "ignore" });
  return child.pid ?? 0;
}

/**
 * `crash-recovery`: leave the state a killed build leaves — an abandoned cache lock, a staging folder, and a backup
 * folder — then build with the cache on. A recovery either reproduces the reference bytes and sweeps the abandoned
 * state, or leaves the stale state named. The leak is measured before anything is cleaned, so a recovery that failed
 * cannot hide behind the cleanup this scenario does for a later run.
 */
async function crashRecovery(options: SoakOptions, reference: OutputDigest, cycles: number, out: string): Promise<SoakScenario> {
  const cacheRoot = cacheRootOf(options.root);
  const planted = [join(cacheRoot, ".lock"), join(cacheRoot, ".tmp-crash"), join(cacheRoot, ".old-crash")];
  try {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      // An operation that died while holding the lock: its PID is gone, so a recovery may break it.
      await mkdir(join(cacheRoot, ".lock"), { recursive: true });
      await writeFile(join(cacheRoot, ".lock", "owner"), `${deadPid()}\nsoak-crash\n`, "utf8");
      // A staging folder and a backup folder a killed writer left beside the entries.
      await mkdir(join(cacheRoot, ".tmp-crash"), { recursive: true });
      await mkdir(join(cacheRoot, ".old-crash"), { recursive: true });
      const built = await warmBuild(options, out);
      if (built.digest !== reference.digest || built.files !== reference.files) {
        return failed("crash-recovery", cycles, [], ".");
      }
    }
    // The recovery must have swept the abandoned state; a lock or folder the build left is the failure this proves.
    return withLeaks("crash-recovery", cycles, reference, await buildLeaks(options.root, out));
  } finally {
    // Remove only what this scenario planted, and only when the recovery did not already: a real leak was measured
    // above, and leaving planted junk would fail every later run.
    for (const path of planted) await rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The trace of one soak run: the report and the trace `mizzen trace replay` reads back. */
export interface SoakRun {
  readonly report: SoakReport;
  /** One verify event per scenario, pinned to the reference digest; the recorder keeps no clock. */
  readonly trace: TraceDocument;
}

/**
 * The recorded run: a trace pinned to the site's content hash, with one verify event per scenario and a receipt for
 * the output digest. The recorder keeps no clock, so two runs over the same site record the same trace bytes, and
 * `mizzen trace replay` accepts it without running anything.
 */
function traceOf(report: SoakReport): TraceDocument {
  const recorder = new TraceRecorder({
    task: { id: inputHashOf({ soak: "reliability" }), goal: "Soak repeated builds, a watch session, concurrent gateway calls, and crash recovery" },
    snapshot: taskSnapshot({
      content: report.digest,
      data: inputHashOf({ soak: "data" }),
      config: inputHashOf({ soak: "config" }),
      tooling: inputHashOf({ soak: "tooling" }),
    }),
  });
  for (const scenario of report.scenarios) {
    recorder.append({
      stage: "verify",
      kind: "verify",
      capability: `soak.${scenario.id}`,
      status: scenario.status === "passed" ? "ok" : scenario.status === "skipped" ? "skipped" : "failed",
      input: { id: scenario.id, cycles: scenario.cycles },
      // A result is a reference; the reference output's digest names what a passed scenario reproduced, and a
      // failed or skipped one produced no reference, so it names none.
      result: scenario.status === "passed" ? report.digest : null,
    });
  }
  recorder.receipt("verification", report.digest);
  return recorder.document();
}

/**
 * The run for one site: the reference build first, then every scenario against its own scratch area, then the trace.
 * `runners` supplies the two scenarios that need an entry layer; the rest run here over the build and the filesystem.
 */
export async function runSoakRun(options: SoakOptions, runners: SoakRunners): Promise<SoakRun> {
  const report = await runSoak(options, runners);
  return { report, trace: traceOf(report) };
}

/**
 * The report for one site. Every scenario gets its own scratch area, so no scenario can mask another, and every one
 * compares its output with the single reference build taken first.
 */
export async function runSoak(options: SoakOptions, runners: SoakRunners): Promise<SoakReport> {
  const cycles = Math.max(1, options.cycles ?? DEFAULT_CYCLES);
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const parent = await mkdtemp(join(tmpdir(), "mizzen-soak-"));
  try {
    const reference = await coldBuild(options, join(parent, "reference"));
    // The reference build leaves the cache cold; every reported scenario runs against the site's own cache root.
    const repeated = await repeatedBuilds(options, reference, cycles, options.out);
    const watched = await runners.watchSession(join(parent, "watch-out"), reference, cycles);
    const gateway = await runners.concurrentGateway(reference, cycles, concurrency);
    const recovery = await crashRecovery(options, reference, cycles, join(parent, "recovery-out"));
    const byId = new Map([repeated, watched, gateway, recovery].map((scenario) => [scenario.id, scenario] as const));
    return {
      digest: reference.digest,
      scenarios: SOAK_SCENARIO_ORDER.map((id) => byId.get(id)!),
    };
  } finally {
    await rm(parent, { recursive: true, force: true }).catch(() => undefined);
  }
}

export type { OutputDigest } from "./report.ts";
export { formatSoak, leaksOf, parseSoakReport, serializeSoakReport, SOAK_LEAK_KINDS, SOAK_SCENARIO_ORDER, soakPasses } from "./report.ts";
