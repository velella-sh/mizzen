/**
 * #2086 and #2087: the CLI surface is one shared registry. `mizzen --help` renders from it, `mizzen agent schema cli`
 * prints it, and the parser gates unknown commands on it, so help text, the schema document, and parser behavior
 * cannot drift. The help bytes are pinned against a checked-in fixture, and an unknown command or option is refused
 * with a stable exit code and a message that names the input.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { main, parseArgs, usage } from "../src/cli/index.ts";
import {
  CLI_COMMANDS,
  CLI_CONTRACT_VERSION,
  CLI_OPTIONS,
  cliCommandNames,
  renderUsage,
} from "../src/cli/registry.ts";
import { cliOptionFlags, cliSchemaDocument } from "../src/cli/schema.ts";

const HELP_FIXTURE = readFileSync(new URL("./fixtures/cli-foundation/help.txt", import.meta.url), "utf8").replace(/\n$/, "");

function capture() {
  const writes: string[] = [];
  const errors: string[] = [];
  const logs: string[] = [];
  return {
    writes,
    errors,
    logs,
    io: {
      write: (text: string) => {
        writes.push(text);
      },
      error: (message: string) => {
        errors.push(message);
      },
      log: (message: string) => {
        logs.push(message);
      },
    },
  };
}

function document(writes: readonly string[]): Record<string, any> {
  return JSON.parse(writes.join("")) as Record<string, any>;
}

test("the help renders byte for byte from the checked-in fixture", () => {
  assert.equal(usage, renderUsage());
  assert.equal(usage, HELP_FIXTURE);
});

test("every command the help lists is registered, dispatched, and named once at the top level", () => {
  // A command line begins at column 3 with a lowercase word; a wrapped description begins with more spaces.
  const listed = usage
    .split("\n")
    .filter((line) => /^ {2}[a-z]/.test(line))
    .map((line) => line.trim().split(/\s+/)[0]!);
  assert.deepEqual([...new Set(listed)], [...cliCommandNames()]);
  for (const name of cliCommandNames()) {
    assert.ok(usage.includes(`\n  ${name} `), `the help lists \`mizzen ${name}\``);
    assert.deepEqual(parseArgs([name, "--help"]), { help: true }, `\`mizzen ${name} --help\` is handled`);
  }
});

test("every command line's phrase starts with its command, and its arguments are bracketed", () => {
  for (const entry of CLI_COMMANDS) {
    assert.equal(entry.phrase.split(" ")[0], entry.command, entry.phrase);
    for (const argument of entry.args) assert.match(argument, /^[[<].*[\]>]$/, `${entry.phrase} argument ${argument}`);
    assert.ok(entry.summary.length > 0, `${entry.phrase} has a summary`);
    assert.ok(entry.help.startsWith(`  ${entry.phrase}`), `${entry.phrase} help starts with its phrase`);
  }
});

test("every documented option line names a flag and starts with it", () => {
  const documented = new Set(cliOptionFlags());
  for (const entry of CLI_OPTIONS) {
    assert.match(entry.flags, /^--[A-Za-z][\w-]*$/, entry.flags);
    assert.ok(documented.has(entry.flags), `${entry.flags} is in the rendered help`);
    assert.ok(entry.help.startsWith(`  ${entry.flags}`), `${entry.flags} help starts with the flag`);
  }
});

test("agent schema cli prints the same registry as the help, versioned and deterministic", async () => {
  const first = capture();
  assert.equal(await main(["agent", "schema", "cli"], first.io), 0, first.errors.join("\n"));
  assert.deepEqual(first.errors, []);
  const doc = document(first.writes);
  assert.equal(doc.ok, true);
  assert.equal(doc.command, "agent.schema");
  assert.equal(doc.version, CLI_CONTRACT_VERSION);
  assert.equal(typeof doc.package, "string");
  assert.deepEqual(doc.commands.map((entry: { phrase: string }) => entry.phrase), CLI_COMMANDS.map((entry) => entry.phrase));
  assert.deepEqual(doc.options, CLI_OPTIONS.map((entry) => entry.flags));

  // A second run over the same build writes the same bytes; no clock, network, or unordered map is read.
  const second = capture();
  assert.equal(await main(["agent", "schema", "cli"], second.io), 0);
  assert.equal(JSON.stringify(document(second.writes)), JSON.stringify(doc));
});

test("the schema document is the registry and names the installed package", () => {
  assert.deepEqual(cliSchemaDocument("9.9.9"), {
    version: CLI_CONTRACT_VERSION,
    package: "9.9.9",
    commands: CLI_COMMANDS.map((entry) => ({
      phrase: entry.phrase,
      command: entry.command,
      args: entry.args,
      summary: entry.summary,
    })),
    options: CLI_OPTIONS.map((entry) => entry.flags),
  });
});

test("an unknown command is refused with exit 2 and the help", async () => {
  const c = capture();
  assert.equal(await main(["nope"], c.io), 2);
  assert.equal(c.logs.length, 0);
  assert.match(c.errors.join("\n"), /unknown command: nope/);
  assert.ok(c.errors.join("\n").includes(usage.split("\n")[0]!));
});

test("an unknown option is refused with exit 2 and names the option", async () => {
  const c = capture();
  assert.equal(await main(["build", "--nope"], c.io), 2);
  assert.match(c.errors.join("\n"), /unknown option: --nope/);
});

test("an unknown schema name is refused with exit 2 and a stable code", async () => {
  const c = capture();
  assert.equal(await main(["agent", "schema", "cli.nope"], c.io), 2);
  const failure = document(c.writes);
  assert.equal(failure.ok, false);
  assert.equal(failure.problems[0].code, "agent.schema-unknown");
  assert.match(c.errors.join("\n"), /agent\.schema-unknown/);
});
