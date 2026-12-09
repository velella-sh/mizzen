/** `mizzen mcp`: serve one site to an AI client over MCP on stdio, print the client's configuration for it, or print a session benchmark. */
import { fileURLToPath } from "node:url";
import type { AccessPolicy } from "../contracts/permissions.ts";
import { clientConfig, clientReport, CLIENTS, isClient, type Client } from "../clients/index.ts";
import { runSessionBenchmark } from "../mcp/benchmark.ts";
import { createServer } from "../mcp/server.ts";
import { resolveTransport, startHttp, type TransportOptions } from "../mcp/transport.ts";
import { loadTools } from "../mcp/registry.ts";
import { declaresCollections, SiteState } from "../mcp/site.ts";
import { formatSessionBenchmark, serializeSessionBenchmarkReport } from "../runtime/session-benchmark.ts";

export { CLIENTS, clientConfig, isClient, type Client };

/** The folder the tools are loaded from. */
const TOOLS_DIR = fileURLToPath(new URL("../mcp/tools/", import.meta.url));

export interface McpOptions {
  readonly root: string;
  readonly themeRoot: string;
  readonly allowEdits: boolean;
  readonly version: string;
  readonly defaultLayout?: string;
  /** The access policy every tool call is held to; absent means public read only. */
  readonly access?: AccessPolicy;
  /** Where to listen: absent keeps stdio, a bind address asks for HTTP. */
  readonly transport?: TransportOptions;
  /** For `--benchmark`: how many times the startup and snapshot cases run. */
  readonly runs?: number;
}

/** The parsed arguments of `mizzen mcp`, before the theme and site are resolved. */
export type McpOpts = {
  readonly command: "mcp";
  readonly root: string;
  readonly theme?: string;
  readonly allowEdits: boolean;
  readonly printConfig?: string;
  readonly policy?: string;
  readonly bind?: string;
  readonly port?: number;
  readonly credentials?: string;
  readonly benchmark?: boolean;
  readonly runs?: number;
};

/** What {@link parseMcpArgs} returns: the options, a usage error, or a help request. */
export type McpParseResult =
  | { readonly options: McpOpts }
  | { readonly error: string }
  | { readonly help: true };

/**
 * Parses `mcp [dir] [--theme <dir>] [--allow-edits] [--print-config <client>] [--bind <host>] [--port <n>]
 * [--benchmark] [--runs <n>]`.
 */
export function parseMcpArgs(args: readonly string[]): McpParseResult {
  let root: string | undefined;
  let theme: string | undefined;
  let allowEdits = false;
  let printConfig: string | undefined;
  let policy: string | undefined;
  let bind: string | undefined;
  let port: number | undefined;
  let credentials: string | undefined;
  let benchmark = false;
  let runs: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--allow-edits") allowEdits = true;
    else if (arg === "--benchmark") benchmark = true;
    else if (arg === "--bind" || arg === "--port" || arg === "--credentials" || arg === "--runs") {
      const next = args[++i];
      if (next === undefined || next.startsWith("-")) return { error: `${arg} needs a value` };
      if (arg === "--bind") bind = next;
      else if (arg === "--credentials") credentials = next;
      else if (arg === "--runs") {
        const parsed = Number(next);
        if (!Number.isInteger(parsed) || parsed < 1) return { error: `--runs must be a whole number of at least 1, not ${next}` };
        runs = parsed;
      } else {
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
  if (runs !== undefined && !benchmark) return { error: "--runs needs --benchmark" };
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
      ...(benchmark ? { benchmark: true } : {}),
      ...(runs === undefined ? {} : { runs }),
    },
  };
}

/**
 * Runs the session benchmark and writes its versioned report to `write` (stdout); a human line goes to `log` (stderr).
 * It serves nothing and reads no stdin. The site is copied, so the snapshot case never writes into it.
 */
export async function benchmarkMcp(
  options: McpOptions,
  log: (message: string) => void,
  write: (text: string) => void,
): Promise<number> {
  const report = await runSessionBenchmark({
    root: options.root,
    themeRoot: options.themeRoot,
    toolsDir: TOOLS_DIR,
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
    ...(options.runs === undefined ? {} : { runs: options.runs }),
  });
  write(serializeSessionBenchmarkReport(report));
  log(formatSessionBenchmark(report).trimEnd());
  return 0;
}

/** Serves the site on stdin and stdout until stdin ends. Logs go to `log` (stderr), never to stdout. */
export async function serveMcp(options: McpOptions, log: (message: string) => void): Promise<number> {
  const collections = declaresCollections(options.root);
  const registry = await loadTools(TOOLS_DIR, { allowEdits: options.allowEdits, collections });
  const site = await SiteState.open({
    root: options.root,
    themeRoot: options.themeRoot,
    ...(options.defaultLayout === undefined ? {} : { defaultLayout: options.defaultLayout }),
    ...(options.access === undefined ? {} : { access: options.access }),
  });
  try {
    const transport = resolveTransport(options.transport ?? {});
    log(`mizzen mcp: serving ${registry.tools.length} tools${options.allowEdits ? " (edits allowed)" : " (read-only)"}`);
    const server = createServer({
      site,
      registry,
      info: { name: "mizzen", version: options.version },
      log,
      onClient: (profile) => log(`mizzen mcp: ${clientReport(profile)}`),
      ...(options.transport?.verifyCredential === undefined ? {} : { verifyCredential: options.transport.verifyCredential }),
    });
    if (transport.kind === "stdio") {
      await server.serve(process.stdin, process.stdout);
      return 0;
    }
    const handle = await startHttp(server, transport);
    log(`mizzen mcp: listening on ${handle.url} (${transport.kind === "remote" ? "remote, credential required" : "loopback only"})`);
    try {
      await new Promise<void>((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
    } finally {
      await handle.close();
    }
    return 0;
  } finally {
    await site.close();
  }
}
