/**
 * The Explicit Build Stage Boundaries runtime: it turns the facts of one build into a versioned `BuildStageReport`,
 * names each stage's independent inputs and outputs, and reads a serialized report back.
 *
 * A stage declares its own ports instead of reaching into the stage before it: the report is derived from the values the
 * build already produced (the model's pages, the registry, the rendered counts, the written files), never from a second
 * read of the site. Codes are attributed to the stage that owns their namespace, so a finding whose prefix no stage owns
 * lands on `model`, the stage that assembles it. Two builds over the same input produce byte-identical reports.
 */
import { createHash } from "node:crypto";
import { CONFIG_FILE } from "../config/load.ts";
import { canonicalJson } from "../data/canonical.ts";
import type {
  BuildStage,
  BuildStageId,
  BuildStageParseResult,
  BuildStagePort,
  BuildStageProblem,
  BuildStageReport,
  BuildStageStatus,
  Diagnostic,
  NavTree,
  Page,
} from "../contracts/index.ts";
import { BUILD_STAGE_VERSION } from "../contracts/version.ts";

/** Where `mizzen build --diagnose` writes the report, relative to the site root. */
export const BUILD_STAGES_PATH = ".mizzen/build-stages.json";

/** The eight stages, in the order a build runs them; the report lists them in this order. */
export const BUILD_STAGE_ORDER: readonly BuildStageId[] = [
  "config",
  "discover",
  "front-matter",
  "markdown",
  "html",
  "model",
  "render",
  "outputs",
];

/**
 * The diagnostic-id prefixes each stage owns, most specific first. An id that matches none of these belongs to `model`,
 * which turns config, files, front matter, and Markdown into the site every later stage reads.
 */
const STAGE_PREFIXES: readonly (readonly [string, BuildStageId])[] = [
  ["config.", "config"],
  ["discover.", "discover"],
  ["frontmatter.", "front-matter"],
  ["front-matter.", "front-matter"],
  ["markdown.", "markdown"],
  ["md.", "markdown"],
  ["mdx.", "markdown"],
  ["blocks.", "markdown"],
  ["render.", "render"],
  ["registry.", "render"],
  ["theme.", "render"],
  ["output.", "outputs"],
];

/** The stage a finding belongs to: the first prefix it matches, else `model`. */
export function stageOfCode(id: string): BuildStageId {
  for (const [prefix, stage] of STAGE_PREFIXES) if (id.startsWith(prefix)) return stage;
  return "model";
}

/** A stable digest of a theme's surface: its name, the layouts, chrome, and components it ships, and its styles. */
export function themeDigest(theme: {
  readonly theme: { readonly name: string };
  readonly layouts: Readonly<Record<string, unknown>>;
  readonly chrome: Readonly<Record<string, unknown>>;
  readonly components: Readonly<Record<string, unknown>>;
  readonly styles: readonly string[];
}): string {
  return digestOf([
    theme.theme.name,
    Object.keys(theme.layouts).sort(),
    Object.keys(theme.chrome).sort(),
    Object.keys(theme.components).sort(),
    [...theme.styles].sort(),
  ]);
}

