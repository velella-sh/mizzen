/** `mizzen build`, `mizzen check`, `mizzen dev`, `mizzen doctor`, `mizzen edit apply`, `mizzen edit verify`, `mizzen export`, `mizzen pack`, `mizzen readiness`, `mizzen verify`, and `mizzen watch`: build a site, report diagnostics, serve it while developing, preflight a site, apply or verify an agent patch, write an offline export, print a context pack, score a build for agents, check a build, or rebuild on change. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config/load.ts";
import { readAsOfFlag, todayOf } from "../dates/as-of.ts";
import { version } from "../index.ts";
import { build } from "../pipeline/build.ts";
import { INVALIDATION_PLAN_PATH, serializeInvalidationPlan } from "../pipeline/invalidation.ts";
import { BUILD_STAGES_PATH, serializeBuildStageReport } from "../pipeline/stages.ts";
import { recordProfile } from "../pipeline/profile.ts";
import { CONTENT_MANIFEST_PATH, serializeContentManifest } from "../pipeline/contents.ts";
import type { Diagnostic } from "../contracts/index.ts";
import { diagnosticsReport, formatJson, formatSarif, formatText } from "../pipeline/diagnostics.ts";
import { SEARCH_EFFICIENCY_PATH, serializeSearchEfficiencyReport } from "../search-efficiency/report.ts";
import { DEFAULT_DEV_HOST, DEFAULT_DEV_OUT, DEFAULT_DEV_PORT, dev } from "./dev.ts";
import { doctorReport } from "./doctor.ts";
import { dataExplain, dataExtract, dataFetch, dataSnapshot, dataTransform } from "./data.ts";
import { diffRuleVersions } from "../data/rule-diff.ts";
import { dataRefresh } from "./refresh.ts";
import { dataSchema } from "../data/schema-evolution.ts";
import { dataMigrate } from "../data/schema-migrate.ts";
import { verifyData } from "../data/verify.ts";
import { checkQuality } from "../data/quality.ts";
import { dataChanges } from "../data/changes/write.ts";
import { conformanceCommand, type ChangeConformanceOptions } from "../verification/conformance.ts";
import { externalCompatibilityCommand, parseExternalCompatibilityArgs, type ExternalCompatibilityOptions } from "../compat/command.ts";
import { runEvidence } from "./evidence.ts";
import { runExamplesRecord } from "./examples.ts";
import { runNetwork } from "./network.ts";
import { runPublishedSite } from "./published-site.ts";
import { runSiteAttestation } from "./site-attestation.ts";
import { runStale } from "./stale.ts";
import { runGraph } from "./graph.ts";
import { runKnowledge } from "./knowledge.ts";
import { runDecisions } from "./decisions.ts";
import { referencesUsage, runReferences } from "./references.ts";
import { runTrace, traceUsage } from "./trace.ts";
import { runDocsVersion } from "./docs-version.ts";
import { runExport } from "./export.ts";
import { runSurface } from "./surface.ts";
import { runBehavior } from "./behavior.ts";
import { runFederation } from "./federation.ts";
import { runPropagation } from "./propagation.ts";
import { runAuthor } from "./author.ts";
import { importEfficiencyConflict, runImport } from "./import.ts";
import { runCorpusImport } from "./import-corpus.ts";
import { runHostingConfigImport } from "./import-hosting.ts";
import { runRedirectImport } from "./import-redirects.ts";
import { runVersionArchiveImport } from "./import-version-archive.ts";
import { runInputs } from "./inputs.ts";
import { runTool } from "./tool.ts";
import { runWorkflow } from "./workflow.ts";
import { staleDiagnostics } from "../stale/diagnostics.ts";
import { docsSiteDiagnostics } from "../docs-acceptance/site.ts";
import { buildModel } from "../model/build.ts";
import { urlsReport } from "./urls.ts";
import { apiCheck } from "./api.ts";
import { init } from "./init.ts";
import { diffCommand, parseChangeType, parseFailOn, type ChangeType, type FailKind } from "./diff.ts";
import { FORMATS as DIFF_FORMATS, type DiffFormat } from "../diff/format.ts";
import { editApply, EditApplyError, formatEditApplyJson } from "./edit-apply.ts";
import { readAccessPolicyFile } from "../permissions/file.ts";
import {
  conflictLines,
  editRollbackCommand,
  editTransactionCommand,
  formatEditRollbackJson,
  formatEditTransactionJson,
} from "./edit-transaction.ts";
import { EditTransactionError } from "../edits/edit-transaction.ts";
import { formatVerifyProofJson, verifyProof, verifyProofMessage } from "./edit-verify.ts";
import { clientConfig, isClient, serveMcp, CLIENTS } from "./mcp.ts";
import { readCredentialFile } from "../mcp/transport.ts";
import { pack } from "./pack.ts";
import { verifyCommand } from "./verify-command.ts";
import { compareReports, reproduce } from "./reproduce.ts";
import { BUILD_REPORT_PATH, buildReportOf, writeBuildReport } from "../reproduce/manifest.ts";
import { DEFAULT_WATCH_OUT, watch as watchSite } from "./watch.ts";
import { traceEditApply, traceVerification } from "../trace/instrument.ts";
import { runEval } from "./eval.ts";
import { runAgent } from "../agent-cli/index.ts";
import { readinessCommand, type ReadinessCommandOptions } from "./readiness.ts";
import { soakCommand, parseSoakArgs, type SoakArgs } from "./soak.ts";
import { formatReadiness, formatReadinessJson, readinessReport } from "../readiness/report.ts";
import { scanBuild } from "../readiness/scan.ts";
import { RUBRIC } from "../readiness/rubric.ts";
import type { ReadinessDimension } from "../contracts/readiness.ts";
import type { OfflineExportFormat } from "../contracts/output.ts";
import { CLI_NAME, cliCommandNames, renderUsage } from "./registry.ts";
import { resolveThemeRoot } from "./theme-root.ts";

/** The command name on the PATH. */
export const NAME = CLI_NAME;

/** Every command the parser registers, in the order the help lists them. */
export const COMMANDS = cliCommandNames();

const FORMATS = ["text", "json", "sarif"] as const;
type Format = (typeof FORMATS)[number];

/** What `edit apply` and `edit verify` print: the human default, or the machine report. */
const EDIT_FORMATS = ["text", "json"] as const;
type EditFormat = (typeof EDIT_FORMATS)[number];

/** What `pack` prints: the Markdown pack, or its structured evidence. */
const PACK_FORMATS = ["markdown", "json"] as const;
type PackFormat = (typeof PACK_FORMATS)[number];

/** Reads the `--format` value of an edit command, or `undefined` when it is not one it prints. */
function editFormat(raw: string): EditFormat | undefined {
  return (EDIT_FORMATS as readonly string[]).includes(raw) ? (raw as EditFormat) : undefined;
}

/** Layout used when a page names none and the site's defaults name none. */
const DEFAULT_LAYOUT = "doc";

export { resolveThemeRoot, siblingThemeRoot } from "./theme-root.ts";
/** Folder of the MCP tool modules the gateway soak scenario serves. */
const GATEWAY_TOOLS = fileURLToPath(new URL("../mcp/tools/", import.meta.url));


export const usage = renderUsage();
export type Io = {
  readonly log?: (message: string) => void;
  readonly error?: (message: string) => void;
  /** Writes a command's payload, such as a pack, to stdout; defaults to `process.stdout.write`. */
  readonly write?: (text: string) => void;
  /** Reads stdin for `pack --request -`; defaults to the process's stream, left open after the read. */
  readonly readStdin?: () => Promise<string>;
  /** The system clock for `--as-of today`; defaults to `new Date()`. The one place a build's date may come from a clock. */
  readonly now?: () => Date;
};

type ExportOpts = {
  readonly command: "export";
  readonly root: string;
  readonly out: string;
  readonly formats: readonly OfflineExportFormat[];
  readonly audience?: readonly string[];
  readonly locale?: string;
  readonly asOf?: string;
  readonly maxPages?: number;
  readonly maxAssetBytes?: number;
};

type BuildOpts = {
  readonly command: "build";
  readonly root: string;
  readonly out: string;
  readonly theme?: string;
  readonly workers?: number;
  readonly updateUrls?: boolean;
  readonly updateBlocks?: boolean;
  readonly asOf?: string;
  readonly report?: boolean;
  readonly basePath?: string;
  readonly previewCanonical?: string;
  readonly baseline?: string;
  readonly commit?: string;
  readonly diagnose?: boolean;
  readonly profileCorpus?: string;
  readonly audience?: readonly string[];
};

type CheckOpts = {
  readonly command: "check";
  readonly root: string;
  readonly format: Format;
  readonly theme?: string;
  readonly workers?: number;
  readonly asOf?: string;
  /** Also score the staging build against the public readiness rubric. */
  readonly agents?: boolean;
};

type ReadinessOpts = {
  readonly command: "readiness";
} & ReadinessCommandOptions;

type DoctorOpts = {
  readonly command: "doctor";
  readonly root: string;
  readonly format: Format;
  readonly theme?: string;
  readonly out?: string;
};

type DevOpts = {
  readonly command: "dev";
  readonly root: string;
  readonly out?: string;
  readonly port: number;
  readonly host: string;
  readonly theme?: string;
};

type PackOpts = {
  readonly command: "pack";
  readonly root: string;
  readonly topic?: string;
  readonly budget?: number;
  readonly request?: string;
  readonly task?: string;
  readonly format?: PackFormat;
  readonly out?: string;
};

type VerifyOpts = {
  readonly command: "verify";
  readonly root: string;
  readonly hash?: string;
  /** The matrix file to write, or a baseline matrix to compare against. */
  readonly runtime?: string;
  /** The production validation report to check against, or to record when `out` is set. */
  readonly validation?: string;
  /** Where a `--validation` recording run writes the observed report. */
  readonly out?: string;
};

type EditVerifyOpts = {
  readonly command: "edit-verify";
  readonly proof: string;
  readonly site: string;
  readonly doctor: boolean;
  readonly format: EditFormat;
  readonly input?: string;
};

type WatchOpts = {
  readonly command: "watch";
  readonly root: string;
  readonly out?: string;
  readonly theme?: string;
  readonly asOf?: string;
};

type DataFetchOpts = {
  readonly command: "data-fetch";
  readonly root: string;
  readonly check: boolean;
};

type DataExtractOpts = {
  readonly command: "data-extract";
  readonly root: string;
  readonly check: boolean;
};

type DataRefreshOpts = {
  readonly command: "data-refresh";
  readonly root: string;
  readonly collections?: readonly string[];
  readonly report: string;
  readonly json: boolean;
};

type DataSnapshotOpts = {
  readonly command: "data-snapshot";
  readonly root: string;
  readonly name: string;
  readonly allowDirty: boolean;
};

type DataChangesOpts = {
  readonly command: "data-changes";
  readonly root: string;
  readonly name?: string;
  readonly write: boolean;
  readonly check: boolean;
  readonly from?: string;
};

type DataVerifyOpts = {
  readonly command: "data-verify";
  readonly root: string;
};

type DataSchemaOpts = {
  readonly command: "data-schema";
  readonly root: string;
  readonly format: "text" | "json";
};

type DataMigrateOpts = {
  readonly command: "data-migrate";
  readonly root: string;
  readonly name?: string;
};

type DataExplainOpts = {
  readonly command: "data-explain";
  readonly root: string;
  readonly collection: string;
  readonly id: string;
  readonly field: string;
  readonly json: boolean;
  readonly public: boolean;
};

