/**
 * The bounded output scheduler: outputs marked `parallel` run in a few worker threads beside the outputs that stay in
 * the main process, so independent CPU work overlaps the render and social-image workers instead of waiting for the
 * main thread to finish each output in turn.
 *
 * Every worker gets the same serialized site snapshot once and its own copy of the build facts. Results come back per
 * output; the caller merges them in output order, so duplicate-path ownership, diagnostics order, and output bytes are
 * the ones a single-process build writes. An output that throws keeps its own error; a worker that dies names the
 * output it failed and the error surfaces at that output's place in order.
 *
 * The file is both the pool and the worker entry: Node starts it in a thread, and the bottom guard turns it into a
 * worker.
 */
import { serialize, deserialize } from "node:v8";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Page, Site } from "../contracts/content.ts";
import type { Diagnostic } from "../contracts/diagnostic.ts";
import type { Output, OutputBuild, OutputContext, OutputFile } from "../contracts/output.ts";
import { OWN_EXTENSION } from "../runtime/modules.ts";
import { pagefindFactsOf, recordPagefindFacts, type PagefindFacts } from "../outputs/search-index.ts";
import type { LoadedOutput } from "./outputs-load.ts";
import type { CacheKind } from "./cache-controls.ts";
import { outputCacheKindsOf, outputViewOf } from "./output-cache.ts";

/** Below this serialized site size the output work is too small to pay for cloning and starting output workers. */
export const MIN_OUTPUT_WORKER_SITE_BYTES = 64 * 1024;

/** One output's files and findings, in the order the caller merges them. */
export interface ScheduledOutputRun {
  readonly name: string;
  readonly files: readonly OutputFile[];
  readonly diagnostics: readonly Diagnostic[];
  /** The output's own wall time, without the page renders it asked for, in milliseconds. */
  readonly ms: number;
}

/** Options of {@link runOutputs}. */
export interface OutputScheduleOptions {
  /** Every enabled output, in file-name order, with the module file a worker imports. */
  readonly entries: readonly LoadedOutput[];
  /** Folder the output modules live in. */
  readonly outputsDir: string;
  readonly site: Site;
  readonly build: OutputBuild;
  /** Worker threads the build may use; `1` keeps every output in this process. */
  readonly workers: number;
  readonly renderPage: (page: Page) => Promise<string>;
  /** The build's current render wall time, so output times exclude page renders. */
  readonly renderMs: () => number;
}

interface WorkerInit {
  readonly site: SharedArrayBuffer;
  readonly build: OutputBuild;
  readonly cacheKinds: readonly CacheKind[] | undefined;
}

interface TaskMessage {
  readonly id: number;
  readonly name: string;
  readonly moduleUrl: string;
}

interface SerializedError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}

type ResultMessage =
  | {
      readonly type: "result";
      readonly id: number;
      readonly files: readonly OutputFile[];
      readonly diagnostics: readonly Diagnostic[];
      readonly ms: number;
      /** Pagefind's facts, when the output recorded them in the worker that ran it. */
      readonly pagefind?: PagefindFacts;
    }
  | { readonly type: "error"; readonly id: number; readonly error: SerializedError };

interface PoolSlot {
  readonly worker: Worker;
  current: { readonly taskIndex: number; readonly entry: LoadedOutput; readonly id: number } | undefined;
  dead: boolean;
  termination: Promise<number> | undefined;
}

interface ScheduledTask {
  readonly index: number;
  readonly entry: LoadedOutput;
}

function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack === undefined ? {} : { stack: error.stack }),
    };
  }
  return { name: "Error", message: String(error) };
}

function errorOf(data: SerializedError): Error {
  const error = new Error(data.message);
  error.name = data.name === "" ? "Error" : data.name;
  if (data.stack !== undefined) error.stack = data.stack;
  return error;
}

function blockedRenderPage(name: string): (page: Page) => Promise<string> {
  return () => Promise.reject(new Error(`output "${name}" is marked parallel and cannot call ctx.renderPage.`));
}

function ctxFor(renderPage: (page: Page) => Promise<string>, build: OutputBuild, diagnostics: Diagnostic[]): OutputContext {
  return {
    renderPage,
    build,
    report: (diagnostic) => {
      diagnostics.push(diagnostic);
    },
  };
}

async function runSerial(options: OutputScheduleOptions): Promise<ScheduledOutputRun[]> {
  const runs: ScheduledOutputRun[] = [];
  for (const entry of options.entries) {
    const startedAt = performance.now();
    const beforeRender = options.renderMs();
    const diagnostics: Diagnostic[] = [];
    const parallel = entry.output.parallel === true;
    const build = outputViewOf(options.build, entry.output.name, parallel ? 1 : options.build.workers);
    const renderPage = parallel ? blockedRenderPage(entry.output.name) : options.renderPage;
    const files = await entry.output.run(
      options.site,
      ctxFor(renderPage, build, diagnostics),
    );
    runs.push({
      name: entry.output.name,
      files,
      diagnostics,
      ms: performance.now() - startedAt - (options.renderMs() - beforeRender),
    });
  }
  return runs;
}

