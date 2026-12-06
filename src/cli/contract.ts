/**
 * The public CLI contract: the version this build publishes, and one definition for a command line or an option.
 *
 * These types are type-only plus two constants, so a consumer can read the CLI surface (`mizzen --help` and
 * `mizzen agent schema`) without importing the parser. The registry in `registry.ts` is the single instance of them.
 */

/** The contract version of the CLI surface this build publishes. Additive commands, options, and schema fields keep it; a change to an existing command's meaning, a diagnostic code, or a schema field bumps it. */
export const CLI_CONTRACT_VERSION = 1;

/** The command name on the PATH. */
export const CLI_NAME = "mizzen";

/** One command line the help prints, in the order it prints it. A phrase may name a subcommand, such as `data extract`. */
export interface CliCommandDefinition {
  /** The words before the first argument, such as `build` or `data extract`. */
  readonly phrase: string;
  /** The top-level command, which is the phrase's first word. */
  readonly command: string;
  /** The argument tokens, such as `[dir]` or `<id>`, in order. */
  readonly args: readonly string[];
  /** One sentence a client can show, derived from the help line. */
  readonly summary: string;
  /** The exact help block, one or more lines, with no trailing newline. */
  readonly help: string;
}

/** One documented option line. A flag may appear more than once with different meanings, so entries are not unique by name. */
export interface CliOptionDefinition {
  /** The flag token, such as `--out`. */
  readonly flags: string;
  /** The exact help block, one or more lines, with no trailing newline. */
  readonly help: string;
}