type DataTransformOpts = {
  readonly command: "data-transform";
  readonly root: string;
  readonly name?: string;
  readonly limit?: number;
  readonly json: boolean;
};

type DataTransformDiffOpts = {
  readonly command: "data-transform-diff";
  readonly root: string;
  readonly baseline: string;
  readonly proposed: string;
  readonly collection?: string;
  readonly format: "text" | "json";
  readonly check: boolean;
};

type DataQualityOpts = {
  readonly command: "data-quality";
  readonly root: string;
  readonly json: boolean;
  readonly write: boolean;
  readonly asOf?: string;
};

type InputsOpts = {
  readonly command: "inputs";
  readonly args: readonly string[];
};

type ToolOpts = {
  readonly command: "tool";
  readonly args: readonly string[];
};

type WorkflowOpts = {
  readonly command: "workflow";
  readonly args: readonly string[];
};

type InitOpts = {
  readonly command: "init";
  readonly root: string;
  readonly starter?: string;
  readonly list: boolean;
  readonly langs?: readonly string[];
  readonly theme?: string;
};

type UrlsCheckOpts = {
  readonly command: "urls";
  readonly root: string;
  readonly format: "text" | "json";
};

type EvidenceOpts = {
  readonly command: "evidence";
  readonly args: readonly string[];
};

type NetworkOpts = {
  readonly command: "network";
  readonly args: readonly string[];
};

type PublishedSiteOpts = {
  readonly command: "published-site";
  readonly args: readonly string[];
};

type StaleOpts = {
  readonly command: "stale";
  readonly args: readonly string[];
};

type SoakOpts = { readonly command: "soak" } & SoakArgs;

type ReferencesOpts = {
  readonly command: "references";
  readonly args: readonly string[];
};

type TraceOpts = {
  readonly command: "trace";
  readonly args: readonly string[];
};

type EvalOpts = {
  readonly command: "eval";
  readonly args: readonly string[];
};

type AgentOpts = {
  readonly command: "agent";
  readonly args: readonly string[];
};

type ExamplesOpts = {
  readonly command: "examples";
  readonly args: readonly string[];
};

type GraphOpts = {
  readonly command: "graph";
  readonly args: readonly string[];
};

type KnowledgeOpts = {
  readonly command: "knowledge";
  readonly args: readonly string[];
};

type VersionsOpts = {
  readonly command: "versions";
  readonly args: readonly string[];
};

type SurfaceOpts = {
  readonly command: "surface";
  readonly args: readonly string[];
};

type DecisionsOpts = {
  readonly command: "decisions";
  readonly args: readonly string[];
};

type BehaviorOpts = {
  readonly command: "behavior";
  readonly args: readonly string[];
};

type FederationOpts = {
  readonly command: "federation";
  readonly args: readonly string[];
};

type PropagationOpts = {
  readonly command: "propagate";
  readonly args: readonly string[];
};

type AuthorOpts = {
  readonly command: "author";
  readonly args: readonly string[];
};

type EditApplyOpts = {
  readonly command: "edit-apply";
  readonly root: string;
  readonly patch: string;
  readonly dryRun: boolean;
  readonly allowUnchecked?: boolean;
  readonly proof?: string;
  readonly policy?: string;
  readonly format: EditFormat;
};

type EditTransactionOpts = {
  readonly command: "edit-transaction";
  readonly root: string;
  readonly transaction: string;
  readonly dryRun: boolean;
  readonly rebase: boolean;
  readonly approve: boolean;
  readonly receipt?: string;
  readonly proof?: string;
  readonly audit?: string;
  readonly format: EditFormat;
  readonly policy?: string;
};

type EditRollbackOpts = {
  readonly command: "edit-rollback";
  readonly root: string;
  readonly receipt: string;
  readonly format: EditFormat;
};

type DiffOpts = {
  readonly command: "diff";
  readonly dirs: readonly string[];
  readonly base?: string;
  readonly format: DiffFormat;
  readonly failOn: readonly FailKind[];
  readonly changeTypes?: readonly ChangeType[];
  readonly maxEntries?: number;
  readonly linkBase?: string;
  readonly theme?: string;
  /** `--assurance <file>`: write the lossless-upgrade record for the two builds. */
  readonly assurance?: string;
};

type ReproduceOpts = {
  readonly command: "reproduce";
  readonly manifest: string;
  readonly root: string;
  readonly out: string;
  readonly theme?: string;
  readonly check: boolean;
  readonly cacheProof: boolean;
  /** `--recover`: run recovery only, with no report and no build. */
  readonly recover?: true;
  /** `--rollback <receipt>`: undo one recovery pass. */
  readonly rollback?: string;
  readonly format: "text" | "json";
};

type CompareOpts = {
  readonly command: "compare";
  readonly before: string;
  readonly after: string;
  readonly format: "text" | "json";
};

type ApiCheckOpts = {
  readonly command: "api-check";
  readonly root: string;
  readonly against: string;
  readonly theme?: string;
};

type McpOpts = {
  readonly command: "mcp";
  readonly root: string;
  readonly theme?: string;
  readonly allowEdits: boolean;
  readonly printConfig?: string;
  readonly policy?: string;
  readonly bind?: string;
  readonly port?: number;
  readonly credentials?: string;
};

type ImportOpts = {
  readonly command: "import";
  /** Absent only for `--corpus`, which names no importer and reads the manifest instead. */
  readonly name?: string;
  readonly root: string;
  readonly out?: string;
  readonly failOnManual?: boolean;
  readonly allow?: readonly string[];
  readonly previous?: string;
  /** `--corpus <manifest>`: evaluate the pinned public sites and compare with the recorded baseline. */
  readonly corpus?: string;
  /** `--proof-card <file>`: also write the public migration proof card for this import. */
  readonly proofCard?: string;
  /** `--assurance <file>`: also write the lossless-migration record for this import. */
  readonly assurance?: string;
  /** `--efficiency`: print the versioned import-efficiency report instead of the migration preview. */
  readonly efficiency?: boolean;
};

type ConformanceOpts = ChangeConformanceOptions & { readonly command: "conformance" };

type Parsed =
  | { readonly help: true }
  | { readonly error: string }
  | {
      readonly options:
        | BuildOpts
        | ExportOpts
        | CheckOpts
        | ReadinessOpts
        | DevOpts
        | DoctorOpts
        | EditApplyOpts
        | EditTransactionOpts
        | EditRollbackOpts
        | EditVerifyOpts
        | PackOpts
        | DiffOpts
        | ReproduceOpts
        | CompareOpts
        | ConformanceOpts
        | ExternalCompatibilityOptions & { readonly command: "compat" }
        | ApiCheckOpts
        | VerifyOpts
        | WatchOpts
        | DataFetchOpts
        | DataExtractOpts
        | DataRefreshOpts
        | DataSnapshotOpts
        | DataVerifyOpts
        | DataSchemaOpts
        | DataMigrateOpts
        | DataExplainOpts
        | DataTransformOpts
        | DataTransformDiffOpts
        | DataQualityOpts
        | DataChangesOpts
        | UrlsCheckOpts
        | InitOpts
        | ImportOpts
        | { readonly command: "import-redirects"; readonly args: readonly string[] }
        | { readonly command: "import-hosting"; readonly args: readonly string[] }
        | { readonly command: "import-version-archive"; readonly args: readonly string[] }
        | InputsOpts
        | ToolOpts
        | WorkflowOpts
        | McpOpts
        | EvidenceOpts
        | NetworkOpts
        | PublishedSiteOpts
        | ReferencesOpts
        | ExamplesOpts
        | GraphOpts
        | KnowledgeOpts
        | StaleOpts
        | SoakOpts
        | TraceOpts
        | EvalOpts
        | AgentOpts
        | VersionsOpts
        | SurfaceOpts
        | DecisionsOpts
        | BehaviorOpts
        | FederationOpts
        | PropagationOpts
        | AuthorOpts;
    };

/**
 * Parses `mizzen edit apply ...`. A two-word command keeps room for the other subcommands an
 * agent workflow needs without changing the shape of every option.
 */
function parseEditApply(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === undefined) return { error: "edit needs a subcommand: apply or verify" };
  if (subcommand === "-h" || subcommand === "--help") return { help: true };
  if (subcommand !== "apply") return { error: `unknown edit subcommand: ${subcommand}` };

  let patch: string | undefined;
  let root: string | undefined;
  let proof: string | undefined;
  let policy: string | undefined;
  let dryRun = false;
  let allowUnchecked = false;
  let format: EditFormat = "text";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = (): string => {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--dry-run") dryRun = true;
      else if (arg === "--allow-unchecked") allowUnchecked = true;
      else if (arg === "--proof") proof = value();
      else if (arg === "--policy") policy = value();
      else if (arg === "--format") {
        const raw = value();
        const parsed = editFormat(raw);
        if (parsed === undefined) return { error: `--format for edit apply must be text or json, not ${raw}` };
        format = parsed;
      } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (patch === undefined) patch = arg;
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (patch === undefined) return { error: "edit apply needs a patch file: edit apply <patch.json> [dir]" };
  return {
    options: {
      command: "edit-apply",
      root: root ?? ".",
      patch,
      dryRun,
      format,
      ...(allowUnchecked ? { allowUnchecked: true } : {}),
      ...(proof === undefined ? {} : { proof }),
      ...(policy === undefined ? {} : { policy }),
    },
  };
}

/** Parses `mizzen edit transaction <file> [dir] [--dry-run] [--rebase] [--approve] ...`. */
function parseEditTransaction(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === "-h" || subcommand === "--help" || subcommand === "help") return { help: true };
  if (subcommand !== "transaction") return { error: `unknown edit subcommand: ${subcommand}` };

  let transaction: string | undefined;
  let root: string | undefined;
  let receipt: string | undefined;
  let proof: string | undefined;
  let audit: string | undefined;
  let policy: string | undefined;
  let dryRun = false;
  let rebase = false;
  let approve = false;
  let format: EditFormat = "text";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = (): string => {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--dry-run") dryRun = true;
      else if (arg === "--rebase") rebase = true;
      else if (arg === "--approve") approve = true;
      else if (arg === "--receipt") receipt = value();
      else if (arg === "--proof") proof = value();
      else if (arg === "--audit") audit = value();
      else if (arg === "--policy") policy = value();
      else if (arg === "--format") {
        const parsed = editFormat(value());
        if (parsed === undefined) return { error: `--format for edit transaction must be text or json, not ${rest[i]}` };
        format = parsed;
      } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (transaction === undefined) transaction = arg;
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  if (transaction === undefined) {
    return { error: "edit transaction needs a file: edit transaction <transaction.json> [dir]" };
  }
  return {
    options: {
      command: "edit-transaction",
      root: root ?? ".",
      transaction,
      dryRun,
      rebase,
      approve,
      ...(receipt === undefined ? {} : { receipt }),
      ...(proof === undefined ? {} : { proof }),
      ...(audit === undefined ? {} : { audit }),
      ...(policy === undefined ? {} : { policy }),
      format,
    },
  };
}

