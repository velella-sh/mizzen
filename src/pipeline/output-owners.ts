/**
 * Tracks which output produced each file across the plugin `outputs` hooks (#2701): hooks receive cloned file arrays, so
 * identity is kept by path as a fallback, with a content match for a file a hook renamed.
 */
import { createHash } from "node:crypto";
import type { OutputFile } from "../contracts/output.ts";

function contentKey(contents: string | Uint8Array): string {
  return createHash("sha256").update(contents).digest("hex");
}

/** The owner names of the files an output stage produced, resolved for the files after the outputs hooks ran. */
export class OutputOwners {
  readonly #byFile = new Map<OutputFile, string>();
  readonly #byPath = new Map<string, string[]>();
  readonly #files: OutputFile[] = [];

  /** Records that `owner` produced `file`. */
  add(file: OutputFile, owner: string): void {
    this.#byFile.set(file, owner);
    this.#files.push(file);
    const owners = this.#byPath.get(file.path) ?? [];
    owners.push(owner);
    this.#byPath.set(file.path, owners);
  }

  /** Resolves the owner of every returned file, including cloned files and files a hook renamed by content. */
  resolve(returned: readonly OutputFile[]): Map<OutputFile, string> {
    const resolved = new Map<OutputFile, string>();
    const used = new Map<string, number>();
    const present = new Set(returned.map((file) => file.path));
    let lost: Map<string, string[]> | undefined;
    for (const file of returned) {
      let owner = this.#byFile.get(file);
      if (owner === undefined) {
        const owners = this.#byPath.get(file.path);
        const index = used.get(file.path) ?? 0;
        if (owners !== undefined && index < owners.length) {
          owner = owners[index];
          used.set(file.path, index + 1);
        }
      }
      if (owner === undefined) {
        lost ??= this.#lostOwners(present);
        const owners = lost.get(contentKey(file.contents));
        if (owners !== undefined && owners.length > 0) owner = owners.shift();
      }
      if (owner !== undefined) resolved.set(file, owner);
    }
    return resolved;
  }

  #lostOwners(present: ReadonlySet<string>): Map<string, string[]> {
    const lost = new Map<string, string[]>();
    for (const file of this.#files) {
      if (present.has(file.path)) continue;
      const owner = this.#byFile.get(file);
      if (owner === undefined) continue;
      const key = contentKey(file.contents);
      const owners = lost.get(key) ?? [];
      owners.push(owner);
      lost.set(key, owners);
    }
    return lost;
  }

  /** Releases the tracking maps after the output files are validated. */
  clear(): void {
    this.#byFile.clear();
    this.#byPath.clear();
    this.#files.length = 0;
  }
}
