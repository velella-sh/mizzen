/**
 * The runner behind `mizzen verify --validation`: it evaluates one recorded case — a pinned site built, verified,
 * rebuilt and diffed, or packed — and reduces the result to the facts the report records.
 *
 * Every workflow builds into a fresh temporary folder (removed afterwards) or reads only the site's source, so the
 * runner writes nothing a caller keeps and nothing the build identity sees. The build hash and the pack digest are
 * content-only, so a run at another absolute path records the same values.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Diagnostic, ProductionValidationCase } from "../contracts/index.ts";
import { fingerprint } from "../outputs/build-hash.ts";
import { build } from "../pipeline/build.ts";
import { diffBuilds } from "../diff/index.ts";
import { pack } from "./pack.ts";
import { verify, verifyMessage } from "./verify.ts";
import { findingsOf, type EvaluatedCase, type ProductionRunner } from "../verification/production-proof.ts";

/** How a case resolves its theme and which layout a page without one uses. */
export interface RunnerOptions {
  /** Resolves a site's theme root from its own config; `undefined` when the site names none. */
  readonly resolveTheme: (siteRoot: string) => Promise<string | undefined>;
  /** Layout for a page that names none; defaults to `doc`. */
  readonly defaultLayout?: string;
}

/** The entry a site folder the report names does not exist is reported with. */
const SITE_MISSING = "production-validation.site-missing";

/** One build's result, reduced to the facts the report records. */
interface Built {
  readonly hash: string;
  readonly files: number;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * Replaces an absolute folder in `text` with the report-relative name, so a case's reason never carries the machine's
 * path and two runs at different absolute paths record the same bytes.
 */
function scrub(text: string, absolute: string, relative: string): string {
  return text.split(absolute).join(relative);
}

/** Builds `site` into a fresh temporary folder with the theme its own config names. */
async function buildOnce(entry: ProductionValidationCase, site: string, options: RunnerOptions, parent: string, name: string): Promise<Built | { readonly error: string }> {
  const label = entry.site;
  const themeRoot = await options.resolveTheme(site).catch(() => undefined);
  if (themeRoot === undefined) return { error: `The site \`${label}\` names no theme it can resolve; set \`theme.name\` or ship one beside it.` };
  const out = join(parent, name);
  try {
    const result = await build({
      root: site,
      out,
      themeRoot,
      ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
    });
    const record = await fingerprint(out);
    return { hash: record.hash, files: Object.keys(record.files).length, diagnostics: result.diagnostics };
  } catch (error) {
    // A missing site, an unreadable config, or a build that threw is the case's reason, not the whole run's. The
    // absolute folder is scrubbed so the reason is stable across machines.
    const reason = scrub(error instanceof Error ? error.message : String(error), site, label);
    return { error: `The site \`${label}\` could not be built: ${reason}` };
  }
}

/** A finding for a workflow-level failure, positioned at the site folder's first line. */
function workflowDiagnostic(site: string, id: string, message: string): Diagnostic {
  return { id, severity: "error", message, pos: { file: site, line: 1, column: 1, endLine: 1, endColumn: 1 } };
}

/** The base case every workflow shares: its identity and the diagnostics it recorded. */
function caseBase(entry: ProductionValidationCase, diagnostics: readonly Diagnostic[]): ProductionValidationCase {
  return { id: entry.id, workflow: entry.workflow, site: entry.site, diagnostics: findingsOf(diagnostics) };
}

/**
 * Evaluates one case. A site folder that does not exist, a site whose theme cannot be resolved, a build that throws, or
 * a pack that reports an error is returned as the reason the case cannot run, so one broken site does not hide the rest.
 */
export async function evaluateCase(entry: ProductionValidationCase, site: string, options: RunnerOptions): Promise<EvaluatedCase> {
  const parent = await mkdtemp(join(tmpdir(), "mizzen-validation-"));
  try {
    const base = caseBase(entry, []);
    switch (entry.workflow) {
      case "build": {
        const built = await buildOnce(entry, site, options, parent, "out");
        if ("error" in built) return { path: "", code: SITE_MISSING, message: built.error };
        return { case: { ...base, build: built.hash, files: built.files, diagnostics: findingsOf(built.diagnostics) } };
      }
      case "verify": {
        const built = await buildOnce(entry, site, options, parent, "out");
        if ("error" in built) return { path: "", code: SITE_MISSING, message: built.error };
        const checked = await verify({ dir: join(parent, "out") });
        const diagnostics = checked.ok
          ? built.diagnostics
          : [...built.diagnostics, workflowDiagnostic(entry.site, "production-validation.build-mismatch", `The folder does not hash back to its manifest: ${verifyMessage(checked)}`)];
        return { case: { ...base, build: built.hash, files: built.files, diagnostics: findingsOf(diagnostics) } };
      }
      case "diff": {
        const first = await buildOnce(entry, site, options, parent, "first");
        if ("error" in first) return { path: "", code: SITE_MISSING, message: first.error };
        const second = await buildOnce(entry, site, options, parent, "second");
        if ("error" in second) return { path: "", code: SITE_MISSING, message: second.error };
        const difference = await diffBuilds(join(parent, "first"), join(parent, "second"));
        // The two builds report the same findings; record one set, and add a finding only when they differ.
        const diagnostics = difference.identical
          ? first.diagnostics
          : [...first.diagnostics, workflowDiagnostic(entry.site, "production-validation.nondeterministic", `Two builds of the same site differ: ${first.hash} and ${second.hash}.`)];
        return { case: { ...base, build: first.hash, files: first.files, diagnostics: findingsOf(diagnostics) } };
      }
      case "pack": {
        const errors: string[] = [];
        const chunks: string[] = [];
        const packOptions = entry.pack;
        try {
          await pack(
            {
              root: site,
              ...(packOptions === undefined ? {} : { topic: packOptions.topic, format: packOptions.format }),
            },
            { write: (text: string) => chunks.push(text), error: (message: string) => errors.push(message) },
          );
        } catch (error) {
          return { path: "", code: "production-validation.pack", message: `The site \`${entry.site}\` could not be packed: ${scrub(error instanceof Error ? error.message : String(error), site, entry.site)}` };
        }
        if (errors.length > 0) return { path: "", code: "production-validation.pack", message: errors.join(" ") };
        const digest = createHash("sha256").update(chunks.join("")).digest("hex");
        return { case: { ...base, ...(packOptions === undefined ? {} : { pack: { topic: packOptions.topic, format: packOptions.format, digest } }) } };
      }
    }
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/** The runner `mizzen verify --validation` uses over the engine's own build, verify, diff, and pack. */
export function productionRunner(options: RunnerOptions): ProductionRunner {
  return {
    evaluate: (entry, site) => evaluateCase(entry, site, options),
  };
}