/** Parses `mizzen edit rollback <receipt.json> [dir]`. */
function parseEditRollback(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === "-h" || subcommand === "--help" || subcommand === "help") return { help: true };
  if (subcommand !== "rollback") return { error: `unknown edit subcommand: ${subcommand}` };

  let receipt: string | undefined;
  let root: string | undefined;
  let format: EditFormat = "text";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = (): string => {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--format") {
        const parsed = editFormat(value());
        if (parsed === undefined) return { error: `--format for edit rollback must be text or json, not ${rest[i]}` };
        format = parsed;
      } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (receipt === undefined) receipt = arg;
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  if (receipt === undefined) {
    return { error: "edit rollback needs a receipt: edit rollback <receipt.json> [dir]" };
  }
  return { options: { command: "edit-rollback", root: root ?? ".", receipt, format } };
}

/** Parses `edit verify <proof.json> [--site <dir>] [--doctor]`. */
function parseEditVerify(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === "-h" || subcommand === "--help" || subcommand === "help") return { help: true };
  if (subcommand === undefined) return { error: "edit needs a subcommand: apply or verify" };
  if (subcommand !== "verify") return { error: `unknown command: edit ${subcommand}` };

  let proof: string | undefined;
  let site = ".";
  let doctor = false;
  let format: EditFormat = "text";
  let input: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = (): string => {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--site") site = value();
      else if (arg === "--doctor") doctor = true;
      else if (arg === "--input") input = value();
      else if (arg === "--format") {
        const raw = value();
        const parsed = editFormat(raw);
        if (parsed === undefined) return { error: `--format for edit verify must be text or json, not ${raw}` };
        format = parsed;
      } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (proof === undefined) proof = arg;
      else return { error: `unexpected argument: ${arg}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (proof === undefined) return { error: `edit verify needs a proof file: ${NAME} edit verify <proof.json>` };
  return { options: { command: "edit-verify", proof, site, doctor, format, ...(input === undefined ? {} : { input }) } };
}

/** Parses `data snapshot <name> [dir] [--allow-dirty]`. */
function parseDataSnapshot(rest: readonly string[]): Parsed {
  let name: string | undefined;
  let root: string | undefined;
  let allowDirty = false;
  for (const arg of rest) {
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--allow-dirty") allowDirty = true;
    else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (name === undefined) name = arg;
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  if (name === undefined) return { error: "data snapshot needs a collection name" };
  return { options: { command: "data-snapshot", root: root ?? ".", name, allowDirty } };
}

/** Parses `data changes [name] [dir] [--write] [--check] [--from <ref|folder>]`. */
function parseDataChanges(rest: readonly string[]): Parsed {
  const positional: string[] = [];
  let write = false;
  let check = false;
  let from: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--write") write = true;
    else if (arg === "--check") check = true;
    else if (arg === "--from") {
      from = rest[++i];
      if (from === undefined) return { error: "--from needs a git ref or a folder" };
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else positional.push(arg);
  }
  if (positional.length > 2) return { error: `unexpected argument: ${positional[2]}` };
  if (write && check) return { error: "--write and --check cannot be used together" };
  const [name, root] = positional;
  return { options: { command: "data-changes", root: root ?? ".", ...(name === undefined ? {} : { name }), write, check, ...(from === undefined ? {} : { from }) } };
}

/** Parses `data schema [dir] [--format text|json]`. */
function parseDataSchema(rest: readonly string[]): Parsed {
  let root: string | undefined;
  let format: "text" | "json" = "text";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--format") {
      const raw = rest[++i];
      if (raw !== "text" && raw !== "json") return { error: `--format for data schema must be text or json, not ${raw ?? ""}` };
      format = raw;
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  return { options: { command: "data-schema", root: root ?? ".", format } };
}

/** Parses `data migrate [collection] [dir]`. */
function parseDataMigrate(rest: readonly string[]): Parsed {
  const positional: string[] = [];
  for (const arg of rest) {
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    positional.push(arg);
  }
  if (positional.length > 2) return { error: `unexpected argument: ${positional[2]}` };
  const [name, root] = positional;
  return { options: { command: "data-migrate", root: root ?? ".", ...(name === undefined ? {} : { name }) } };
}

/** Parses `data explain <collection> <id> [dir] --field <path> [--json] [--public]`. */
function parseDataExplain(rest: readonly string[]): Parsed {
  const positional: string[] = [];
  let field: string | undefined;
  let json = false;
  let publicReport = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--json") json = true;
    else if (arg === "--public") publicReport = true;
    else if (arg === "--field") {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) return { error: "--field needs a field path" };
      field = next;
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else positional.push(arg);
  }
  if (positional.length < 2) return { error: "data explain needs a collection and a record id: data explain <collection> <id> [dir] --field <path>" };
  if (positional.length > 3) return { error: `unexpected argument: ${positional[3]}` };
  if (field === undefined) return { error: "data explain needs --field <path>" };
  const [collection, id, root] = positional;
  return {
    options: {
      command: "data-explain",
      root: root ?? ".",
      collection: collection!,
      id: id!,
      field,
      json,
      public: publicReport,
    },
  };
}

/** Parses `data transform [name] [dir] [--limit <n>] [--json]`. */
function parseDataTransform(rest: readonly string[]): Parsed {
  let name: string | undefined;
  let root: string | undefined;
  let limit: number | undefined;
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--json") json = true;
    else if (arg === "--limit") {
      const raw = rest[++i];
      const value = raw === undefined ? Number.NaN : Number(raw);
      if (!Number.isSafeInteger(value) || value < 1) return { error: "--limit needs a whole number of at least 1" };
      limit = value;
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (name === undefined) name = arg;
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  return {
    options: {
      command: "data-transform",
      root: root ?? ".",
      ...(name === undefined ? {} : { name }),
      ...(limit === undefined ? {} : { limit }),
      json,
    },
  };
}

/** Parses `data transform-diff <baseline> <proposed> [dir] [--collection <name>] [--format text|json] [--check]`. */
function parseDataTransformDiff(rest: readonly string[]): Parsed {
  const positional: string[] = [];
  let collection: string | undefined;
  let format: "text" | "json" = "text";
  let check = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--check") check = true;
    else if (arg === "--collection") {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) return { error: "--collection needs a name" };
      collection = next;
    } else if (arg === "--format") {
      const next = rest[++i];
      if (next !== "text" && next !== "json") return { error: `--format for data transform-diff must be text or json, not ${next ?? ""}` };
      format = next;
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else positional.push(arg);
  }
  if (positional.length < 2) return { error: "data transform-diff needs a baseline and a proposed config: data transform-diff <baseline> <proposed> [dir]" };
  if (positional.length > 3) return { error: `unexpected argument: ${positional[3]}` };
  const [baseline, proposed, root] = positional;
  return {
    options: {
      command: "data-transform-diff",
      root: root ?? ".",
      baseline: baseline!,
      proposed: proposed!,
      ...(collection === undefined ? {} : { collection }),
      format,
      check,
    },
  };
}

/** Parses `data fetch [dir] [--check]` and `data snapshot <name> [dir] [--allow-dirty]`. */
function parseData(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === undefined) return { error: "data needs a subcommand: extract, fetch, snapshot, changes, verify, schema, migrate, transform" };
  if (subcommand === "-h" || subcommand === "--help" || subcommand === "help") return { help: true };
  if (subcommand === "schema") return parseDataSchema(rest);
  if (subcommand === "migrate") return parseDataMigrate(rest);
  if (subcommand === "explain") return parseDataExplain(rest);
  if (subcommand === "transform") return parseDataTransform(rest);
  if (subcommand === "transform-diff") return parseDataTransformDiff(rest);
  if (subcommand === "snapshot") return parseDataSnapshot(rest);
  if (subcommand === "changes") return parseDataChanges(rest);
  if (subcommand === "verify") {
    let root: string | undefined;
    for (const arg of rest) {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    }
    return { options: { command: "data-verify", root: root ?? "." } };
  }
  if (subcommand === "quality") {
    let root: string | undefined;
    let json = false;
    let write = false;
    let asOf: string | undefined;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--json") json = true;
      else if (arg === "--write") write = true;
      else if (arg === "--as-of") {
        const raw = rest[++i];
        if (raw === undefined || raw.startsWith("-")) return { error: "--as-of needs a value" };
        // `today` is resolved at the edge of main, where the clock may be read; here only the shape is checked.
        const read = readAsOfFlag(raw, () => "0001-01-01");
        if (!read.ok) return { error: `--as-of ${read.message}` };
        asOf = raw;
      } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    }
    return { options: { command: "data-quality", root: root ?? ".", json, write, ...(asOf === undefined ? {} : { asOf }) } };
  }
  if (subcommand === "extract") {
    let root: string | undefined;
    let check = false;
    for (const arg of rest) {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--check") check = true;
      else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    }
    return { options: { command: "data-extract", root: root ?? ".", check } };
  }
  if (subcommand === "refresh") {
    let root: string | undefined;
    let report: string | undefined;
    let json = false;
    const collections: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--json") json = true;
      else if (arg === "--collections" || arg === "--report") {
        const value = rest[++i];
        if (value === undefined || value.startsWith("-") || value.trim() === "") {
          return { error: `${arg} needs a value` };
        }
        if (arg === "--report") report = value;
        else {
          for (const name of value.split(",").map((part) => part.trim()).filter((part) => part !== "")) {
            if (!collections.includes(name)) collections.push(name);
          }
        }
      } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    }
    if (report === undefined) return { error: "data refresh needs --report <file>" };
    if (rest.includes("--collections") && collections.length === 0) {
      return { error: "--collections needs at least one collection name" };
    }
    return {
      options: {
        command: "data-refresh",
        root: root ?? ".",
        ...(collections.length === 0 ? {} : { collections }),
        report,
        json,
      },
    };
  }
  if (subcommand !== "fetch") return { error: `unknown data subcommand: ${subcommand}` };

  let root: string | undefined;
  let check = false;
  for (const arg of rest) {
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--check") check = true;
    else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  return { options: { command: "data-fetch", root: root ?? ".", check } };
}

/** Parses `init [dir] [--starter <name>] [--list] [--lang <a,b>] [--theme <dir>]`. */
function parseInit(args: readonly string[]): Parsed {
  let root: string | undefined;
  let starter: string | undefined;
  let list = false;
  let langs: string[] | undefined;
  let theme: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (): string | undefined => {
      const next = args[++i];
      return next === undefined || next.startsWith("-") ? undefined : next;
    };
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--list") list = true;
    else if (arg === "--starter" || arg === "--lang" || arg === "--theme") {
      const next = value();
      if (next === undefined) return { error: `${arg} needs a value` };
      if (arg === "--starter") starter = next;
      else if (arg === "--theme") theme = next;
      else langs = next.split(",").map((lang) => lang.trim()).filter((lang) => lang !== "");
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  if (!list && starter === undefined) return { error: "init needs --starter <name>, or --list to see the starters" };
  return {
    options: {
      command: "init",
      root: root ?? ".",
      list,
      ...(starter === undefined ? {} : { starter }),
      ...(langs === undefined ? {} : { langs }),
      ...(theme === undefined ? {} : { theme }),
    },
  };
}

/** Parses `urls check [dir] [--format text|json]`. */
function parseUrls(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === undefined) return { error: "urls needs a subcommand: check" };
  if (subcommand === "-h" || subcommand === "--help" || subcommand === "help") return { help: true };
  if (subcommand !== "check") return { error: `unknown urls subcommand: ${subcommand}` };

  let root: string | undefined;
  let format: "text" | "json" = "text";
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--format") {
      const raw = rest[++i];
      if (raw !== "text" && raw !== "json") return { error: `--format for urls check must be text or json, not ${raw ?? ""}` };
      format = raw;
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  return { options: { command: "urls", root: root ?? ".", format } };
}

/** Parses `api check [dir] --against <folder|ref> [--theme <dir>]`. */
function parseApi(args: readonly string[]): Parsed {
  const [subcommand, ...rest] = args;
  if (subcommand === undefined) return { error: "api needs a subcommand: check" };
  if (subcommand === "-h" || subcommand === "--help" || subcommand === "help") return { help: true };
  if (subcommand !== "check") return { error: `unknown api subcommand: ${subcommand}` };
  let root: string | undefined;
  let against: string | undefined;
  let theme: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--against" || arg === "--theme") {
      const value = rest[++i];
      if (value === undefined || value.startsWith("-")) return { error: `${arg} needs a value` };
      if (arg === "--against") against = value;
      else theme = value;
    } else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  if (against === undefined) return { error: "api check needs --against <built folder|git ref>" };
  return { options: { command: "api-check", root: root ?? ".", against, ...(theme === undefined ? {} : { theme }) } };
}

/** Parses `diff <a> <b>` and `diff --base <ref> [dir]`. */
function parseDiff(args: readonly string[]): Parsed {
  const dirs: string[] = [];
  let base: string | undefined;
  let format: DiffFormat = "text";
  let failOn: FailKind[] = [];
  let changeTypes: ChangeType[] | undefined;
  let maxEntries: number | undefined;
  let linkBase: string | undefined;
  let theme: string | undefined;
  let assurance: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (): string => {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--format") {
        const raw = value();
        if (!(DIFF_FORMATS as readonly string[]).includes(raw)) return { error: `--format for diff must be text, json, or markdown, not ${raw}` };
        format = raw as DiffFormat;
      } else if (arg === "--base") base = value();
      else if (arg === "--assurance") assurance = value();
      else if (arg === "--fail-on") {
        const kinds = parseFailOn(value());
        if (typeof kinds === "string") return { error: kinds };
        failOn = kinds;
      } else if (arg === "--change-type") {
        const types = parseChangeType(value());
        if (typeof types === "string") return { error: types };
        changeTypes = types;
      } else if (arg === "--max-entries") {
        const raw = value();
        const n = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < 1) return { error: `--max-entries must be a positive whole number, not ${raw}` };
        maxEntries = n;
      } else if (arg === "--link-base") linkBase = value();
      else if (arg === "--theme") theme = value();
      else if (arg.startsWith("-")) return { error: `unknown option: ${arg}` };
      else dirs.push(arg);
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  if (base === undefined && dirs.length !== 2) return { error: "diff needs two built folders: mizzen diff <a> <b>" };
  if (base !== undefined && dirs.length > 1) return { error: "diff --base takes at most one site folder" };
  if (assurance !== undefined && base !== undefined) return { error: "--assurance compares two built folders; it is not valid with --base" };
  return {
    options: {
      command: "diff",
      dirs: base === undefined ? dirs : [dirs[0] ?? "."],
      format,
      failOn,
      ...(changeTypes === undefined ? {} : { changeTypes }),
      ...(base === undefined ? {} : { base }),
      ...(maxEntries === undefined ? {} : { maxEntries }),
      ...(linkBase === undefined ? {} : { linkBase }),
      ...(theme === undefined ? {} : { theme }),
      ...(assurance === undefined ? {} : { assurance }),
    },
  };
}

/** Parses `reproduce <report> [dir] [--out <dir>] [--theme <dir>] [--check] [--cache-proof] [--recover] [--rollback <receipt>] [--format text|json]`. */
function parseReproduce(args: readonly string[]): Parsed {
  let manifest: string | undefined;
  let root: string | undefined;
  let out = "dist";
  let theme: string | undefined;
  let check = false;
  let cacheProof = false;
  let recover = false;
  let rollback: string | undefined;
  let format: "text" | "json" = "text";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (): string => {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--out") out = value();
      else if (arg === "--theme") theme = value();
      else if (arg === "--check") check = true;
      else if (arg === "--cache-proof") cacheProof = true;
      else if (arg === "--recover") recover = true;
      else if (arg === "--rollback") rollback = value();
      else if (arg === "--format") {
        const raw = value();
        if (raw !== "text" && raw !== "json") return { error: `--format for reproduce must be text or json, not ${raw}` };
        format = raw;
      } else if (arg.startsWith("-")) return { error: `unknown option for reproduce: ${arg}` };
      else if (manifest === undefined) manifest = arg;
      else if (root === undefined) root = arg;
      else return { error: `unexpected argument: ${arg}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  // `--rollback` and `--recover` name no report: their one positional is the site root, and neither builds anything.
  if (rollback !== undefined) {
    if (recover || cacheProof) return { error: "--rollback cannot be combined with --recover or --cache-proof" };
    if (root !== undefined) return { error: `unexpected argument: ${root}` };
    return {
      options: {
        command: "reproduce",
        manifest: "",
        root: manifest ?? ".",
        out,
        check: false,
        cacheProof: false,
        rollback,
        format,
        ...(theme === undefined ? {} : { theme }),
      },
    };
  }
  if (recover) {
    if (cacheProof) return { error: "--recover cannot be combined with --cache-proof" };
    if (root !== undefined) return { error: `unexpected argument: ${root}` };
    return {
      options: {
        command: "reproduce",
        manifest: "",
        root: manifest ?? ".",
        out,
        check,
        cacheProof: false,
        recover: true as const,
        format,
        ...(theme === undefined ? {} : { theme }),
      },
    };
  }
  // A cache proof builds the site itself and proves its output, so it reads no recorded report and its first positional
  // is the site root; every other reproduction reads a report and then an optional root.
  if (cacheProof) {
    if (root !== undefined) return { error: `unexpected argument: ${root}` };
    return {
      options: {
        command: "reproduce",
        manifest: "",
        root: manifest ?? ".",
        out,
        check,
        cacheProof,
        format,
        ...(theme === undefined ? {} : { theme }),
      },
    };
  }
  if (manifest === undefined) return { error: "reproduce needs a report: mizzen reproduce <report> [dir]" };
  return {
    options: {
      command: "reproduce",
      manifest,
      root: root ?? ".",
      out,
      check,
      cacheProof,
      format,
      ...(theme === undefined ? {} : { theme }),
    },
  };
}

/** Parses `compare <a> <b> [--format text|json]`. */
function parseCompare(args: readonly string[]): Parsed {
  const reports: string[] = [];
  let format: "text" | "json" = "text";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--format") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: "--format needs a value" };
      if (next !== "text" && next !== "json") return { error: `--format for compare must be text or json, not ${next}` };
      format = next;
    } else if (arg.startsWith("-")) return { error: `unknown option for compare: ${arg}` };
    else reports.push(arg);
  }
  if (reports.length !== 2) return { error: "compare needs two build reports: mizzen compare <a> <b>" };
  return { options: { command: "compare", before: reports[0]!, after: reports[1]!, format } };
}

