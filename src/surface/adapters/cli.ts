/**
 * Discover CLI commands and flags (#1339): reads the running CLI's shared registry and parser, records every command,
 * its subcommands, its arguments, and every option, and cross-checks the two. A command the registry lists but the
 * parser does not handle, and a flag the parser accepts but the registry does not describe, are findings, never
 * silently dropped items.
 *
 * Every item points at the registry line that writes its help, so a reader lands on the entry rather than the module's
 * first line. The registry is the single source of truth for help text, so a command or option cannot be registered
 * without being documented.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { relative, resolve } from "node:path";
import type { SourcePos } from "../../contracts/source.ts";
import type { SurfaceAdapterResult, SurfaceFinding, SurfaceItem } from "../../contracts/surface.ts";
import { CLI_COMMANDS, CLI_OPTIONS, cliCommandNames, renderUsage } from "../../cli/registry.ts";
import { parseArgs } from "../../cli/index.ts";
import { itemId, sortItems } from "../contract.ts";

/** What a CLI discovery needs. */
export interface DiscoverCommandsOptions {
  /** The parser module's file, for the accepted-flag list; defaults to this package's `src/cli/index.ts`, or `dist/cli/index.js` when installed. */
  readonly source?: string;
  /** The registry module's file, for help spans; defaults to `src/cli/registry.ts`, or `dist/cli/registry.js` when installed. */
  readonly registrySource?: string;
  /** The version the CLI ships in, so its items carry an introduction version. Default: none. */
  readonly version?: string;
}

/** The module that declares the parser surface. */
const CLI_TS = fileURLToPath(new URL("../../cli/index.ts", import.meta.url));

/** The module that declares the command and option registry. */
const REGISTRY_TS = fileURLToPath(new URL("../../cli/registry.ts", import.meta.url));

/** The package ships compiled output, so an installed copy has `index.js` where a checkout has `index.ts`. */
const CLI_SOURCE = existsSync(CLI_TS) ? CLI_TS : CLI_TS.replace(/\.ts$/, ".js");

/** The installed or checkout registry module. */
const REGISTRY_SOURCE = existsSync(REGISTRY_TS) ? REGISTRY_TS : REGISTRY_TS.replace(/\.ts$/, ".js");

/** The 1-based line of `needle` in `source`, or 1 when it does not appear. */
function lineOf(source: string, needle: string): number {
  const at = source.indexOf(needle);
  return at === -1 ? 1 : source.slice(0, at).split("\n").length;
}

/** A point span at a line of a file. */
function point(file: string, line: number): SourcePos {
  return { file, line, column: 1, endLine: line, endColumn: 1 };
}

/** The span of one line, from its first character to `text`'s length. */
function lineSpan(file: string, line: number, text: string): SourcePos {
  return { file, line, column: 1, endLine: line, endColumn: Math.max(1, text.trimEnd().length) };
}

/** The `--flag` literals the parser recognises, read from its source. */
function acceptedFlags(source: string): string[] {
  const flags = new Set<string>();
  for (const match of source.matchAll(/"(--[a-z][a-z0-9-]*)"/g)) flags.add(match[1]!);
  return [...flags].sort();
}

/** Every `--flag` the rendered help describes, in its command lines and Options block. */
function describedFlags(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(/(--[A-Za-z][\w-]*)/g)) names.add(match[1]!);
  return names;
}

/**
 * Reads the running CLI's commands, subcommands, arguments, and flags, and checks them against the registry and the
 * parser. Every item is derived from the registry's own definitions or the parser's source; nothing is invented.
 */
export async function discoverCommands(options: DiscoverCommandsOptions = {}): Promise<SurfaceAdapterResult> {
  const parserFile = options.source ?? CLI_SOURCE;
  const registryFile = options.registrySource ?? REGISTRY_SOURCE;
  const parserSource = await readFile(parserFile, "utf8");
  const registrySource = await readFile(registryFile, "utf8");
  // The span is the path a reader sees, never a machine-specific absolute path.
  const display = relative(process.cwd(), resolve(registryFile)).split("\\").join("/") || registryFile;
  const parserDisplay = relative(process.cwd(), resolve(parserFile)).split("\\").join("/") || parserFile;

  /** The registry line that writes `help`'s first line, which is the entry's span. */
  const helpLine = (help: string): number => lineOf(registrySource, JSON.stringify(help.split("\n")[0]!));

  const items: SurfaceItem[] = [];
  const findings: SurfaceFinding[] = [];
  const commands = cliCommandNames();
  const version = options.version === undefined ? {} : { version: { introduced: options.version } };

  for (const name of commands) {
    const first = CLI_COMMANDS.find((entry) => entry.command === name);
    items.push({
      id: itemId("command", name),
      area: "cli",
      kind: "command",
      name,
      // Every registered command is derived from the registry, so a help line always exists.
      source: lineSpan(display, helpLine(first!.help), first!.help),
      stability: "stable",
      signature: `mizzen ${name}`,
      ...version,
    });
  }

  for (const entry of CLI_COMMANDS) {
    const line = helpLine(entry.help);
    if (entry.phrase !== entry.command) {
      items.push({
        id: itemId("command", entry.phrase),
        area: "cli",
        kind: "command",
        name: entry.phrase.split(" ")[1]!,
        parent: itemId("command", entry.command),
        source: lineSpan(display, line, entry.help),
        stability: "stable",
        signature: `mizzen ${entry.phrase}`,
        ...version,
      });
    }
    for (const argument of entry.args) {
      items.push({
        id: itemId("argument", `${entry.phrase} ${argument}`),
        area: "cli",
        kind: "argument",
        name: argument,
        parent: itemId("command", entry.phrase),
        source: lineSpan(display, line, entry.help),
        stability: "stable",
        signature: `mizzen ${entry.phrase} ${argument}`,
        ...version,
      });
    }
  }

  for (const [index, name] of commands.entries()) {
    const parsed = parseArgs([name, "--help"]);
    if (!("help" in parsed)) {
      findings.push({
        code: "cli.unreachable-command",
        severity: "error",
        message: `\`mizzen ${name} --help\` is not handled by the parser.`,
        pos: point(display, helpLine(CLI_COMMANDS.find((entry) => entry.command === name)!.help) + index),
      });
    }
  }

  for (const option of CLI_OPTIONS) {
    for (const name of new Set(option.help.matchAll(/(--[A-Za-z][\w-]*)/g))) {
      items.push({
        id: itemId("flag", name[1]!),
        area: "cli",
        kind: "flag",
        name: name[1]!,
        source: lineSpan(display, helpLine(option.help), option.help),
        stability: "stable",
        ...version,
      });
    }
  }

  const described = describedFlags(renderUsage());
  for (const name of acceptedFlags(parserSource)) {
    if (name === "--help" || described.has(name)) continue;
    findings.push({
      code: "cli.undocumented-flag",
      severity: "warning",
      message: `The parser accepts \`${name}\`, which the help's Options block does not describe.`,
      pos: point(parserDisplay, lineOf(parserSource, `"${name}"`)),
    });
  }

  // A flag may be described once and recognised by several string literals; the item is the option, once.
  const unique = new Map<string, SurfaceItem>();
  for (const item of items) if (!unique.has(item.id)) unique.set(item.id, item);
  return { version: 1, area: "cli", items: sortItems([...unique.values()]), findings: sortFindings(findings) };
}

/** Orders findings by code then message, so two runs agree. */
function sortFindings(findings: readonly SurfaceFinding[]): SurfaceFinding[] {
  return [...findings].sort(
    (a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}
