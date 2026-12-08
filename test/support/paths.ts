/**
 * Shared paths for the test suite, so a test names a fixture once instead of rebuilding a relative URL by hand.
 *
 * A test reaches a fixture relative to this module rather than to the working directory a runner happens to use, and a
 * path is turned into a filesystem path with `fileURLToPath` instead of `URL.pathname`. `pathname` leaves
 * percent-encoding in place, so a checkout under a folder with a space or a non-ASCII character gives a path that does
 * not exist; `fileURLToPath` decodes it.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The package root, two folders above this module (`test/support/../..`). */
export const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

/** The checked-in repository fixtures under `fixtures/`, the shared corpus the whole suite reads. */
export const FIXTURES = fileURLToPath(new URL("../../fixtures/", import.meta.url));

/** The test-only fixtures under `test/fixtures/`, named by the test that reads them. */
export const TEST_FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

/** A path under the repository fixtures: `repoFixture("docs-site")` is the absolute `fixtures/docs-site`. */
export function repoFixture(...segments: string[]): string {
  return join(FIXTURES, ...segments);
}

/** A path under the test-only fixtures, absolute and decoded. */
export function testFixture(...segments: string[]): string {
  return join(TEST_FIXTURES, ...segments);
}

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
export function commit(root = PACKAGE): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}
