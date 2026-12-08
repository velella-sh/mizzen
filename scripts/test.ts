/**
 * `npm test`: the public entry point that splits the suite into the unit, contract, and package tiers, runs each tier,
 * and writes the versioned `TestSuiteReport` to `.mizzen/test-suites.json`.
 *
 * The work lives in `src/testing/run.ts`, which the compiled package also runs, so the split a contributor runs locally
 * and the split the installed-package case runs are one implementation. This wrapper fixes the package root and passes
 * the arguments on.
 *
 * Usage:
 *   node scripts/test.ts                 # every tier, one report
 *   node scripts/test.ts unit contract   # only the named tiers
 *   node scripts/test.ts --json          # print the report instead of the human summary
 *   node scripts/test.ts --list          # print each test file's tier, one per line
 */
import { fileURLToPath } from "node:url";
import { runCli } from "../src/testing/run.ts";

process.exitCode = runCli(process.argv.slice(2), fileURLToPath(new URL("..", import.meta.url)));
