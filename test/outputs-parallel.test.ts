import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Site } from "../src/contracts/content.ts";
import { createDiagnostics } from "../src/pipeline/diagnostics.ts";
import { loadOutputEntries } from "../src/pipeline/outputs-load.ts";
import { MIN_OUTPUT_WORKER_SITE_BYTES, runOutputs } from "../src/pipeline/outputs-parallel.ts";

/** Writes a temporary outputs folder whose modules are the given sources. */
function outputsFolder(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), "outputs-parallel-"));
  for (const [path, source] of Object.entries({ "package.json": JSON.stringify({ type: "module", name: "temp-outputs" }), ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), source);
  }
  return dir;
}

/** A site whose serialized bytes are at least `blobBytes`, for the scheduler's size threshold. */
function siteOf(blobBytes: number): Site {
  return {
    config: { base: "" },
    pages: [
      {
        url: "/a/",
        source: { file: "a.md", line: 1, column: 1, endLine: 1, endColumn: 1 },
        frontMatter: {},
        title: "A",
        lang: "en",
        dir: "ltr",
        headings: [],
        html: "<p>a</p>",
        markdown: "a",
        kind: "doc",
      },
    ],
    nav: {},
    data: { blob: "x".repeat(blobBytes) },
    collections: {},
  } as unknown as Site;
}

async function entriesOf(dir: string) {
  const diagnostics = createDiagnostics();
  const entries = await loadOutputEntries(dir, diagnostics);
  assert.deepEqual(diagnostics.all, [], "the temporary outputs load cleanly");
  return entries;
}

function options(dir: string, entries: Awaited<ReturnType<typeof entriesOf>>, site: Site, workers: number) {
  return {
    entries,
    outputsDir: dir,
    site,
    build: { root: dir, workers },
    workers,
    renderPage: async () => "<!DOCTYPE html>",
    renderMs: () => 0,
  };
}

