import { execFileSync } from "node:child_process";

const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

function gitText(root: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: GIT_MAX_OUTPUT_BYTES,
      timeout: GIT_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}

function gitPaths(root: string, args: readonly string[]): Set<string> {
  const text = gitText(root, args);
  const paths = new Set<string>();
  if (text === undefined) return paths;
  for (const part of text.split("\0")) {
    const path = part.replace(/^\r?\n/, "");
    if (path !== "") paths.add(path);
  }
  return paths;
}

/** A merge commit read from the whole-root history, with its parents in order. */
export interface MergeCommit {
  readonly commit: string;
  readonly parents: readonly string[];
}

/**
 * Root-relative paths whose last-commit date cannot be read from one whole-root log because a merge simplified
 * history to one parent while the other parent changed the path. Those paths are resolved with `git log -1 -- path`.
 */
export function ambiguousMergePaths(root: string, merges: readonly MergeCommit[]): ReadonlySet<string> {
  const result = new Set<string>();
  if (merges.length === 0) return result;

  for (const { commit, parents } of merges) {
    if (commit === "" || parents.length < 2) continue;

    const mergeDiffs = parents.map((parent) =>
      gitPaths(root, ["diff", "--relative", "--no-renames", "--name-only", "-z", commit, parent]),
    );
    const hasTreateSame = mergeDiffs.some((diff, index) =>
      [...diff].some((path) => mergeDiffs.some((other, otherIndex) => otherIndex !== index && !other.has(path))),
    );
    if (!hasTreateSame) continue;

    const baseText = gitText(
      root,
      parents.length > 2 ? ["merge-base", "--octopus", ...parents] : ["merge-base", ...parents],
    );
    const base = baseText?.trim().split(/\r?\n/)[0]?.trim() ?? "";
    if (base === "") continue;
    const sideDiffs = parents.map((parent) =>
      gitPaths(root, ["diff", "--relative", "--no-renames", "--name-only", "-z", base, parent]),
    );

    for (let index = 0; index < parents.length; index += 1) {
      const differs = mergeDiffs[index]!;
      const changedOnSide = sideDiffs[index]!;
      if (differs.size === 0 || changedOnSide.size === 0) continue;
      for (const path of differs) {
        if (!changedOnSide.has(path)) continue;
        for (let other = 0; other < parents.length; other += 1) {
          if (other !== index && !mergeDiffs[other]!.has(path)) {
            result.add(path);
            break;
          }
        }
      }
    }
  }
  return result;
}