async function runWorkerPool(
  options: OutputScheduleOptions,
  shared: SharedArrayBuffer,
  tasks: readonly ScheduledTask[],
  results: (ScheduledOutputRun | undefined)[],
  errors: Map<number, unknown>,
): Promise<void> {
  const workerCount = Math.min(options.workers, tasks.length);
  const workerUrl = new URL(`./outputs-parallel${OWN_EXTENSION}`, import.meta.url);
  const slots: PoolSlot[] = [];
  let nextTask = 0;
  let nextId = 0;
  let active = 0;
  let live = workerCount;
  let finished = false;
  let resolvePool: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    resolvePool = resolve;
  });

  const retire = (slot: PoolSlot): Promise<number> => {
    if (slot.termination === undefined) {
      slot.dead = true;
      slot.termination = slot.worker.terminate().catch(() => 0);
    }
    return slot.termination;
  };

  const assign = (slot: PoolSlot): void => {
    if (finished || slot.dead || slot.current !== undefined) return;
    const task = tasks[nextTask];
    if (task === undefined) return;
    nextTask += 1;
    const id = ++nextId;
    slot.current = { taskIndex: task.index, entry: task.entry, id };
    active += 1;
    slot.worker.postMessage({
      id,
      name: task.entry.output.name,
      moduleUrl: pathToFileURL(join(options.outputsDir, task.entry.file)).href,
    } satisfies TaskMessage);
  };

  const fill = (): void => {
    if (finished) return;
    for (const slot of slots) assign(slot);
  };

  const markRemaining = (reason: string): void => {
    while (nextTask < tasks.length) {
      const task = tasks[nextTask];
      if (task === undefined) break;
      nextTask += 1;
      errors.set(task.index, new Error(`output "${task.entry.output.name}" failed in a worker thread: ${reason}`));
    }
  };

  const finishIfDone = (): void => {
    if (finished) return;
    fill();
    if (active > 0) return;
    if (nextTask < tasks.length) {
      if (live > 0) return;
      markRemaining("no output worker is left");
    }
    finished = true;
    resolvePool();
  };

  const failSlot = (slot: PoolSlot, reason: string): void => {
    if (finished || slot.dead) return;
    slot.dead = true;
    live -= 1;
    const current = slot.current;
    slot.current = undefined;
    if (current !== undefined) {
      active -= 1;
      errors.set(current.taskIndex, new Error(`output "${current.entry.output.name}" failed in a worker thread: ${reason}`));
    }
    void retire(slot);
    finishIfDone();
  };

  const onMessage = (slot: PoolSlot, message: ResultMessage): void => {
    if (finished || slot.dead) return;
    const current = slot.current;
    if (current === undefined || current.id !== message.id) return;
    slot.current = undefined;
    active -= 1;
    if (message.type === "result") {
      if (message.pagefind !== undefined) recordPagefindFacts(options.site, message.pagefind);
      results[current.taskIndex] = {
        name: current.entry.output.name,
        files: message.files,
        diagnostics: message.diagnostics,
        ms: message.ms,
      };
    } else {
      errors.set(current.taskIndex, errorOf(message.error));
    }
    finishIfDone();
  };

  try {
    for (let index = 0; index < workerCount; index++) {
      const worker = new Worker(workerUrl, {
        workerData: { site: shared, build: options.build, cacheKinds: outputCacheKindsOf(options.build) } satisfies WorkerInit,
        execArgv: [],
        name: "mizzen-output",
      });
      const slot: PoolSlot = { worker, current: undefined, dead: false, termination: undefined };
      worker.on("message", (message: ResultMessage) => onMessage(slot, message));
      worker.on("error", (error: unknown) => failSlot(slot, error instanceof Error ? error.message : String(error)));
      worker.on("exit", (code: number) => {
        if (!slot.dead && !finished) failSlot(slot, `the worker thread exited with code ${String(code)}`);
      });
      slots.push(slot);
    }
  } catch (error) {
    finished = true;
    await Promise.all(slots.map((slot) => retire(slot)));
    throw error;
  }
  fill();
  finishIfDone();
  await done;
  finished = true;
  await Promise.all(slots.map((slot) => retire(slot)));
}

/**
 * Runs every enabled output, using worker threads for those marked `parallel` when the build asks for more than one
 * worker and the site is large enough for the work to pay for its snapshot. Runs without parallel work stay in this
 * process, in output order, exactly as before.
 */
