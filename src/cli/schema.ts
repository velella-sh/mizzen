/**
 * The machine-readable form of the CLI surface: every `--flag` the help documents, and the versioned schema document
 * `mizzen agent schema cli` prints. It is derived from the same registry the help renders from, so a client reads the
 * commands, their arguments, and the options without parsing help text, and the document cannot name a command the
 * binary does not dispatch.
 *
 * These functions live apart from the registry so `src/cli/registry.ts` stays the tables and the help renderer.
 */
import { CLI_COMMANDS, CLI_CONTRACT_VERSION, CLI_OPTIONS, renderUsage } from "./registry.ts";

/** Every `--flag` the help documents, in order and without duplicates. */
export function cliOptionFlags(): readonly string[] {
  const seen = new Set<string>();
  for (const match of renderUsage().matchAll(/(--[A-Za-z][\w-]*)/g)) seen.add(match[1]!);
  return [...seen];
}

/** The versioned schema of the whole CLI surface, generated from the same registry that renders the help. */
export function cliSchemaDocument(packageVersion: string): Record<string, unknown> {
  return {
    version: CLI_CONTRACT_VERSION,
    package: packageVersion,
    commands: CLI_COMMANDS.map((entry) => ({
      phrase: entry.phrase,
      command: entry.command,
      args: entry.args,
      summary: entry.summary,
    })),
    options: CLI_OPTIONS.map((entry) => entry.flags),
  };
}