/** SHA-256 of a value's canonical JSON, so an equal value gives an equal digest on every build. */
function digestOf(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/** A path relative to the site root, `/`-separated, with `.` for the root itself. */
function relPath(path: string): string {
  return path === "" ? "." : path.split("\\").join("/");
}

/** A port with the fields it has, in id order; `undefined` fields are left out so the JSON is stable. */
function port(id: string, kind: BuildStagePort["kind"], path: string, extra: { readonly digest?: string; readonly count?: number } = {}): BuildStagePort {
  return {
    id,
    kind,
    path: relPath(path),
    ...(extra.digest === undefined ? {} : { digest: extra.digest }),
    ...(extra.count === undefined ? {} : { count: extra.count }),
  };
}

/** Sorts ports by id, so a stage's inputs and outputs are always in one order. */
function byId(a: BuildStagePort, b: BuildStagePort): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The facts one build hands to {@link buildStageReport}; every value is already computed by the build. */
export interface BuildStageFacts {
  /** The config file's path relative to the site root. */
  readonly configPath: string;
  /** The resolved config, which the config stage produced. */
  readonly config: unknown;
  /** The overrides the CLI applied on top of the file: `--as-of`, `--base`, the preview policy, and `--audience`. */
  readonly overrides: unknown;
  /** The source folder's path relative to the site root. */
  readonly sourcePath: string;
  /** The include and exclude patterns discovery read, so a changed filter is a different digest. */
  readonly filter: unknown;
  /** The files discovery found, as paths relative to the source folder. */
  readonly filePaths: readonly string[];
  /** The model's pages, with their front matter, Markdown, and HTML. */
  readonly pages: readonly Page[];
  /** The site's navigation tree. */
  readonly nav: NavTree;
  /** The site's collections, by name. */
  readonly collections: Readonly<Record<string, unknown>>;
  /** The theme the render stage read: its name and a digest of its layouts, chrome, components, and styles. */
  readonly theme: { readonly name: string; readonly digest: string };
  /** Doc pages rendered rather than restored from the render cache. */
  readonly renderedPages: number;
  /** Doc pages restored from the render cache. */
  readonly cachedPages: number;
  /** Every file the outputs stage wrote, relative to the output folder, sorted. */
  readonly outputFiles: readonly string[];
  /** Every finding of the build, sorted. */
  readonly diagnostics: readonly Diagnostic[];
  /** True on a whole-build cache hit, where no stage but `config` ran. */
  readonly cached: boolean;
}

/** The digest of the pages' one field, in URL order, so an unchanged field gives an unchanged digest. */
function pagesDigest(pages: readonly Page[], pick: (page: Page) => unknown): string {
  return digestOf([...pages].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)).map(pick));
}

/** The codes this stage's findings name, sorted and unique. */
function codesOf(diagnostics: readonly Diagnostic[], stage: BuildStageId): string[] {
  return [...new Set(diagnostics.filter((d) => stageOfCode(d.id) === stage).map((d) => d.id))].sort();
}

/** Where this stage's first error sits, when one has a source position. */
function posOf(diagnostics: readonly Diagnostic[], stage: BuildStageId): Diagnostic["pos"] {
  return diagnostics.find((d) => d.severity === "error" && stageOfCode(d.id) === stage && d.pos !== undefined)?.pos;
}

/** The status of a stage: `error` when it reported an error, else `ok`. */
function statusOf(diagnostics: readonly Diagnostic[], stage: BuildStageId): BuildStageStatus {
  return diagnostics.some((d) => d.severity === "error" && stageOfCode(d.id) === stage) ? "error" : "ok";
}

/** A skipped stage: on a cache hit it ran nothing, so it declares no ports and no codes. */
function skipped(id: BuildStageId): BuildStage {
  return { id, status: "skipped", inputs: [], outputs: [], codes: [] };
}

/**
 * The report for one build. Each stage names the ports it read and wrote; on a whole-build cache hit only `config` ran, so
 * every other stage is `skipped`. Stages are in canonical order, ports are sorted by id, and codes are sorted and unique,
 * so two equivalent builds serialize the same bytes.
 */
