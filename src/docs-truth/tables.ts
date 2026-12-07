/**
 * The version and theme-contract tables generated from code. Both are Markdown so the docs page shows them, and both
 * are delimited by a marker pair so `mizzen check site` and `scripts/docs-truth.ts` find them without parsing the whole
 * page.
 */
import { version } from "../index.ts";
import { CLIENT_CONTRACT_VERSION } from "../clients/version.ts";
import { THEME_CONTRACT_MAJOR, THEME_CONTRACT_MINOR, TOOL_CONTRACT_VERSION } from "../contracts/version.ts";
import type { DocsTruthTableId, DocsTruthThemeContractRow, DocsTruthVersionRow } from "../contracts/docs-truth.ts";
import { THEME_CONTRACT_HISTORY } from "./history.ts";

/** The table ids this version names, in the order a page should show them. */
export const DOCS_TRUTH_TABLE_IDS: readonly DocsTruthTableId[] = ["version", "theme-contract"];

/** Whether a marker names a table this version knows. */
export function isDocsTruthTableId(value: string): value is DocsTruthTableId {
  return (DOCS_TRUTH_TABLE_IDS as readonly string[]).includes(value);
}

/** The opening marker of a generated table. Everything between it and the closing marker is generated. */
export function docsTruthStart(id: DocsTruthTableId): string {
  return `<!-- docs-truth:${id}:start -->`;
}

/** The closing marker of a generated table. */
export function docsTruthEnd(id: DocsTruthTableId): string {
  return `<!-- docs-truth:${id}:end -->`;
}

/** The opening marker of any table, including one this version does not know. */
export const DOCS_TRUTH_START = /^<!--\s*docs-truth:([a-z][a-z-]*):start(?:\s[^>]*)?-->\s*$/;

/** The closing marker of any table, including one this version does not know. */
export const DOCS_TRUTH_END = /^<!--\s*docs-truth:([a-z][a-z-]*):end(?:\s[^>]*)?-->\s*$/;

/** The current version numbers, one row per contract a release note names. */
export function versionRows(): readonly DocsTruthVersionRow[] {
  return [
    {
      contract: "Theme contract",
      constant: "`THEME_CONTRACT_MAJOR`, `THEME_CONTRACT_MINOR`",
      version: `${THEME_CONTRACT_MAJOR}.${THEME_CONTRACT_MINOR}`,
    },
    { contract: "Tool module", constant: "`TOOL_CONTRACT_VERSION`", version: String(TOOL_CONTRACT_VERSION) },
    { contract: "Client adapter", constant: "`CLIENT_CONTRACT_VERSION`", version: String(CLIENT_CONTRACT_VERSION) },
    { contract: "Package", constant: "`version`", version },
  ];
}

/** The theme contract history as table rows, oldest first. */
export function themeContractRows(): readonly DocsTruthThemeContractRow[] {
  return THEME_CONTRACT_HISTORY.map((entry) => ({
    version: `${entry.major}.${entry.minor}`,
    release: entry.release,
    adds: entry.adds,
  }));
}

/** The cells of one row, in the column order the table declares. */
function cellsOf(id: DocsTruthTableId, row: DocsTruthVersionRow | DocsTruthThemeContractRow): readonly string[] {
  if (id === "version") {
    const named = row as DocsTruthVersionRow;
    return [named.contract, named.constant, named.version];
  }
  const contract = row as DocsTruthThemeContractRow;
  return [contract.version, contract.release, contract.adds];
}

/** The header of a table, in the order version 1 names it. */
export function headerOf(id: DocsTruthTableId): readonly string[] {
  return id === "version"
    ? ["Contract", "Constant", "Version"]
    : ["Contract version", "Mizzen release", "What it adds"];
}

/** The body rows of a table, in the order this build generates them. */
export function rowsOf(id: DocsTruthTableId): readonly (readonly string[])[] {
  const rows = id === "version" ? versionRows() : themeContractRows();
  return rows.map((row) => cellsOf(id, row));
}

/** The exact Markdown table this build generates for `id`, without its markers. */
export function renderDocsTruthTable(id: DocsTruthTableId): string {
  const lines = [headerOf(id), ["---", "---", "---"], ...rowsOf(id)];
  return lines.map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}
