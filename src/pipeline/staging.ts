/**
 * Final staging-record helpers (#2700): the build hash and the content hashes are computed from the selective writer's
 * in-memory records instead of rereading every finished file from disk.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildHashOf, isIdentityFile, MANIFEST_PATH } from "../outputs/build-hash.ts";
import type { SelectiveWriter } from "./writes.ts";

/**
 * Updates the staged manifest with the build hash, using the writer's already-computed file hashes. Returns the hash,
 * or `undefined` when the build wrote no manifest (a custom outputs folder, or the manifest output switched off).
 */
export async function recordStagedBuildHash(
  staging: string,
  writer: SelectiveWriter,
  asOf?: string,
): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(join(staging, MANIFEST_PATH), "utf8");
  } catch {
    return undefined;
  }
  const files: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const file of writer.entries()) if (isIdentityFile(file.path)) files[file.path] = file.sha256;
  const record = { hash: buildHashOf(files, asOf), files };
  const manifest = JSON.parse(text) as Record<string, unknown>;
  manifest.build = record;
  await writer.put(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  return record.hash;
}