export function buildStageReport(facts: BuildStageFacts): BuildStageReport {
  const { diagnostics, pages } = facts;
  const configStage: BuildStage = {
    id: "config",
    status: facts.cached ? "ok" : statusOf(diagnostics, "config"),
    inputs: [
      port("config-file", "config", facts.configPath, { digest: digestOf(facts.config) }),
      port("overrides", "config", ".", { digest: digestOf(facts.overrides) }),
    ].sort(byId),
    outputs: [
      port("config", "config", ".", { digest: digestOf(facts.config) }),
      port("source", "directory", facts.sourcePath),
    ].sort(byId),
    codes: facts.cached ? [] : codesOf(diagnostics, "config"),
    ...(facts.cached || posOf(diagnostics, "config") === undefined ? {} : { pos: posOf(diagnostics, "config")! }),
  };
  if (facts.cached) {
    return { stages: BUILD_STAGE_ORDER.map((id) => (id === "config" ? configStage : skipped(id))) };
  }

  const filesPort = port("files", "file", ".", { count: facts.filePaths.length, digest: digestOf([...facts.filePaths].sort()) });
  const pagesPort = port("pages", "page", ".", { count: pages.length, digest: pagesDigest(pages, (page) => page.url) });
  const frontMatterPort = port("front-matter", "page", ".", { count: pages.length, digest: pagesDigest(pages, (page) => page.frontMatter) });
  const markdownPort = port("markdown", "page", ".", { count: pages.length, digest: pagesDigest(pages, (page) => page.markdown) });
  const htmlPort = port("html", "page", ".", { count: pages.length, digest: pagesDigest(pages, (page) => page.html) });
  const sitePort = port("site", "site", ".", { digest: digestOf([pages.map((page) => page.url), facts.nav, facts.collections]) });

  const stages: BuildStage[] = [
    configStage,
    {
      id: "discover",
      status: statusOf(diagnostics, "discover"),
      inputs: [port("source", "directory", facts.sourcePath), port("filter", "config", ".", { digest: digestOf(facts.filter) })].sort(byId),
      outputs: [filesPort],
      codes: codesOf(diagnostics, "discover"),
    },
    {
      id: "front-matter",
      status: statusOf(diagnostics, "front-matter"),
      inputs: [filesPort],
      outputs: [frontMatterPort, pagesPort],
      codes: codesOf(diagnostics, "front-matter"),
      ...(posOf(diagnostics, "front-matter") === undefined ? {} : { pos: posOf(diagnostics, "front-matter")! }),
    },
    {
      id: "markdown",
      status: statusOf(diagnostics, "markdown"),
      inputs: [frontMatterPort],
      outputs: [markdownPort],
      codes: codesOf(diagnostics, "markdown"),
      ...(posOf(diagnostics, "markdown") === undefined ? {} : { pos: posOf(diagnostics, "markdown")! }),
    },
    {
      id: "html",
      status: statusOf(diagnostics, "html"),
      inputs: [markdownPort],
      outputs: [htmlPort],
      codes: codesOf(diagnostics, "html"),
      ...(posOf(diagnostics, "html") === undefined ? {} : { pos: posOf(diagnostics, "html")! }),
    },
    {
      id: "model",
      status: statusOf(diagnostics, "model"),
      inputs: [pagesPort, port("navigation", "navigation", ".", { digest: digestOf(facts.nav) }), port("collections", "collection", ".", { digest: digestOf(facts.collections) })].sort(byId),
      outputs: [sitePort],
      codes: codesOf(diagnostics, "model"),
      ...(posOf(diagnostics, "model") === undefined ? {} : { pos: posOf(diagnostics, "model")! }),
    },
    {
      id: "render",
      status: statusOf(diagnostics, "render"),
      inputs: [
        sitePort,
        port("theme", "theme", ".", { digest: facts.theme.digest }),
      ].sort(byId),
      outputs: [port("rendered", "page", ".", { count: facts.renderedPages + facts.cachedPages, digest: digestOf([facts.renderedPages, facts.cachedPages]) })],
      codes: codesOf(diagnostics, "render"),
      ...(posOf(diagnostics, "render") === undefined ? {} : { pos: posOf(diagnostics, "render")! }),
    },
    {
      id: "outputs",
      status: statusOf(diagnostics, "outputs"),
      inputs: [sitePort],
      outputs: [port("files", "output", ".", { count: facts.outputFiles.length, digest: digestOf([...facts.outputFiles].sort()) })],
      codes: codesOf(diagnostics, "outputs"),
      ...(posOf(diagnostics, "outputs") === undefined ? {} : { pos: posOf(diagnostics, "outputs")! }),
    },
  ];
  return { stages };
}