/** Parses `mcp [dir] [--theme <dir>] [--allow-edits] [--print-config <client>] [--bind <host>] [--port <n>]`. */
function parseMcp(args: readonly string[]): Parsed {
  let root: string | undefined;
  let theme: string | undefined;
  let allowEdits = false;
  let printConfig: string | undefined;
  let policy: string | undefined;
  let bind: string | undefined;
  let port: number | undefined;
  let credentials: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--allow-edits") allowEdits = true;
    else if (arg === "--bind" || arg === "--port" || arg === "--credentials") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: `${arg} needs a value` };
      if (arg === "--bind") bind = next;
      else if (arg === "--credentials") credentials = next;
      else {
        const parsed = Number(next);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) return { error: `--port must be a port number, not ${next}` };
        port = parsed;
      }
    } else if (arg === "--policy") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: "--policy needs a file" };
      policy = next;
    } else if (arg === "--theme" || arg === "--print-config") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: `${arg} needs a value` };
      if (arg === "--theme") theme = next;
      else {
        if (!isClient(next)) return { error: `--print-config must be one of ${Object.keys(CLIENTS).join(", ")}, not ${next}` };
        printConfig = next;
      }
    } else if (arg.startsWith("-")) return { error: `unknown option for mcp: ${arg}` };
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  if (port !== undefined && bind === undefined) return { error: "--port needs --bind" };
  return {
    options: {
      command: "mcp",
      root: root ?? ".",
      allowEdits,
      ...(theme === undefined ? {} : { theme }),
      ...(printConfig === undefined ? {} : { printConfig }),
      ...(policy === undefined ? {} : { policy }),
      ...(bind === undefined ? {} : { bind }),
      ...(port === undefined ? {} : { port }),
      ...(credentials === undefined ? {} : { credentials }),
    },
  };
}

/**
 * Parses `import <name> [dir] [--out <dir>] [--previous <file>] [--fail-on-manual] [--allow <ids>]`,
 * `import <name> [dir] --proof-card <file>`, and `import --corpus <manifest> [--out <file>]`.
 */
function parseImport(args: readonly string[]): Parsed {
  let name: string | undefined;
  let root: string | undefined;
  let out: string | undefined;
  let previous: string | undefined;
  let corpus: string | undefined;
  let proofCard: string | undefined;
  let assurance: string | undefined;
  let efficiency = false;
  let failOnManual = false;
  const allow: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--out" || arg === "--previous" || arg === "--corpus" || arg === "--proof-card" || arg === "--assurance") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: `${arg} needs a value` };
      if (arg === "--out") out = next;
      else if (arg === "--previous") previous = next;
      else if (arg === "--corpus") corpus = next;
      else if (arg === "--proof-card") proofCard = next;
      else assurance = next;
    } else if (arg === "--efficiency") efficiency = true;
    else if (arg === "--fail-on-manual") {
      failOnManual = true;
    } else if (arg === "--allow") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-") || next.trim() === "") return { error: "--allow needs a value" };
      for (const id of next.split(",")) {
        const trimmed = id.trim();
        if (trimmed !== "" && !allow.includes(trimmed)) allow.push(trimmed);
      }
    } else if (arg.startsWith("-")) return { error: `unknown option for import: ${arg}` };
    else if (name === undefined) name = arg;
    else if (root === undefined) root = arg;
    else return { error: `unexpected argument: ${arg}` };
  }
  if (corpus !== undefined) {
    if (name !== undefined) return { error: "import --corpus takes no importer name; the manifest names every importer" };
    if (previous !== undefined) return { error: "--previous is only supported by the algolia importer" };
    if (failOnManual || allow.length > 0) return { error: "--fail-on-manual and --allow are not valid with --corpus" };
    if (proofCard !== undefined) return { error: "--proof-card is not valid with --corpus" };
    if (assurance !== undefined) return { error: "--assurance is not valid with --corpus" };
    return { options: { command: "import", root: root ?? ".", corpus, ...(out === undefined ? {} : { out }), ...(efficiency ? { efficiency: true } : {}) } };
  }
  if (name === undefined) return { error: "import needs an importer name: mizzen import <name> [dir]" };
  return {
    options: {
      command: "import",
      name,
      root: root ?? ".",
      ...(out === undefined ? {} : { out }),
      ...(efficiency ? { efficiency: true } : {}),
      ...(failOnManual ? { failOnManual: true } : {}),
      ...(allow.length === 0 ? {} : { allow }),
      ...(previous === undefined ? {} : { previous }),
      ...(proofCard === undefined ? {} : { proofCard }),
      ...(assurance === undefined ? {} : { assurance }),
    },
  };
}