test("parallel outputs return the same files, diagnostics, and output order as one worker", async () => {
  const dir = outputsFolder({
    "a.ts": `export const a = {
  name: "a",
  async run(site, ctx) {
    ctx.report({ id: "order.a", severity: "info", message: "a" });
    return [
      { path: "shared.txt", contents: "from a" },
      { path: "a.txt", contents: "a:" + String(site.data.blob.length) },
    ];
  },
};
`,
    "b.ts": `export const b = {
  name: "b",
  parallel: true,
  async run(site, ctx) {
    ctx.report({ id: "order.b", severity: "info", message: "b" });
    return [
      { path: "b.txt", contents: "b:" + String(site.data.blob.length) },
      { path: "shared.txt", contents: "from b" },
    ];
  },
};
`,
    "c.ts": `export const c = {
  name: "c",
  parallel: true,
  async run(site, ctx) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    ctx.report({ id: "order.c", severity: "info", message: "c" });
    return [{ path: "c.txt", contents: "c" }];
  },
};
`,
  });
  try {
    const site = siteOf(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const entries = await entriesOf(dir);
    const serial = await runOutputs(options(dir, entries, site, 1));
    const parallel = await runOutputs(options(dir, entries, site, 4));
    const shape = (runs: Awaited<ReturnType<typeof runOutputs>>) =>
      runs.map(({ name, files, diagnostics }) => ({ name, files, diagnostics }));
    assert.deepEqual(shape(parallel), shape(serial), "bytes, files, diagnostics, and output order are the serial ones");
    assert.deepEqual(serial.map((run) => run.name), ["a", "b", "c"], "runs come back in file-name order");
    assert.deepEqual(
      serial.flatMap((run) => run.diagnostics.map((diagnostic) => diagnostic.id)),
      ["order.a", "order.b", "order.c"],
      "diagnostics stay in output order, not completion order",
    );
    assert.ok(parallel.every((run) => run.ms >= 0));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parallel outputs actually run in worker threads for a large site, and stay in this thread for a small one", async () => {
  const dir = outputsFolder({
    "main.ts": `export const main = {
  name: "main",
  async run(site, ctx) {
    return [{ path: "main-workers.txt", contents: String(ctx.build.workers) }];
  },
};
`,
    "where.ts": `import { threadId } from "node:worker_threads";

export const where = {
  name: "where",
  parallel: true,
  async run(site, ctx) {
    return [{ path: "where.txt", contents: [String(threadId), String(ctx.build.workers), String(site.data.blob.length)].join(":") }];
  },
};
`,
  });
  try {
    const entries = await entriesOf(dir);
    const large = siteOf(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const small = siteOf(16);
    const whereOf = (runs: Awaited<ReturnType<typeof runOutputs>>) =>
      String(runs.find((run) => run.name === "where")!.files[0]!.contents);
    const mainWorkers = (runs: Awaited<ReturnType<typeof runOutputs>>) =>
      String(runs.find((run) => run.name === "main")!.files[0]!.contents);
    const serial = await runOutputs(options(dir, entries, large, 1));
    assert.match(whereOf(serial), /^0:1:/, "one worker runs in the main thread and sees one worker");
    assert.equal(mainWorkers(serial), "1");
    const parallel = await runOutputs(options(dir, entries, large, 4));
    const parallelParts = whereOf(parallel).split(":");
    assert.notEqual(parallelParts[0], "0", "a large site runs the parallel output in a worker thread");
    assert.equal(parallelParts[1], "1", "an output worker sees a one-worker build budget, not the parent's full count");
    assert.equal(parallelParts[2], String((large.data.blob as string).length));
    assert.equal(mainWorkers(parallel), "3", "main outputs get the worker budget left after the output pool's share");
    const belowThreshold = await runOutputs(options(dir, entries, small, 4));
    assert.match(whereOf(belowThreshold), /^0:1:/, "a small site stays in the main thread and a parallel output still sees one worker");
    assert.equal(mainWorkers(belowThreshold), "4", "a serial main output keeps the full worker budget");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a parallel output's failure is reported with its own error, and renderPage is not allowed there", async () => {
  const dir = outputsFolder({
    "boom.ts": `export const boom = {
  name: "boom",
  parallel: true,
  async run() {
    throw new Error("parallel boom");
  },
};
`,
    "render.ts": `export const render = {
  name: "render",
  parallel: true,
  async run(site, ctx) {
    return [{ path: "x.html", contents: await ctx.renderPage(site.pages[0]) }];
  },
};
`,
    "die.ts": `export const die = {
  name: "die",
  parallel: true,
  async run() {
    process.exit(7);
  },
};
`,
  });
  try {
    const site = siteOf(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const entries = await entriesOf(dir);
    await assert.rejects(
      runOutputs(options(dir, entries, site, 4)),
      (error: unknown) => error instanceof Error && error.message === "parallel boom",
      "the worker's thrown error keeps its message and output order",
    );
    const boomOnly = entries.filter((entry) => entry.output.name === "boom");
    await assert.rejects(
      runOutputs(options(dir, boomOnly, site, 2)),
      (error: unknown) => error instanceof Error && error.message === "parallel boom",
    );
    const renderOnly = entries.filter((entry) => entry.output.name === "render");
    await assert.rejects(
      runOutputs(options(dir, renderOnly, site, 4)),
      /marked parallel and cannot call ctx\.renderPage/,
      "a parallel output cannot ask the main thread to render a page",
    );
    await assert.rejects(
      runOutputs(options(dir, renderOnly, site, 1)),
      /marked parallel and cannot call ctx\.renderPage/,
      "the serial fallback enforces the same parallel contract as a worker",
    );
    const dieOnly = entries.filter((entry) => entry.output.name === "die");
    await assert.rejects(
      runOutputs(options(dir, dieOnly, site, 2)),
      /output "die" failed in a worker thread: the worker thread exited with code 7/,
      "a worker that dies names the output it failed",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("when one output worker dies, the surviving worker finishes the remaining parallel outputs", async () => {
  const dir = outputsFolder({
    "a.ts": `export const a = {
  name: "a",
  parallel: true,
  async run() {
    await new Promise((resolve) => setTimeout(resolve, 120));
    return [{ path: "a.txt", contents: "a" }];
  },
};
`,
    "die.ts": `export const die = {
  name: "die",
  parallel: true,
  async run() {
    process.exit(7);
  },
};
`,
    "mark.ts": `import { writeFileSync } from "node:fs";

export const mark = {
  name: "mark",
  parallel: true,
  async run(site) {
    writeFileSync(site.data.marker, "mark ran");
    return [{ path: "mark.txt", contents: "mark" }];
  },
};
`,
  });
  try {
    const marker = join(dir, "marker.txt");
    const blob = "x".repeat(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const site = { ...siteOf(blob.length), data: { blob, marker } } as Site;
    const entries = await entriesOf(dir);
    await assert.rejects(
      runOutputs(options(dir, entries, site, 2)),
      /worker thread exited with code 7/,
      "the dead worker's output still fails the build with its own error",
    );
    assert.equal(readFileSync(marker, "utf8"), "mark ran", "the remaining parallel output ran on the surviving worker");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a site that cannot be serialized falls back to running parallel outputs in the main thread", async () => {
  const dir = outputsFolder({
    "where.ts": `import { threadId } from "node:worker_threads";

export const where = {
  name: "where",
  parallel: true,
  async run(site) {
    return [{ path: "where.txt", contents: String(threadId) + ":" + String(site.data.blob.length) }];
  },
};
`,
  });
  try {
    const blob = "x".repeat(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const site = { ...siteOf(blob.length), data: { blob, bad: () => 1 } } as unknown as Site;
    const entries = await entriesOf(dir);
    const runs = await runOutputs(options(dir, entries, site, 4));
    assert.equal(String(runs[0]!.files[0]!.contents), `0:${blob.length}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a worker creation failure rejects cleanly without an unhandled rejection while a main output runs", async () => {
  const dir = outputsFolder({
    "a.ts": `export const a = {
  name: "a",
  async run() {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return [{ path: "a.txt", contents: "a" }];
  },
};
`,
    "x.ts": `export const x = {
  name: "x",
  parallel: true,
  async run() {
    return [{ path: "x.txt", contents: "x" }];
  },
};
`,
  });
  try {
    const entries = await entriesOf(dir);
    const site = siteOf(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const opts = options(dir, entries, site, 2);
    const bad = {
      ...opts,
      build: {
        ...opts.build,
        themeSocial: { templates: "social", tokens: { bad: (() => 1) as unknown as string }, fonts: [] },
      },
    };
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      await assert.rejects(runOutputs(bad), /clone|DataClone|function/i);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.deepEqual(unhandled, [], "no unhandled rejection escaped while the main output was awaited");
    } finally {
      process.off("unhandledRejection", listener);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("when every output worker dies, queued work is failed instead of hanging the build", async () => {
  const dir = outputsFolder({
    "a.ts": `export const a = { name: "a", parallel: true, async run() { process.exit(7); } };
`,
    "b.ts": `export const b = { name: "b", parallel: true, async run() { process.exit(7); } };
`,
    "c.ts": `export const c = { name: "c", parallel: true, async run() { return [{ path: "c.txt", contents: "c" }]; } };
`,
  });
  try {
    const entries = await entriesOf(dir);
    const site = siteOf(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const outcome = await Promise.race([
      runOutputs(options(dir, entries, site, 2)).then(
        () => undefined,
        (error: unknown) => error,
      ),
      new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 5000)),
    ]);
    assert.ok(outcome instanceof Error, "the build rejected instead of resolving or hanging");
    assert.match(outcome.message, /exited with code 7/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("when a main output and an earlier parallel output both fail, the earlier output's error is thrown", async () => {
  const dir = outputsFolder({
    "a.ts": `export const a = {
  name: "a",
  parallel: true,
  async run() {
    throw new Error("early parallel failure");
  },
};
`,
    "b.ts": `export const b = {
  name: "b",
  async run() {
    throw new Error("later main failure");
  },
};
`,
  });
  try {
    const site = siteOf(MIN_OUTPUT_WORKER_SITE_BYTES + 1024);
    const entries = await entriesOf(dir);
    await assert.rejects(
      runOutputs(options(dir, entries, site, 2)),
      (error: unknown) => error instanceof Error && error.message === "early parallel failure",
      "output order decides which failure surfaces",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
