/**
 * The migration assurance of one `mizsen import` run: what the source project offered, what the generated project
 * answers, and whether the migration kept the four promises the Lossless Upgrades and Migrations contract names.
 *
 * The source side is built from the mapping and the accuracy report the shared pipeline already computed — never from a
 * second read of the source — so an assurance run and the preview can never disagree about what a migration carries. A
 * content page the importer could not place keeps a `source:<path>` address on the source side and is absent from the
 * generated side, so a dropped page is a lost address rather than an invisible one. A page carried approximately is the
 * same address with another content digest, so it is a changed one.
 */
import type { MigrationAssurance } from "../contracts/migration-assurance.ts";
import type { AccuracyReport } from "../import/accuracy.ts";
import type { ImportMapping } from "../import/mapping.ts";
import { assuranceOf, hashOfText, surfaceOf } from "./assurance.ts";

/** The statuses from most to least faithful, so the worst of a page's blocks names the page. */
const FAITHFULNESS = ["full", "approximate", "manual"] as const;

/** How faithful one block's status is, as an index into `FAITHFULNESS`. */
function rankOf(status: string): number {
  const index = FAITHFULNESS.indexOf(status as (typeof FAITHFULNESS)[number]);
  return index === -1 ? 0 : index;
}

/** The page's status: the worst of its blocks, or `manual` when it has no destination. */
function pageStatus(mapping: ImportMapping, accuracy: AccuracyReport): string {
  if (mapping.destination === undefined) return "manual";
  const file = accuracy.files.find((entry) => entry.source === mapping.source);
  if (file === undefined) return "full";
  let status: string = "full";
  for (const block of file.blocks) {
    if (rankOf(block.status) > rankOf(status)) status = block.status;
  }
  return status;
}

/** The digest of one page's fidelity: the promise is `full`, so any other status changes the content. */
function fidelityDigest(status: string): string {
  return hashOfText(`mizzen-migration:${status}`);
}

/**
 * Builds the assurance of one import. `before` is every content page the source offered, each at the address the
 * mapping chose, with the promise of full fidelity; `after` is every content page the generated project answers, at the
 * same address, with the fidelity the accuracy report measured. A page with no destination appears only before, so its
 * address and content are both lost. `redirects` are the rules the generated config declares.
 */
export function assureImport(
  mappings: readonly ImportMapping[],
  accuracy: AccuracyReport,
  redirects: readonly string[] = [],
): MigrationAssurance {
  const beforeUrls: string[] = [];
  const afterUrls: string[] = [];
  const beforeHashes: Record<string, string> = {};
  const afterHashes: Record<string, string> = {};
  for (const mapping of mappings) {
    if (mapping.kind !== "content") continue;
    const address = mapping.destination === undefined || mapping.url === undefined ? `source:${mapping.source}` : mapping.url;
    if (!(address in beforeHashes)) beforeUrls.push(address);
    beforeHashes[address] = fidelityDigest("full");
    if (mapping.destination === undefined || mapping.url === undefined) continue;
    if (!(address in afterHashes)) afterUrls.push(address);
    afterHashes[address] = fidelityDigest(pageStatus(mapping, accuracy));
  }
  return assuranceOf({
    source: "import",
    before: surfaceOf({ label: "source", urls: beforeUrls, hashes: beforeHashes, redirects: [] }),
    after: surfaceOf({ label: "generated", urls: afterUrls, hashes: afterHashes, redirects: [...redirects].sort() }),
  });
}