/** Parses `readiness [built] [--built <dir>] [--format text|json] ...`. */
function parseReadiness(args: readonly string[]): Parsed {
  let positional: string | undefined;
  let built: string | undefined;
  let format: "text" | "json" = "text";
  let report: string | undefined;
  let badge: string | undefined;
  let compare: string | undefined;
  let evals: string | undefined;
  let evidence: string | undefined;
  let minOverall: number | undefined;
  let failOnUnknown = false;
  const min: Partial<Record<ReadinessDimension, number>> = {};
  const dimensions = new Set(RUBRIC.dimensions.map((dimension) => dimension.id));

  const score = (raw: string, flag: string): number | string => {
    const value = Number(raw);
    if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(value) || value < 0 || value > 100) {
      return `${flag} must be a score from 0 to 100, not ${raw}`;
    }
    return value;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (): string => {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--built") built = value();
      else if (arg === "--format") {
        const raw = value();
        if (raw !== "text" && raw !== "json") return { error: `--format for readiness must be text or json, not ${raw}` };
        format = raw;
      } else if (arg === "--report") report = value();
      else if (arg === "--badge") badge = value();
      else if (arg === "--compare") compare = value();
      else if (arg === "--evals") evals = value();
      else if (arg === "--evidence") evidence = value();
      else if (arg === "--min-overall") {
        const parsed = score(value(), arg);
        if (typeof parsed === "string") return { error: parsed };
        minOverall = parsed;
      } else if (arg === "--min") {
        const raw = value();
        const at = raw.indexOf("=");
        if (at < 0) return { error: `--min needs <section>=<score>, not ${raw}` };
        const section = raw.slice(0, at);
        if (!dimensions.has(section as ReadinessDimension)) {
          return { error: `--min names ${section}; use one of ${[...dimensions].join(", ")}` };
        }
        const parsed = score(raw.slice(at + 1), arg);
        if (typeof parsed === "string") return { error: parsed };
        min[section as ReadinessDimension] = parsed;
      } else if (arg === "--fail-on-unknown") failOnUnknown = true;
      else if (arg.startsWith("-")) return { error: `unknown option for readiness: ${arg}` };
      else if (positional === undefined) positional = arg;
      else return { error: `unexpected argument: ${arg}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  if (positional !== undefined && built !== undefined && positional !== built) {
    return { error: "readiness takes one built folder: use the positional path or --built, not both" };
  }
  return {
    options: {
      command: "readiness",
      built: built ?? positional ?? "dist",
      format,
      min,
      failOnUnknown,
      ...(report === undefined ? {} : { report }),
      ...(badge === undefined ? {} : { badge }),
      ...(compare === undefined ? {} : { compare }),
      ...(evals === undefined ? {} : { evals }),
      ...(evidence === undefined ? {} : { evidence }),
      ...(minOverall === undefined ? {} : { minOverall }),
    },
  };
}

/** Parses `soak` arguments through the command's own reader; an empty error is the help request. */
function parseSoak(args: readonly string[]): Parsed {
  const parsed = parseSoakArgs(args, (raw) => {
    const read = readAsOfFlag(raw, () => "0001-01-01");
    return read.ok ? raw : { error: `--as-of ${read.message}` };
  });
  if ("error" in parsed) return parsed.error === "" ? { help: true } : { error: parsed.error };
  return { options: { command: "soak", ...parsed.values } };
}

/** Parses `argv` after the process name. */
export function parseArgs(args: readonly string[]): Parsed {
  const [command, ...rest] = args;
  if (command === undefined || command === "-h" || command === "--help" || command === "help") {
    return { help: true };
  }
  if (command === "edit") {
    const subcommand = rest[0];
    if (subcommand === "verify") return parseEditVerify(rest);
    if (subcommand === "transaction") return parseEditTransaction(rest);
    if (subcommand === "rollback") return parseEditRollback(rest);
    return parseEditApply(rest);
  }
  if (command === "compat") return parseExternalCompatibilityArgs(rest);
  if (command === "conformance") {
    let manifest: string | undefined;
    let format: "markdown" | "json" = "markdown";
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--format") {
        const raw = rest[++i];
        if (raw !== "markdown" && raw !== "json") return { error: `--format for conformance must be markdown or json, not ${raw ?? ""}` };
        format = raw;
      } else if (arg.startsWith("-")) {
        return { error: `unknown option: ${arg}` };
      } else if (manifest === undefined) {
        manifest = arg;
      } else {
        return { error: `unexpected argument: ${arg}` };
      }
    }
    if (manifest === undefined) return { error: "conformance needs a manifest: conformance <manifest.json>" };
    return { options: { command: "conformance", manifest, format } };
  }
  if (command === "evidence") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command, args: rest } };
  }
  if (command === "network") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "network", args: rest } };
  }
  if (command === "published-site") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "published-site", args: rest } };
  }
  if (command === "stale") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "stale", args: rest } };
  }
  if (command === "references") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "references", args: rest } };
  }
  if (command === "trace") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "trace", args: rest } };
  }
  if (command === "eval") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "eval", args: rest } };
  }
  if (command === "agent") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "agent", args: rest } };
  }
  if (command === "examples") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "examples", args: rest } };
  }
  if (command === "graph") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "graph", args: rest } };
  }
  if (command === "knowledge") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "knowledge", args: rest } };
  }
  if (command === "decisions") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "decisions", args: rest } };
  }
  if (command === "versions") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "versions", args: rest } };
  }
  if (command === "surface") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "surface", args: rest } };
  }
  if (command === "behavior") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "behavior", args: rest } };
  }
  if (command === "federation") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "federation", args: rest } };
  }
  if (command === "propagate") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "propagate", args: rest } };
  }
  if (command === "author") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "author", args: rest } };
  }
  if (command === "inputs") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "inputs", args: rest } };
  }
  if (command === "tool") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "tool", args: rest } };
  }
  if (command === "workflow") {
    if (rest[0] === "-h" || rest[0] === "--help") return { help: true };
    return { options: { command: "workflow", args: rest } };
  }
  if (command === "data") return parseData(rest);
  if (command === "urls") return parseUrls(rest);
  if (command === "init") return parseInit(rest);
  if (command === "import" && rest[0] === "redirects") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "import-redirects", args: rest.slice(1) } };
  }
  if (command === "import" && rest[0] === "hosting") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "import-hosting", args: rest.slice(1) } };
  }
  if (command === "import" && rest[0] === "version-archive") {
    if (rest.includes("--help") || rest.includes("-h")) return { help: true };
    return { options: { command: "import-version-archive", args: rest.slice(1) } };
  }
  if (command === "import") return parseImport(rest);
  if (command === "diff") return parseDiff(rest);
  if (command === "reproduce") return parseReproduce(rest);
  if (command === "compare") return parseCompare(rest);
  if (command === "readiness") return parseReadiness(rest);
  if (command === "soak") return parseSoak(rest);
  if (command === "api") return parseApi(rest);
  if (command === "mcp") return parseMcp(rest);
  // Every other registered command is dispatched above; a command missing from the registry is unknown here.
  if (!COMMANDS.includes(command)) {
    return { error: `unknown command: ${command}` };
  }

  let root: string | undefined;
  let out: string | undefined;
  let theme: string | undefined;
  let format: Format = "text";
  let hash: string | undefined;
  let runtimeFile: string | undefined;
  let validation: string | undefined;
  let port: number = DEFAULT_DEV_PORT;
  let host: string = DEFAULT_DEV_HOST;
  let workers: number | undefined;
  let topic: string | undefined;
  let budget: number | undefined;
  let request: string | undefined;
  let task: string | undefined;
  let packFormat: PackFormat | undefined;
  let updateUrls = false;
  let updateBlocks = false;
  let asOf: string | undefined;
  let report = false;
  let diagnose = false;
  let profileCorpus: string | undefined;
  let basePath: string | undefined;
  let previewCanonical: string | undefined;
  let baseline: string | undefined;
  let commit: string | undefined;
  let audience: string[] | undefined;
  let locale: string | undefined;
  let exportFormats: OfflineExportFormat[] | undefined;
  let maxPages: number | undefined;
  let maxAssetBytes: number | undefined;
  let agents = false;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = (): string => {
      const next = rest[++i];
      if (next === undefined || next.startsWith("-")) throw new Error(`${arg} needs a value`);
      return next;
    };
    try {
      if (arg === "-h" || arg === "--help") return { help: true };
      if (arg === "--out") {
        if (command !== "build" && command !== "doctor" && command !== "dev" && command !== "export" && command !== "pack" && command !== "watch" && command !== "verify") {
          return { error: "--out is only valid for build, doctor, dev, export, pack, verify, and watch" };
        }
        out = value();
      } else if (arg === "--theme") {
        if (command === "verify") return { error: "--theme is only valid for build, check, dev, doctor, and watch" };
        theme = value();
      } else if (arg === "--format") {
        if (command !== "check" && command !== "doctor" && command !== "export" && command !== "pack") {
          return { error: "--format is only valid for check, doctor, export, and pack" };
        }
        const raw = value();
        if (command === "export") {
          if (raw !== "html" && raw !== "pdf" && raw !== "both") {
            return { error: `--format for export must be html, pdf, or both, not ${raw}` };
          }
          exportFormats = raw === "both" ? ["pdf", "html"] : [raw];
        } else if (command === "pack") {
          if (!PACK_FORMATS.includes(raw as PackFormat)) {
            return { error: `--format for pack must be markdown or json, not ${raw}` };
          }
          packFormat = raw as PackFormat;
        } else {
          if (!FORMATS.includes(raw as Format)) {
            return { error: `--format must be text, json, or sarif, not ${raw}` };
          }
          format = raw as Format;
        }
      } else if (arg === "--hash") {
        if (command !== "verify") return { error: "--hash is only valid for verify" };
        const raw = value();
        if (!/^[0-9a-f]{64}$/.test(raw)) {
          return { error: `--hash must be 64 lowercase hexadecimal characters, not ${raw}` };
        }
        hash = raw;
      } else if (arg === "--runtime") {
        if (command !== "verify") return { error: "--runtime is only valid for verify" };
        runtimeFile = value();
      } else if (arg === "--validation") {
        if (command !== "verify") return { error: "--validation is only valid for verify" };
        validation = value();
      } else if (arg === "--port") {
        if (command !== "dev") return { error: "--port is only valid for dev" };
        const raw = value();
        const parsed = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isInteger(parsed) || parsed > 65535) {
          return { error: `--port must be a whole number from 0 to 65535, not ${raw}` };
        }
        port = parsed;
      } else if (arg === "--host") {
        if (command !== "dev") return { error: "--host is only valid for dev" };
        host = value();
      } else if (arg === "--workers") {
        if (command !== "build" && command !== "check") return { error: "--workers is only valid for build and check" };
        const raw = value();
        if (raw === "auto") {
          workers = Math.max(1, availableParallelism() - 1);
        } else {
          const parsed = Number(raw);
          if (!/^\d+$/.test(raw) || !Number.isInteger(parsed) || parsed < 1) {
            return { error: `--workers must be a whole number of at least 1, or auto, not ${raw}` };
          }
          workers = parsed;
        }
      } else if (arg === "--as-of") {
        if (command !== "build" && command !== "check" && command !== "watch" && command !== "export") {
          return { error: "--as-of is only valid for build, check, watch, and export" };
        }
        const raw = value();
        // `today` is resolved at the edge of main, where the clock may be read; here only the shape is checked.
        const read = readAsOfFlag(raw, () => "0001-01-01");
        if (!read.ok) return { error: `--as-of ${read.message}` };
        asOf = raw;
      } else if (arg === "--update-urls") {
        if (command !== "build") return { error: "--update-urls is only valid for build" };
        updateUrls = true;
      } else if (arg === "--report") {
        if (command !== "build") return { error: "--report is only valid for build" };
        report = true;
      } else if (arg === "--diagnose") {
        if (command !== "build") return { error: "--diagnose is only valid for build" };
        diagnose = true;
      } else if (arg === "--profile-corpus") {
        if (command !== "build") return { error: "--profile-corpus is only valid for build" };
        profileCorpus = value();
      } else if (arg === "--update-blocks") {
        if (command !== "build") return { error: "--update-blocks is only valid for build" };
        updateBlocks = true;
      } else if (arg === "--base") {
        if (command !== "build") return { error: "--base is only valid for build" };
        basePath = value();
      } else if (arg === "--preview-canonical") {
        if (command !== "build") return { error: "--preview-canonical is only valid for build" };
        const raw = value().trim();
        if (!/^https?:\/\/\S+$/i.test(raw)) {
          return { error: `--preview-canonical must be an absolute http(s) URL, not ${raw}` };
        }
        previewCanonical = raw;
      } else if (arg === "--baseline") {
        if (command !== "build") return { error: "--baseline is only valid for build" };
        const raw = value().trim();
        if (raw === "") return { error: "--baseline needs a folder" };
        baseline = raw;
      } else if (arg === "--commit") {
        if (command !== "build") return { error: "--commit is only valid for build" };
        const raw = value().trim();
        if (raw === "") return { error: "--commit needs a value" };
        commit = raw;
      } else if (arg === "--audience") {
        if (command !== "build" && command !== "export") return { error: "--audience is only valid for build and export" };
        const raw = value().trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(raw)) {
          return { error: `--audience must be a name of letters, digits, dots, underscores, or hyphens, not ${raw}` };
        }
        audience = [...(audience ?? []), raw];
      } else if (arg === "--max-pages") {
        if (command !== "export") return { error: "--max-pages is only valid for export" };
        const raw = value();
        const parsed = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 1) {
          return { error: `--max-pages must be a positive whole number, not ${raw}` };
        }
        maxPages = parsed;
      } else if (arg === "--max-asset-bytes") {
        if (command !== "export") return { error: "--max-asset-bytes is only valid for export" };
        const raw = value();
        const parsed = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 1) {
          return { error: `--max-asset-bytes must be a positive whole number of bytes, not ${raw}` };
        }
        maxAssetBytes = parsed;
      } else if (arg === "--locale") {
        if (command !== "export") return { error: "--locale is only valid for export" };
        const raw = value().trim();
        if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(raw)) {
          return { error: `--locale must be a BCP 47 language tag, not ${raw}` };
        }
        locale = raw;
      } else if (arg === "--topic") {
        if (command !== "pack") return { error: "--topic is only valid for pack" };
        const raw = value().trim();
        if (raw === "") return { error: "--topic needs a name" };
        topic = raw;
      } else if (arg === "--request") {
        if (command !== "pack") return { error: "--request is only valid for pack" };
        const next = rest[++i];        if (next === undefined || (next.startsWith("-") && next !== "-")) {
          return { error: "--request needs a file path or -" };
        }
        request = next;
      } else if (arg === "--task") {
        if (command !== "pack") return { error: "--task is only valid for pack" };
        task = value();
      } else if (arg === "--budget") {
        if (command !== "pack") return { error: "--budget is only valid for pack" };
        const raw = value();
        const parsed = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 1) {
          return { error: `--budget must be a positive whole number of tokens, not ${raw}` };
        }
        budget = parsed;
      } else if (arg === "--agents") {
        if (command !== "check") return { error: "--agents is only valid for check" };
        agents = true;
      } else if (arg.startsWith("-")) {
        return { error: `unknown option: ${arg}` };
      } else if (root === undefined) {
        root = arg;
      } else {
        return { error: `unexpected argument: ${arg}` };
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  const dir = root ?? ".";
  if (baseline !== undefined && previewCanonical === undefined) {
    return { error: "--baseline is only valid with --preview-canonical" };
  }
  if (profileCorpus !== undefined && !diagnose) {
    return { error: "--profile-corpus needs --diagnose, because the profile it compares is the one --diagnose writes" };
  }
  if (command === "export") {
    return {
      options: {
        command: "export",
        root: dir,
        out: out ?? "_export",
        formats: exportFormats ?? ["pdf", "html"],
        ...(audience === undefined ? {} : { audience }),
        ...(locale === undefined ? {} : { locale }),
        ...(asOf === undefined ? {} : { asOf }),
        ...(maxPages === undefined ? {} : { maxPages }),
        ...(maxAssetBytes === undefined ? {} : { maxAssetBytes }),
      },
    };
  }
  if (command === "build") {
    return {
      options: {
        command: "build",
        root: dir,
        out: out ?? "dist",
        ...(theme === undefined ? {} : { theme }),
        ...(workers === undefined ? {} : { workers }),
        ...(updateUrls ? { updateUrls: true } : {}),
        ...(report ? { report: true } : {}),
        ...(diagnose ? { diagnose: true } : {}),
        ...(profileCorpus === undefined ? {} : { profileCorpus }),
        ...(updateBlocks ? { updateBlocks: true } : {}),
        ...(asOf === undefined ? {} : { asOf }),
        ...(basePath === undefined ? {} : { basePath }),
        ...(previewCanonical === undefined ? {} : { previewCanonical }),
        ...(baseline === undefined ? {} : { baseline }),
        ...(commit === undefined ? {} : { commit }),
        ...(audience === undefined ? {} : { audience }),
      },
    };
  }
  if (command === "dev") {
    return {
      options: {
        command: "dev",
        root: dir,
        ...(out === undefined ? {} : { out }),
        port,
        host,
        ...(theme === undefined ? {} : { theme }),
      },
    };
  }
  if (command === "pack") {
    if (request !== undefined && topic !== undefined) {
      return { error: "--request and --topic cannot be used together: a request names its own task" };
    }
    if (task !== undefined && request !== undefined) {
      return { error: "--task and --request cannot be used together: each names its own task" };
    }
    if (task !== undefined && topic !== undefined) {
      return { error: "--task and --topic cannot be used together: a task names its own evidence" };
    }
    if (request !== undefined && budget !== undefined) {
      return { error: "--request and --budget cannot be used together: the request carries its own budget" };
    }
    return {
      options: {
        command: "pack",
        root: dir,
        ...(topic === undefined ? {} : { topic }),
        ...(budget === undefined ? {} : { budget }),
        ...(request === undefined ? {} : { request }),
        ...(task === undefined ? {} : { task }),
        ...(packFormat === undefined ? {} : { format: packFormat }),
        ...(out === undefined ? {} : { out }),
      },
    };
  }
  if (command === "verify") {
    if (out !== undefined && validation === undefined) return { error: "--out is only valid for verify with --validation: it writes the observed report" };
    if (validation !== undefined && hash !== undefined) return { error: "--hash cannot be combined with --validation: the report records its own build hash" };
    if (validation !== undefined && runtimeFile !== undefined) return { error: "--runtime cannot be combined with --validation: each check is one run" };
    return {
      options: {
        command: "verify",
        root: dir,
        ...(hash === undefined ? {} : { hash }),
        ...(runtimeFile === undefined ? {} : { runtime: runtimeFile }),
        ...(validation === undefined ? {} : { validation }),
        ...(out === undefined ? {} : { out }),
      },
    };
  }
  if (command === "watch") {
    return {
      options: {
        command: "watch",
        root: dir,
        ...(out === undefined ? {} : { out }),
        ...(theme === undefined ? {} : { theme }),
        ...(asOf === undefined ? {} : { asOf }),
      },
    };
  }
  if (command === "doctor") {
    return {
      options: {
        command: "doctor",
        root: dir,
        format,
        ...(out === undefined ? {} : { out }),
        ...(theme === undefined ? {} : { theme }),
      },
    };
  }
  return {
    options: {
      command: "check",
      root: dir,
      format,
      ...(theme === undefined ? {} : { theme }),
      ...(workers === undefined ? {} : { workers }),
      ...(asOf === undefined ? {} : { asOf }),
      ...(agents ? { agents: true } : {}),
    },
  };
}

function printDiagnostics(
  diagnostics: Parameters<typeof formatText>[0],
  format: Format,
  log: (message: string) => void,
): void {
  if (format === "json") log(formatJson(diagnostics).replace(/\n$/, ""));
  else if (format === "sarif") {
    log(
      formatSarif(diagnostics, {
        tool: { name: NAME, version },
      }).replace(/\n$/, ""),
    );
  } else log(formatText(diagnostics).replace(/\n$/, ""));
}

/** Runs the CLI. Returns the exit code. */
export async function main(args: readonly string[], io: Io = {}): Promise<number> {
  const log = io.log ?? console.log;
  const error = io.error ?? console.error;
  const write = io.write ?? ((text: string): void => void process.stdout.write(text));

  const parsed = parseArgs(args);
  if ("help" in parsed) {
    log(usage);
    return 0;
  }
  if ("error" in parsed) {
    error(`${NAME}: ${parsed.error}\n\n${usage}`);
    return 2;
  }

  const { options } = parsed;

  // `--as-of today` is the only place the clock is read: once, here, printed, and passed on as a plain date.
  let asOf: string | undefined;
  if ((options.command === "build" || options.command === "check" || options.command === "watch" || options.command === "export" || options.command === "data-quality" || options.command === "soak") && options.asOf !== undefined) {
    const read = readAsOfFlag(options.asOf, () => todayOf((io.now ?? (() => new Date()))()));
    if (!read.ok) {
      error(`${NAME}: --as-of ${read.message}`);
      return 2;
    }
    asOf = read.date;
    if (read.today) error(`${NAME}: as-of date ${asOf} (today)`);
  }

  if (options.command === "readiness") {
    return await readinessCommand(options, { log, error });
  }

  if (options.command === "soak") {
    const root = resolve(options.root);
    // A default --out stays inside the site (and hidden, so discovery skips it); an explicit one is from the cwd.
    const out = options.out === undefined ? join(root, ".mizzen", "soak") : resolve(options.out);
    const themeRoot = await resolveThemeRoot(root, options.theme);
    if (themeRoot === undefined) {
      error(`${NAME}: no theme found; set theme.name in the config or pass --theme`);
      return 2;
    }
    try {
      const result = await soakCommand({
        root,
        out,
        themeRoot,
        gatewayTools: GATEWAY_TOOLS,
        format: options.format,
        defaultLayout: DEFAULT_LAYOUT,
        ...(asOf === undefined ? {} : { asOf }),
        ...(options.cycles === undefined ? {} : { cycles: options.cycles }),
        ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
      });
      for (const problem of result.problems) error(`${NAME}: ${problem}`);
      if (result.output !== "") write(result.output);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "mcp") {
    try {
      const root = resolve(options.root);
      if (options.printConfig !== undefined && isClient(options.printConfig)) {
        write(clientConfig(options.printConfig, options.root, options.allowEdits));
        return 0;
      }
      const themeRoot = await resolveThemeRoot(root, options.theme);
      if (themeRoot === undefined) {
        error(`${NAME}: no theme found; set theme.name in the config or pass --theme`);
        return 2;
      }
      const verifyCredential = options.credentials === undefined ? undefined : await readCredentialFile(options.credentials);
      const loaded = options.policy === undefined ? undefined : await readAccessPolicyFile(options.policy);
      if (loaded !== undefined && loaded.policy === undefined) {
        for (const problem of loaded.problems) error(`${NAME}: ${problem}`);
        return 2;
      }
      return await serveMcp(
        {
          root,
          themeRoot,
          allowEdits: options.allowEdits,
          version,
          defaultLayout: DEFAULT_LAYOUT,
          ...(loaded?.policy === undefined ? {} : { access: loaded.policy }),
          ...(options.bind === undefined ? {} : { transport: { bind: options.bind, ...(options.port === undefined ? {} : { port: options.port }), ...(verifyCredential === undefined ? {} : { verifyCredential }) } }),
        },
        (message) => process.stderr.write(`${message}\n`),
      );
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "stale") {
    try {
      return await runStale(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "references") {
    try {
      return await runReferences(options.args, { write, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "trace") {
    try {
      return await runTrace(options.args, { write, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "eval") {
    return runEval(options.args, { write, error });
  }

  if (options.command === "agent") {
    try {
      return await runAgent(options.args, { log, write, error, ...(io.readStdin === undefined ? {} : { readStdin: io.readStdin }) });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "graph") {
    try {
      return await runGraph(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "knowledge") {
    try {
      return await runKnowledge(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "decisions") {
    try {
      return await runDecisions(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "versions") {
    try {
      return await runDocsVersion(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "surface") {
    try {
      return await runSurface(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "behavior") {
    try {
      return await runBehavior(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "author") {
    try {
      return await runAuthor(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "federation") {
    try {
      return await runFederation(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "propagate") {
    try {
      return await runPropagation(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "evidence") return runEvidence(options.args, { log, error });

  if (options.command === "network") {
    try {
      return await runNetwork(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "examples") {
    try {
      return await runExamplesRecord(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "published-site") {
    try {
      const subcommand = options.args[0];
      if (subcommand === "attest" || subcommand === "verify") {
        return await runSiteAttestation(options.args, { log, error });
      }
      return await runPublishedSite(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "tool") {
    try {
      return await runTool(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "workflow") {
    try {
      return await runWorkflow(options.args, { write, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "inputs") {
    try {
      return await runInputs(options.args, { log, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "init") {
    try {
      const target = resolve(options.root);
      const themeRoot = await resolveThemeRoot(target, options.theme);
      const result = await init({
        themeRoot,
        target,
        list: options.list,
        ...(options.starter === undefined ? {} : { starter: options.starter }),
        ...(options.langs === undefined ? {} : { langs: options.langs }),
      });
      for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "import-redirects") {
    try {
      return await runRedirectImport(options.args, write);
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "import-hosting") {
    try {
      return await runHostingConfigImport(options.args, write);
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "import-version-archive") {
    try {
      return await runVersionArchiveImport(options.args, write);
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "import") {
    try {
      if (options.corpus !== undefined) {
        if (options.efficiency === true) return importEfficiencyConflict(error);
        return await runCorpusImport(options.corpus, { log, error }, options.out);
      }
      return await runImport(options.name!, options.root, { log, error }, options.out, {
        ...(options.failOnManual === undefined ? {} : { failOnManual: options.failOnManual }),
        ...(options.allow === undefined ? {} : { allow: options.allow }),
      }, options.previous, options.proofCard, options.assurance, options.efficiency);
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "urls") {
    try {
      const model = await buildModel(resolve(options.root));
      const report = urlsReport(model.urls, options.format, model.diagnostics);
      write(report.output);
      for (const finding of model.diagnostics) {
        if (finding.severity === "error") error(`${finding.id}: ${finding.message}`);
      }
      return report.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "api-check") {
    try {
      const themeRoot = await resolveThemeRoot(resolve(options.root), options.theme);
      if (themeRoot === undefined) {
        error(`${NAME}: no theme found; set theme.name in the config or pass --theme`);
        return 2;
      }
      return await apiCheck({ root: options.root, against: options.against, themeRoot, defaultLayout: DEFAULT_LAYOUT }, { write, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "diff") {
    let themeRoot: string | undefined;
    if (options.base !== undefined) {
      try {
        themeRoot = await resolveThemeRoot(resolve(options.dirs[0] ?? "."), options.theme);
      } catch (err) {
        error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
        return 2;
      }
    }
    return diffCommand(
      {
        dirs: options.dirs,
        format: options.format,
        failOn: options.failOn,
        ...(options.changeTypes === undefined ? {} : { changeTypes: options.changeTypes }),
        defaultLayout: DEFAULT_LAYOUT,
        ...(options.base === undefined ? {} : { base: options.base }),
        ...(options.maxEntries === undefined ? {} : { maxEntries: options.maxEntries }),
        ...(options.linkBase === undefined ? {} : { linkBase: options.linkBase }),
        ...(themeRoot === undefined ? {} : { themeRoot }),
        ...(options.assurance === undefined ? {} : { assurance: options.assurance }),
      },
      { write, error },
    );
  }

  if (options.command === "verify") {
    return verifyCommand(
      {
        root: options.root,
        ...(options.hash === undefined ? {} : { hash: options.hash }),
        ...(options.runtime === undefined ? {} : { runtime: options.runtime }),
        ...(options.validation === undefined ? {} : { validation: options.validation }),
        ...(options.out === undefined ? {} : { out: options.out }),
      },
      {
        log,
        error,
        resolveTheme: (siteRoot) => resolveThemeRoot(siteRoot, undefined),
        defaultLayout: DEFAULT_LAYOUT,
      },
    );
  }

  if (options.command === "pack") {
    try {
      return await pack(
        {
          root: resolve(options.root),
          ...(options.topic === undefined ? {} : { topic: options.topic }),
          ...(options.budget === undefined ? {} : { budget: options.budget }),
          ...(options.request === undefined
            ? {}
            : { request: options.request === "-" ? "-" : resolve(options.request) }),
          ...(options.task === undefined ? {} : { task: resolve(options.task) }),
          ...(options.format === undefined ? {} : { format: options.format }),
          ...(options.out === undefined ? {} : { out: resolve(options.out) }),
        },
        { write, error, ...(io.readStdin === undefined ? {} : { readStdin: io.readStdin }) },
      );
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "edit-apply") {
    const loaded = options.policy === undefined ? undefined : await readAccessPolicyFile(options.policy);
    if (loaded !== undefined && loaded.policy === undefined) {
      for (const problem of loaded.problems) error(`${NAME}: ${problem}`);
      return 2;
    }
    try {
      const result = await editApply({
        siteRoot: options.root,
        patch: options.patch,
        ...(options.proof === undefined ? {} : { proof: options.proof }),
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.allowUnchecked === true ? { allowUnchecked: true } : {}),
        ...(loaded?.policy === undefined ? {} : { access: loaded.policy }),
      });
      await traceEditApply(result, options.root);
      if (options.format === "json") {
        log(formatEditApplyJson(result, 0).replace(/\n$/, ""));
        return 0;
      }
      if (result.dryRun) {
        if (result.diff !== undefined) log(result.diff.replace(/\n$/, ""));
        log(`${NAME} edit apply: dry run: ${result.file} would change; nothing was written`);
        return 0;
      }
      log(`${NAME} edit apply: wrote ${result.file}`);
      log(`${NAME} edit apply: proof ${result.proof ?? ""}`);
      return 0;
    } catch (err) {
      if (err instanceof EditApplyError) {
        const exitCode = err.usage ? 2 : 1;
        if (options.format === "json") log(formatEditApplyJson(err, exitCode).replace(/\n$/, ""));
        else error(`${NAME}: ${err.message}`);
        return exitCode;
      }
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "edit-transaction") {
    const loaded = options.policy === undefined ? undefined : await readAccessPolicyFile(options.policy);
    if (loaded !== undefined && loaded.policy === undefined) {
      for (const problem of loaded.problems) error(`${NAME}: ${problem}`);
      return 2;
    }
    try {
      const result = await editTransactionCommand({
        transaction: options.transaction,
        siteRoot: options.root,
        ...(options.dryRun ? { dryRun: true } : {}),
        ...(options.rebase ? { rebase: true } : {}),
        ...(options.approve ? { approve: true } : {}),
        ...(options.receipt === undefined ? {} : { receipt: options.receipt }),
        ...(options.proof === undefined ? {} : { proof: options.proof }),
        ...(options.audit === undefined ? {} : { audit: options.audit }),
        ...(loaded?.policy === undefined ? {} : { access: loaded.policy }),
        format: options.format,
      });
      if (options.format === "json") {
        log(formatEditTransactionJson(result, 0).replace(/\n$/, ""));
        return 0;
      }
      if (result.dryRun) {
        if (result.diff !== undefined) log(result.diff.replace(/\n$/, ""));
        for (const check of result.checks) {
          const detail = check.message === undefined ? "" : `: ${check.message}`;
          log(`${NAME} edit transaction: ${check.id} ${check.status}${detail}`);
        }
        log(`${NAME} edit transaction: dry run: ${result.files.length} file(s) would change; nothing was written`);
        return 0;
      }
      for (const file of result.files) {
        log(`${NAME} edit transaction: wrote ${file.file} ${file.beforeHash.slice(0, 12)} -> ${file.afterHash.slice(0, 12)}`);
      }
      if (result.proof !== undefined) log(`${NAME} edit transaction: proof ${result.proof}`);
      if (result.receipt !== undefined) log(`${NAME} edit transaction: receipt ${result.receipt}`);
      return 0;
    } catch (err) {
      if (err instanceof EditTransactionError) {
        const exitCode = err.usage ? 2 : 1;
        if (options.format === "json") log(formatEditTransactionJson(err, exitCode).replace(/\n$/, ""));
        else {
          error(`${NAME}: ${err.message}`);
          for (const line of conflictLines(err.conflicts)) error(`${NAME}: ${line}`);
        }
        return exitCode;
      }
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "edit-rollback") {
    try {
      const { report } = await editRollbackCommand({
        receipt: options.receipt,
        siteRoot: options.root,
        format: options.format,
      });
      if (options.format === "json") {
        log(formatEditRollbackJson(report, 0).replace(/\n$/, ""));
        return 0;
      }
      for (const file of report.restored) log(`${NAME} edit rollback: restored ${file}`);
      for (const file of report.preserved) log(`${NAME} edit rollback: preserved ${file}`);
      return 0;
    } catch (err) {
      if (err instanceof EditTransactionError) {
        const exitCode = err.usage ? 2 : 1;
        if (options.format === "json") log(formatEditRollbackJson(err, exitCode).replace(/\n$/, ""));
        else error(`${NAME}: ${err.message}`);
        return exitCode;
      }
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "edit-verify") {
    const result = await verifyProof({
      proof: options.proof,
      siteRoot: options.site,
      doctor: options.doctor,
      ...(options.input === undefined ? {} : { input: options.input }),
    });
    await traceVerification(result);
    const exitCode = result.ok
      ? 0
      : result.failure?.kind === "proof" || result.failure?.kind === "doctor-unavailable" || result.failure?.kind === "input"
        ? 2
        : 1;
    if (options.format === "json") {
      log(formatVerifyProofJson(result, exitCode).replace(/\n$/, ""));
      return exitCode;
    }
    if (result.ok) log(verifyProofMessage(result));
    else error(`${NAME}: ${verifyProofMessage(result)}`);
    return exitCode;
  }

  if (options.command === "compare") {
    try {
      const result = await compareReports({ before: options.before, after: options.after, format: options.format });
      if (result.output !== "") write(result.output);
      for (const problem of result.problems) error(`${NAME}: ${problem}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "compat") {
    try {
      return await externalCompatibilityCommand(options, { write, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "conformance") {
    try {
      return await conformanceCommand(options, { write, error });
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  const root = resolve(options.root);
  if (options.command === "data-extract") {
    try {
      const result = await dataExtract({ root, ...(options.check ? { check: true } : {}) });
      for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-fetch") {
    try {
      const result = await dataFetch({ root, ...(options.check ? { check: true } : {}) });
      for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-refresh") {
    try {
      const result = await dataRefresh({
        root,
        report: resolve(options.report),
        ...(options.collections === undefined ? {} : { collections: options.collections }),
      });
      if (options.json) write(JSON.stringify(result.report, null, 2));
      else for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-verify") {
    try {
      const result = await verifyData({ root });
      for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-changes") {
    try {
      const result = await dataChanges({
        root,
        ...(options.name === undefined ? {} : { name: options.name }),
        write: options.write,
        ...(options.from === undefined ? {} : { from: options.from }),
      });
      for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      if (result.code === 0 && options.check && result.pending.length > 0) {
        for (const item of result.pending) error(`${NAME}: pending ${item.collection}: ${item.event.type} ${item.summary}`);
        error(`${NAME}: data changed without a history entry; run \`${NAME} data changes --write\``);
        return 1;
      }
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-snapshot") {
    try {
      const result = await dataSnapshot({ root, name: options.name, ...(options.allowDirty ? { allowDirty: true } : {}) });
      for (const message of result.messages) log(message);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-schema") {
    try {
      const result = await dataSchema({ root, format: options.format });
      write(result.output);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-migrate") {
    try {
      const result = await dataMigrate({ root, ...(options.name === undefined ? {} : { name: options.name }) });
      write(result.output);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-transform-diff") {
    try {
      const result = await diffRuleVersions({
        root,
        baseline: options.baseline,
        proposed: options.proposed,
        ...(options.collection === undefined ? {} : { collection: options.collection }),
        format: options.format,
        check: options.check,
      });
      if (result.output !== "") write(result.output);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-explain") {
    try {
      const result = await dataExplain({
        root,
        collection: options.collection,
        id: options.id,
        field: options.field,
        json: options.json,
        public: options.public,
      });
      if (result.output !== "") write(result.output);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-transform") {
    try {
      const result = await dataTransform({
        root,
        ...(options.name === undefined ? {} : { name: options.name }),
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        json: options.json,
      });
      write(result.output);
      for (const message of result.errors) error(`${NAME}: ${message}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "data-quality") {
    try {
      const { config: loaded, diagnostics: configDiagnostics } = loadConfig(root);
      const config = asOf === undefined ? loaded : { ...loaded, asOf };
      const configFailed = configDiagnostics.some((finding) => finding.severity === "error");
      const report = await checkQuality({ root, config, write: options.write === true && !configFailed });
      const diagnostics = [...configDiagnostics, ...report.diagnostics];
      if (options.json) {
        log(JSON.stringify({ findings: report.findings, exceptions: report.exceptions, scopes: report.scopes, groups: report.groups, totals: report.totals, diagnostics, ...(report.wrote === undefined ? {} : { wrote: report.wrote }) }, null, 2));
      } else {
        if (report.wrote !== undefined) log(`wrote ${report.wrote}`);
        for (const finding of report.findings) log(`${finding.severity} ${finding.id}: ${finding.message}`);
        for (const diagnostic of diagnostics) error(`${NAME}: ${diagnostic.id}: ${diagnostic.message}`);
      }
      const failed = diagnostics.some((d) => d.severity === "error") ||
        report.findings.some((finding) => finding.severity === "error");
      return failed ? 1 : 0;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "doctor") {
    try {
      const themeRoot = await resolveThemeRoot(root, options.theme);
      const report = await doctorReport({
        root,
        defaultLayout: DEFAULT_LAYOUT,
        today: new Date().toISOString().slice(0, 10),
        ...(options.out === undefined ? {} : { out: options.out }),
        ...(themeRoot === undefined ? {} : { themeRoot }),
      });
      const diagnostics = [...report.diagnostics, ...(await staleDiagnostics(root))];
      if (options.format === "json") {
        // The JSON report carries the upgrade window for a site that pins a version, so the same document that lists the
        // findings also says what the upgrade needs and where. A site that pins nothing keeps the plain envelope.
        const envelope = {
          ...diagnosticsReport(diagnostics),
          ...(report.upgrade === undefined ? {} : { upgrade: report.upgrade }),
        };
        log(JSON.stringify(envelope, null, 2).replace(/\n$/, ""));
      } else printDiagnostics(diagnostics, options.format, log);
      return diagnostics.some((d) => d.severity === "error") ? 1 : 0;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "export") {
    try {
      return await runExport(
        {
          root,
          out: resolve(options.out),
          formats: options.formats,
          ...(options.audience === undefined ? {} : { audience: options.audience }),
          ...(options.locale === undefined ? {} : { locale: options.locale }),
          ...(asOf === undefined ? {} : { asOf }),
          ...(options.maxPages === undefined ? {} : { maxPages: options.maxPages }),
          ...(options.maxAssetBytes === undefined ? {} : { maxAssetBytes: options.maxAssetBytes }),
        },
        { log, error },
      );
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "reproduce" && (options.rollback !== undefined || options.recover === true)) {
    try {
      const result = await reproduce({
        manifest: "",
        root,
        out: resolve(root, options.out),
        themeRoot: "",
        check: false,
        format: options.format,
        ...(options.rollback === undefined ? {} : { rollback: options.rollback }),
        ...(options.recover === true ? { recover: true } : {}),
      });
      if (result.output !== "") write(result.output);
      for (const problem of result.problems) error(`${NAME}: ${problem}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  const themeRoot = await resolveThemeRoot(root, options.theme);
  if (themeRoot === undefined) {
    error(
      `${NAME}: no theme root. Pass --theme <dir>, or set theme.name in the site config to a folder or package.\n\n${usage}`,
    );
    return 2;
  }

  if (options.command === "reproduce") {
    try {
      const result = await reproduce({
        manifest: options.manifest,
        root,
        out: resolve(options.out),
        themeRoot,
        check: options.check,
        cacheProof: options.cacheProof,
        format: options.format,
      });
      if (result.output !== "") write(result.output);
      for (const problem of result.problems) error(`${NAME}: ${problem}`);
      return result.code;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "dev") {
    // A default --out stays inside the site (and hidden, so discovery skips it); an explicit one is from the cwd.
    const out = options.out === undefined ? join(root, DEFAULT_DEV_OUT) : resolve(options.out);
    try {
      const server = await dev({
        root,
        out,
        themeRoot,
        defaultLayout: DEFAULT_LAYOUT,
        port: options.port,
        host: options.host,
        log,
      });
      log(`mizzen dev: serving ${server.url}`);
      const stop = (): void => {
        void server.close();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      try {
        await server.closed;
      } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
      }
      return 0;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "watch") {
    // A default --out stays inside the site (and hidden, so discovery skips it); an explicit one is from the cwd.
    const out = options.out === undefined ? join(root, DEFAULT_WATCH_OUT) : resolve(options.out);
    try {
      const watcher = await watchSite({
        root,
        out,
        themeRoot,
        defaultLayout: DEFAULT_LAYOUT,
        cache: true,
        ...(asOf === undefined ? {} : { asOf }),
        log,
      });
      log(`mizzen watch: watching ${root} and ${themeRoot}; press Ctrl-C to stop`);
      // SIGINT is process-level; stopping twice is safe, so a second signal while a build is in flight still exits.
      const stop = (): void => {
        void watcher.stop();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      try {
        await watcher.closed;
      } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
      }
      return 0;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  if (options.command === "build") {
    // --out is resolved from the current working directory, not the site root.
    const out = resolve(options.out);
    try {
      // CI sets GITHUB_SHA; the flag wins over it. A preview with neither records no commit.
      const envCommit = process.env.GITHUB_SHA?.trim();
      const commit = options.commit ?? (envCommit === undefined || envCommit === "" ? undefined : envCommit);
      const result = await build({
        root,
        out,
        themeRoot,
        defaultLayout: DEFAULT_LAYOUT,
        cache: true,
        ...(options.workers === undefined ? {} : { workers: options.workers }),
        ...(options.updateUrls === true ? { updateUrls: true } : {}),
        ...(options.report === true ? { report: true } : {}),
        ...(options.diagnose === true ? { diagnose: true } : {}),
        ...(options.updateBlocks === true ? { updateBlocks: true } : {}),
        ...(asOf === undefined ? {} : { asOf }),
        ...(options.basePath === undefined ? {} : { basePath: options.basePath }),
        ...(options.baseline === undefined ? {} : { baseline: resolve(options.baseline) }),
        ...(options.previewCanonical === undefined
          ? {}
          : { preview: { canonicalBase: options.previewCanonical, ...(commit === undefined ? {} : { commit }) } }),
        ...(options.audience === undefined ? {} : { audience: options.audience }),
      });
      if (result.report !== undefined) write(result.report);
      const comparison: Diagnostic[] = [];
      if (options.diagnose === true) {
        const report = await buildReportOf({
          root,
          out,
          themeRoot,
          ...(asOf === undefined ? {} : { asOf }),
          ...(options.basePath === undefined ? {} : { base: options.basePath }),
        });
        await writeBuildReport(join(root, BUILD_REPORT_PATH), report);
        if (result.invalidation !== undefined) {
          await mkdir(join(root, ".mizzen"), { recursive: true });
          await writeFile(join(root, INVALIDATION_PLAN_PATH), serializeInvalidationPlan(result.invalidation));
        }
        if (result.stages !== undefined) {
          await mkdir(join(root, ".mizzen"), { recursive: true });
          await writeFile(join(root, BUILD_STAGES_PATH), serializeBuildStageReport(result.stages));
        }
        await mkdir(join(root, ".mizzen"), { recursive: true });
        await writeFile(join(root, CONTENT_MANIFEST_PATH), serializeContentManifest(result.contents));
        comparison.push(...(await recordProfile(root, result.profile, options.profileCorpus)));
        if (result.search !== undefined) {
          await writeFile(join(root, SEARCH_EFFICIENCY_PATH), serializeSearchEfficiencyReport(result.search));
        }      }
      const findings = [...result.diagnostics, ...comparison];
      if (findings.length > 0) printDiagnostics(findings, "text", log);
      return findings.some((d) => d.severity === "error") ? 1 : 0;
    } catch (err) {
      error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  const stagingParent = await mkdtemp(join(tmpdir(), "mizzen-check-"));
  const out = join(stagingParent, "out");
  try {
    const result = await build({
      root,
      out,
      themeRoot,
      defaultLayout: DEFAULT_LAYOUT,
      ...(options.workers === undefined ? {} : { workers: options.workers }),
      ...(asOf === undefined ? {} : { asOf }),
    });
    const diagnostics = [...result.diagnostics, ...(await staleDiagnostics(root)), ...(await docsSiteDiagnostics(root))];
    printDiagnostics(diagnostics, options.format, log);
    if (options.agents) {
      const report = readinessReport(await scanBuild(out));
      log(options.format === "json" ? formatReadinessJson(report).replace(/\n$/, "") : formatReadiness(report).replace(/\n$/, ""));
      if (report.status === "fail") return 1;
    }
    return diagnostics.some((d) => d.severity === "error") ? 1 : 0;
  } catch (err) {
    error(`${NAME}: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  } finally {
    await rm(stagingParent, { recursive: true, force: true });
  }
}
