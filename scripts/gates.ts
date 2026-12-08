/**
 * `npm run gates`: the public entry point that runs the four maintainability gates over this package and writes the
 * versioned `MaintainabilityReport`.
 *
 * The work lives in `src/gates/run.ts`, which the compiled package also runs at `dist/gates/run.js`, so the check a
 * contributor runs locally and the check the installed-package case runs are one implementation. This wrapper fixes the
 * package root and passes the arguments on.
 *
 * Usage:
 *   node scripts/gates.ts                 # every gate but coverage
 *   node scripts/gates.ts --coverage coverage/lcov.info   # every gate, coverage from an lcov report
 *   node scripts/gates.ts --write coverage/maintainability.json --summary "$GITHUB_STEP_SUMMARY"
 *   node scripts/gates.ts --json          # print the report instead of the human summary
 */
import { fileURLToPath } from "node:url";
import { runCli } from "../src/gates/run.ts";

process.exitCode = runCli(process.argv.slice(2), fileURLToPath(new URL("..", import.meta.url)));
