/** Output-folder helpers of the build: checking whether a folder exists, swapping staging in, and guarding `out`. */
import { access, rename, rm } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}


/**
 * Puts `staging` in place of `out`. The old folder is moved aside first and removed only once the new one is in
 * place, so a failed swap puts the old site back.
 */
export async function commit(staging: string, out: string): Promise<void> {
  const replaced = `${staging}-replaced`;
  const hadOld = await exists(out);
  if (hadOld) await rename(out, replaced);
  try {
    await rename(staging, out);
  } catch (err) {
    if (hadOld) await rename(replaced, out);
    throw err;
  }
  if (hadOld) await rm(replaced, { recursive: true, force: true });
}

/** Fails when `out` is the source folder or sits inside it under a name discovery would not skip. */
export function assertOutOutsideSource(sourceDir: string, out: string): void {
  const rel = relative(sourceDir, out);
  const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  if (inside && (rel === "" || !/^[_.]/.test(rel.split(sep)[0] ?? ""))) {
    throw new TypeError(
      `build: the output folder "${out}" is inside the source folder "${sourceDir}"; name it with a leading "_" (such as _site) or put it outside.`,
    );
  }
}
