/**
 * The Cache Correctness public entry point (#2142, #2143, #2144): `mizzen reproduce --cache-proof` builds a site and
 * then runs the cache proof over the finished output, so the proof exercises the same `restoreCache` a later build
 * would. It writes the versioned `CacheProofReport` to `.mizzen/cache-proof.json` and exits `1` when any hazard
 * published bytes that differ from the build.
 *
 * The proof restores one finished output under every hazard a real cache meets. It never needs the build's own cache
 * entry: it writes the reference output through `writeCache` itself, so the proof is deterministic whether or not the
 * site's `.mizzen/cache` is warm and the site's bytes are the ones it actually built.
 */
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CacheProofReport } from "../contracts/index.ts";
import {
  CACHE_PROOF_PATH,
  cacheProofPasses,
  formatCacheProof,
  referenceFiles,
  runCacheProof,
  serializeCacheProofReport,
} from "../pipeline/cache-proof.ts";
import { BUILD_REPORT_PATH, readBuildReport } from "../reproduce/manifest.ts";
import { build } from "../pipeline/build.ts";

/** What `mizzen reproduce --cache-proof` takes: the resolved site, output, and theme, and how to print the report. */
export interface CacheProofCommandOptions {
  /** Site root, already resolved. */
  readonly root: string;
  /** Output folder, already resolved. */
  readonly out: string;
  /** Theme root, already resolved. */
  readonly themeRoot: string;
  readonly format: "text" | "json";
  readonly asOf?: string;
  readonly base?: string;
}

export interface CacheProofCommandResult {
  readonly code: number;
  readonly output: string;
  readonly problems: readonly string[];
}

/** Every file under `dir`, relative to it, `/`-separated, sorted. `prefix` is the path under `dir` being walked. */
async function filesUnder(dir: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await filesUnder(dir, path));
    else if (entry.isFile()) found.push(path.split("\\").join("/"));
  }
  return found;
}

/** Builds the site, proves the cache over its finished output, and writes the report. `--cache-proof`. */
export async function cacheProofCommand(options: CacheProofCommandOptions): Promise<CacheProofCommandResult> {
  // A recorded report names the theme and the reference date the build expects; the proof uses the same values so the
  // bytes it proves are the bytes `mizzen reproduce` would compare. A missing report is not a failure: the build still
  // runs and the proof still runs over its output.
  const read = await readBuildReport(join(options.root, BUILD_REPORT_PATH));
  const asOf = options.asOf ?? ("report" in read ? read.report.config.referenceDate : undefined);

  const result = await build({
    root: options.root,
    out: options.out,
    themeRoot: options.themeRoot,
    defaultLayout: "doc",
    cache: false,
    ...(asOf === undefined ? {} : { asOf }),
    ...(options.base === undefined ? {} : { base: options.base }),
  });
  const errors = result.diagnostics.filter((finding) => finding.severity === "error");
  if (errors.length > 0) {
    return { code: 1, output: "", problems: errors.map((finding) => `${finding.id}: ${finding.message}`) };
  }

  // The public files a build publishes, by the same rule `mizzen verify` reads: everything under the output folder a
  // reader can fetch. A proof over every published byte is the strongest it can be.
  const files = (await stat(options.out).then((info) => info.isDirectory(), () => false)) ? await filesUnder(options.out) : [];
  files.sort();
  if (files.length === 0) {
    return { code: 1, output: "", problems: ["the build wrote no output file to prove"] };
  }
  const reference = await referenceFiles(options.out, files);

  const report: CacheProofReport = await runCacheProof({ source: options.out, files: reference, diagnostics: [...result.diagnostics] });

  await mkdir(join(options.root, ".mizzen"), { recursive: true });
  await writeFile(join(options.root, CACHE_PROOF_PATH), serializeCacheProofReport(report));

  const pass = cacheProofPasses(report);
  const output = options.format === "json" ? serializeCacheProofReport(report) : formatCacheProof(report);
  return {
    code: pass ? 0 : 1,
    output,
    problems: pass ? [] : [`the cache proof published bytes that differ from the build; see ${CACHE_PROOF_PATH}`],
  };
}
