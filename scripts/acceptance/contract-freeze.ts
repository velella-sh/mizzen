/**
 * The `acc-0214-contract-freeze` acceptance case (#2267): the epic's public entry point, `mizzen agent schema`, run
 * twice from the installed tarball. The command list names both frozen surfaces; `agent schema contract` prints the
 * same seven contracts, at the same versions, as the checked-in freeze; `agent schema cli` prints the whole command
 * surface; and an unknown name and two names keep their stable codes and positions on both runs. The scenario returns
 * one line a verified-change test matches, and that test records the test identifier, the commit, and the tarball
 * SHA-256.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ContractFreeze } from "../../src/contracts/contract-freeze.ts";
import { version } from "../../src/index.ts";
import type { CaseContext } from "./cases.ts";

type Document = Record<string, any>;

const FREEZE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../test/fixtures/verified-change/contract-freeze/contract-0.2.13.json", import.meta.url)), "utf8"),
) as ContractFreeze;

function json(text: string): Document {
  return JSON.parse(text) as Document;
}

export function acceptContractFreeze({ mizzen }: CaseContext): string {
  const list = mizzen(["agent", "schema", "--format", "json"], ".");
  const listAgain = mizzen(["agent", "schema", "--format", "json"], ".");
  assert.equal(list.status, 0, list.stderr || list.stdout);
  assert.equal(list.stdout, listAgain.stdout, "the command list is deterministic");
  const names = (json(list.stdout).commands as Document[]).map((command) => command.name as string);
  assert.ok(names.includes("cli"), "the whole command surface is listed");
  assert.ok(names.includes("contract"), "the frozen contracts are listed");

  const contract = mizzen(["agent", "schema", "contract", "--format", "json"], ".");
  const contractAgain = mizzen(["agent", "schema", "contract", "--format", "json"], ".");
  assert.equal(contract.status, 0, contract.stderr || contract.stdout);
  assert.equal(contract.stdout, contractAgain.stdout, "the frozen contracts are deterministic");
  const document = json(contract.stdout);
  assert.equal(document.package, version, "the installed package reports the release under test");
  assert.deepEqual(
    document.contracts,
    FREEZE.entries.map((entry) => ({ surface: entry.surface, id: entry.id, version: entry.version })),
    "the installed contracts are the checked-in freeze",
  );

  const cli = mizzen(["agent", "schema", "cli", "--format", "json"], ".");
  const cliAgain = mizzen(["agent", "schema", "cli", "--format", "json"], ".");
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  assert.equal(cli.stdout, cliAgain.stdout, "the command surface is deterministic");
  const surface = json(cli.stdout);
  assert.equal(surface.version, 1);
  assert.ok((surface.commands as Document[]).length > 0);
  assert.ok((surface.options as string[]).length > 0);

  const unknown = mizzen(["agent", "schema", "agent.nope", "--format", "json"], ".");
  const unknownAgain = mizzen(["agent", "schema", "agent.nope", "--format", "json"], ".");
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, unknownAgain.stdout, "an unknown name fails the same way twice");
  assert.deepEqual((json(unknown.stdout).problems as Document[]).map((problem) => [problem.path, problem.code]), [["/name", "agent.schema-unknown"]]);
  assert.match(unknown.stderr, /agent\.schema-unknown/);

  const tooMany = mizzen(["agent", "schema", "cli", "contract", "--format", "json"], ".");
  assert.equal(tooMany.status, 2);
  assert.deepEqual((json(tooMany.stdout).problems as Document[]).map((problem) => [problem.path, problem.code]), [["", "agent.usage"]]);

  return `public contracts frozen from the installed package: ${(document.contracts as Document[]).length} contracts read twice, agent schema lists ${names.length} commands, and both refusals keep their stable codes`;
}
