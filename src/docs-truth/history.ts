/**
 * The theme contract history, oldest first, ending at the version this build ships. The generated theme-contract table
 * on `site/theme-contract.md` is rendered from this array, and `mizzen check site` fails when the page disagrees, so a
 * release that raises `THEME_CONTRACT_MINOR` must add its row here in the same change.
 */
import { THEME_CONTRACT_MAJOR, THEME_CONTRACT_MINOR } from "../contracts/version.ts";

/** One released theme contract version: what it is, which release first shipped it, and what it added. */
export interface ThemeContractRelease {
  readonly major: number;
  readonly minor: number;
  /** The Mizzen release that first shipped this contract version. */
  readonly release: string;
  /** What the version added, in one sentence a reader can act on. */
  readonly adds: string;
}

export const THEME_CONTRACT_HISTORY: readonly ThemeContractRelease[] = [
  { major: 1, minor: 0, release: "0.2.7", adds: "The first numbered theme surface." },
  { major: 1, minor: 1, release: "0.2.8", adds: "The tool island description for layouts, the page table-of-contents range, and the social image template. Additive." },
  { major: 1, minor: 2, release: "0.2.9", adds: "Page visibility and the site access state. Additive." },
  { major: 1, minor: 3, release: "0.2.9", adds: "The ask render props. Additive." },
  { major: 1, minor: 4, release: "0.2.9", adds: "The API playground and example data. Additive." },
  { major: 1, minor: 5, release: "0.2.9", adds: "The deploy manifest, adapter, receipt, and preview comment types. Additive." },
  { major: 1, minor: 6, release: "0.2.9", adds: "The interactive example payload on a page. Additive." },
  { major: 1, minor: 7, release: "0.2.9", adds: "The editorial state on a page, the editorial queue entry, and the withheld page on the site. Additive." },
  { major: 1, minor: 8, release: "0.2.9", adds: "The offline export document, PDF, and receipt records. Additive." },
  { major: 1, minor: 9, release: "0.2.9", adds: "Optional source hash and translation review metadata on pages. Additive." },
  { major: 1, minor: 10, release: "0.2.9", adds: "The `rustdoc` API reference format and the reference baseline on the site config. Additive." },
  { major: 1, minor: 11, release: "0.2.9", adds: "The `javadoc` API reference format on the site config. Additive." },
  { major: 1, minor: 12, release: "0.2.9", adds: "The `asyncapi` and `typedoc` API reference formats on the site config. Additive." },
  { major: 1, minor: 13, release: "0.2.15", adds: "Optional rendered HTML hashes on the build context an output can reuse. Additive." },
  { major: 1, minor: 14, release: "0.2.15", adds: "The optional `parallel` flag on outputs for the bounded output worker pool. Additive." },
];

/** The contract version this build ships, as the history's last row. */
export const CURRENT_THEME_CONTRACT = {
  major: THEME_CONTRACT_MAJOR,
  minor: THEME_CONTRACT_MINOR,
} as const;
