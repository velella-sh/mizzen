import { readGraphql } from "../../api-reference/graphql.ts";
import type { SurfaceAdapterResult, SurfaceItem } from "../../contracts/surface.ts";
import { sortItems } from "../contract.ts";

/** Discovers GraphQL types, root operations, fields, and enum values for `mizzen surface`. */
export async function discoverGraphql(root: string, file: string): Promise<SurfaceAdapterResult> {
  const { snapshot, diagnostics } = await readGraphql(root, file);
  const items: SurfaceItem[] = (snapshot?.items ?? []).map((item) => ({
    id: item.id,
    area: "api",
    kind: "symbol",
    name: item.name,
    source: item.source,
    signature: item.signature,
    stability: item.deprecated ? "deprecated" : "stable",
    ...(item.parent === undefined ? {} : { parent: item.parent }),
  }));
  return {
    version: 1,
    area: "api",
    items: sortItems(items),
    findings: diagnostics.map(({ id, severity, message, pos }) => ({ code: id, severity, message, ...(pos === undefined ? {} : { pos }) })),
  };
}