/** One port as JSON, its optional fields left out when absent, so the serialized bytes are stable. */
function portJson(p: BuildStagePort): Record<string, unknown> {
  return {
    id: p.id,
    kind: p.kind,
    path: p.path,
    ...(p.digest === undefined ? {} : { digest: p.digest }),
    ...(p.count === undefined ? {} : { count: p.count }),
  };
}

/** One stage as JSON, its `pos` and codes as the report carries them. */
function stageJson(stage: BuildStage): Record<string, unknown> {
  return {
    id: stage.id,
    status: stage.status,
    inputs: [...stage.inputs].sort(byId).map(portJson),
    outputs: [...stage.outputs].sort(byId).map(portJson),
    codes: [...new Set(stage.codes)].sort(),
    ...(stage.pos === undefined
      ? {}
      : { pos: { file: stage.pos.file, line: stage.pos.line, column: stage.pos.column, endLine: stage.pos.endLine, endColumn: stage.pos.endColumn } }),
  };
}

/**
 * The report as JSON with a trailing newline. Stages are written in canonical order, every port list and code list is
 * sorted here as well, so two reports built from equivalent facts are byte-identical whatever order the caller used.
 */
export function serializeBuildStageReport(report: BuildStageReport): string {
  const byStage = new Map(report.stages.map((stage) => [stage.id, stage]));
  const stages = BUILD_STAGE_ORDER.map((id) => byStage.get(id)).filter((stage): stage is BuildStage => stage !== undefined);
  return `${JSON.stringify({ version: BUILD_STAGE_VERSION, stages: stages.map(stageJson) }, null, 2)}\n`;
}

/** The top-level fields version 1 names; anything else is refused instead of guessed or dropped. */
const REPORT_KEYS = ["version", "stages"] as const;
const STAGE_KEYS = ["id", "status", "inputs", "outputs", "codes", "pos"] as const;
const PORT_KEYS = ["id", "kind", "path", "digest", "count"] as const;

