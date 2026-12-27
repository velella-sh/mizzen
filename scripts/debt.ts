/**
 * `node scripts/debt.ts`: check the checked-in debt ledger against every `shortcut:` marker in the repository.
 *
 * Each problem prints as `code path:line:column message` and the process exits 1, so a hidden shortcut or a scheduled
 * entry whose marker moved fails before it becomes invisible debt.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectShortcutMarkers, parseDebtLedger, reviewDebt } from "../src/gates/debt.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LEDGER = resolve(process.argv[2] ?? join(ROOT, "test/fixtures/verified-change/debt-closure/ledger-0.2.14.json"));

const parsed = parseDebtLedger(JSON.parse(readFileSync(LEDGER, "utf8")) as unknown);
if (parsed.ledger === undefined) {
  for (const found of parsed.problems) console.error(`${found.code} ${found.path} ${found.message}`);
  process.exit(1);
}
const report = reviewDebt(parsed.ledger, collectShortcutMarkers(ROOT, parsed.ledger.scope));
for (const found of report.problems) {
  console.error(`${found.code} ${found.path}:${found.line ?? 1}:${found.column ?? 1} ${found.message}`);
}
console.log(`${report.entries.length} debts reviewed, outcome ${report.outcome}, ${report.problems.length} problems`);
if (report.outcome !== "closed") process.exitCode = 1;