export async function runOutputs(options: OutputScheduleOptions): Promise<ScheduledOutputRun[]> {
  if (options.entries.length === 0) return [];
  const tasks: ScheduledTask[] = [];
  for (const [index, entry] of options.entries.entries()) {
    if (entry.output.parallel === true) tasks.push({ index, entry });
  }
  if (options.workers < 2 || tasks.length === 0) return runSerial(options);

  let payload: Buffer;
  try {
    payload = serialize(options.site);
  } catch {
    return runSerial(options);
  }
  if (payload.byteLength < MIN_OUTPUT_WORKER_SITE_BYTES) return runSerial(options);
  const shared = new SharedArrayBuffer(payload.byteLength);
  new Uint8Array(shared).set(payload);

  const results: (ScheduledOutputRun | undefined)[] = new Array(options.entries.length);
  const errors = new Map<number, unknown>();
  const poolWorkers = Math.min(options.workers, tasks.length);
  const mainWorkers = Math.max(1, options.workers - poolWorkers);
  const pool = runWorkerPool(options, shared, tasks, results, errors);
  // Attach a handler now: if worker creation fails while a main output is awaited, the pool promise must not become an
  // unhandled rejection before the `await pool` below rethrows it.
  void pool.catch(() => undefined);
  for (const [index, entry] of options.entries.entries()) {
    if (entry.output.parallel === true) continue;
    if ([...errors.keys()].some((failed) => failed < index)) break;
    const startedAt = performance.now();
    const beforeRender = options.renderMs();
    const diagnostics: Diagnostic[] = [];
    try {
      const files = await entry.output.run(
        options.site,
        ctxFor(options.renderPage, outputViewOf(options.build, entry.output.name, mainWorkers), diagnostics),
      );
      results[index] = {
        name: entry.output.name,
        files,
        diagnostics,
        ms: performance.now() - startedAt - (options.renderMs() - beforeRender),
      };
    } catch (error) {
      errors.set(index, error);
      break;
    }
  }
  await pool;

  const firstError = [...errors.entries()].sort((a, b) => a[0] - b[0])[0];
  if (firstError !== undefined) throw firstError[1];
  return options.entries.map((entry, index) => {
    const run = results[index];
    if (run === undefined) throw new Error(`output "${entry.output.name}" did not run.`);
    return run;
  });
}

/** Finds the output named `name` among a module's exports. */
function outputOf(module: Record<string, unknown>, name: string): Output | undefined {
  for (const value of Object.values(module)) {
    if (typeof value !== "object" || value === null) continue;
    const candidate = value as { readonly name?: unknown; readonly run?: unknown };
    if (candidate.name === name && typeof candidate.run === "function") return value as Output;
  }
  return undefined;
}

/** Runs in a worker thread: one site snapshot for the worker's lifetime, one task at a time from the main thread. */
async function startWorker(): Promise<void> {
  const port = parentPort;
  if (port === null || workerData === null || typeof workerData !== "object") return;
  const init = workerData as WorkerInit;
  const site = deserialize(new Uint8Array(init.site)) as Site;
  const modules = new Map<string, Promise<Record<string, unknown>>>();
  port.on("message", (message: TaskMessage) => {
    const id = message.id;
    void (async () => {
      const diagnostics: Diagnostic[] = [];
      try {
        let module = modules.get(message.moduleUrl);
        if (module === undefined) {
          module = import(message.moduleUrl) as Promise<Record<string, unknown>>;
          modules.set(message.moduleUrl, module);
        }
        const loaded = await module;
        const output = outputOf(loaded, message.name);
        if (output === undefined) throw new Error(`the output module exports no output named "${message.name}".`);
        const startedAt = performance.now();
        const files = await output.run(
          site,
          ctxFor(blockedRenderPage(message.name), outputViewOf(init.build, message.name, 1, init.cacheKinds), diagnostics),
        );
        const ms = performance.now() - startedAt;
        if (!Array.isArray(files)) throw new Error("it returned no list of files.");
        for (const file of files) {
          if (
            typeof file !== "object" ||
            file === null ||
            typeof file.path !== "string" ||
            !(typeof file.contents === "string" || file.contents instanceof Uint8Array)
          ) {
            throw new Error("it returned a file without a string path and string or byte contents.");
          }
        }
        const pagefind = pagefindFactsOf(site);
        port.postMessage({
          type: "result",
          id,
          files,
          diagnostics,
          ms,
          ...(pagefind === undefined ? {} : { pagefind }),
        } satisfies ResultMessage);
      } catch (error) {
        port.postMessage({ type: "error", id, error: serializeError(error) } satisfies ResultMessage);
      }
    })();
  });
}

// Node runs this file as the entry point of each output worker; the main thread only uses the exports above.
if (!isMainThread) void startWorker();