const STAGE_IDS: ReadonlySet<BuildStageId> = new Set(BUILD_STAGE_ORDER);
const STAGE_STATUSES: ReadonlySet<BuildStageStatus> = new Set(["ok", "skipped", "error"]);
const PORT_KINDS: ReadonlySet<BuildStagePort["kind"]> = new Set([
  "config",
  "file",
  "directory",
  "page",
  "site",
  "navigation",
  "collection",
  "theme",
  "output",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): BuildStageProblem {
  return { path, code, message };
}

/** True for a source position the report may carry: five fields, with the end not before the start. */
function isPos(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"] as const;
  if (Object.keys(value).some((key) => !(keys as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "") return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** Validates one port at `/stages/<i>/<side>/<j>`. */
function portProblems(value: unknown, path: string): BuildStageProblem[] {
  if (!isRecord(value)) return [problem(path, "build-stage.port", "Write every port as { id, kind, path }, plus digest and count when it has them.")];
  const problems: BuildStageProblem[] = [];
  if (Object.keys(value).some((key) => !(PORT_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "build-stage.port", "A port names only id, kind, path, digest, and count."));
  }
  if (typeof value["id"] !== "string" || value["id"] === "") problems.push(problem(`${path}/id`, "build-stage.port", "Give every port a non-empty id."));
  if (typeof value["kind"] !== "string" || !PORT_KINDS.has(value["kind"] as BuildStagePort["kind"])) {
    problems.push(problem(`${path}/kind`, "build-stage.port", `Write kind as one of ${[...PORT_KINDS].join(", ")}.`));
  }
  if (typeof value["path"] !== "string" || value["path"] === "") problems.push(problem(`${path}/path`, "build-stage.port", "Give every port a path or `.`."));
  if (value["digest"] !== undefined && (typeof value["digest"] !== "string" || !/^[0-9a-f]{64}$/.test(value["digest"]))) {
    problems.push(problem(`${path}/digest`, "build-stage.port", "Write digest as 64 lowercase hex characters, or leave it out."));
  }
  if (value["count"] !== undefined && (typeof value["count"] !== "number" || !Number.isInteger(value["count"]) || (value["count"] as number) < 0)) {
    problems.push(problem(`${path}/count`, "build-stage.port", "Write count as a whole number of at least 0, or leave it out."));
  }
  return problems;
}

/** Validates a list of ports at `/stages/<i>/<side>`. */
function portsProblems(value: unknown, path: string): BuildStageProblem[] {
  if (!Array.isArray(value)) return [problem(path, "build-stage.type", "Write this list of ports as an array.")];
  const problems: BuildStageProblem[] = [];
  value.forEach((p, index) => problems.push(...portProblems(p, `${path}/${index}`)));
  return problems;
}

/** Validates one stage at `/stages/<i>`. */
function stageProblems(value: unknown, path: string): BuildStageProblem[] {
  if (!isRecord(value)) return [problem(path, "build-stage.stage", "Write every stage as { id, status, inputs, outputs, codes }.")];
  const problems: BuildStageProblem[] = [];
  if (Object.keys(value).some((key) => !(STAGE_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "build-stage.stage", "A stage names only id, status, inputs, outputs, codes, and pos."));
  }
  if (typeof value["id"] !== "string" || !STAGE_IDS.has(value["id"] as BuildStageId)) {
    problems.push(problem(`${path}/id`, "build-stage.stage", `Write id as one of ${BUILD_STAGE_ORDER.join(", ")}.`));
  }
  if (typeof value["status"] !== "string" || !STAGE_STATUSES.has(value["status"] as BuildStageStatus)) {
    problems.push(problem(`${path}/status`, "build-stage.stage", "Write status as ok, skipped, or error."));
  }
  problems.push(...portsProblems(value["inputs"], `${path}/inputs`));
  problems.push(...portsProblems(value["outputs"], `${path}/outputs`));
  if (!Array.isArray(value["codes"]) || !value["codes"].every((code) => typeof code === "string" && code !== "")) {
    problems.push(problem(`${path}/codes`, "build-stage.stage", "Write codes as a list of non-empty strings; leave it empty when the stage reported none."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "build-stage.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly BuildStageProblem[]): BuildStageProblem[] {
  return [...problems].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0));
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level key, a wrong version,
 * an unknown stage id, status, port kind, or key, a malformed digest, count, code list, or position. Every problem is
 * reported before deciding, and a shape problem stops the report, because a report over a guessed shape is not the one
 * a consumer reads. A stage id that appears twice, or a stage this version names that the report omits, is refused too.
 */
export function parseBuildStageReport(value: unknown): BuildStageParseResult {
  if (!isRecord(value)) return { problems: [problem("", "build-stage.type", "Supply the report as a JSON object.")] };

  const problems: BuildStageProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "build-stage.unknown-key", `Remove /${key}; version 1 does not name that field.`));
    }
  }
  if (value["version"] !== BUILD_STAGE_VERSION) {
    problems.push(problem("/version", "build-stage.version", `Set version to ${BUILD_STAGE_VERSION}; this release reads no other version.`));
  }

  const stages = value["stages"];
  if (!Array.isArray(stages)) {
    problems.push(problem("/stages", "build-stage.type", "Write stages as a list."));
  } else {
    stages.forEach((stage, index) => problems.push(...stageProblems(stage, `/stages/${index}`)));
    if (problems.length === 0) {
      const seen = stages.map((stage) => (stage as { id: string }).id);
      const unique = new Set(seen);
      if (unique.size !== seen.length) problems.push(problem("/stages", "build-stage.duplicate-stage", "Name each stage once; an id appears twice."));
      for (const id of BUILD_STAGE_ORDER) {
        if (!unique.has(id)) problems.push(problem("/stages", "build-stage.missing-stage", `List the ${id} stage; the report names every stage.`));
      }
    }
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  return { report: value as unknown as BuildStageReport, problems: [] };
}

