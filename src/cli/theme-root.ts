/**
 * Finding the theme a build should render with: `--theme`, then `theme.name` in the site config (a path or a package),
 * then the `lateen` checkout beside this package in a development tree.
 *
 * It lives apart from the parser so `src/cli/index.ts` stays the dispatcher and the theme lookup is one module a build,
 * a preview, or an author command can read on its own.
 */
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config/load.ts";

/** True when `path` exists and is readable. */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Resolves a theme package name from `from` (a folder that may hold node_modules). */
function resolvePackage(name: string, from: string): string | undefined {
  try {
    const require = createRequire(join(from, "package.json"));
    return dirname(require.resolve(`${name}/package.json`));
  } catch {
    try {
      const require = createRequire(join(from, "noop.js"));
      return dirname(require.resolve(`${name}/package.json`));
    } catch {
      return undefined;
    }
  }
}

/**
 * The `lateen` checkout beside a source tree, used when a site configures no theme while developing this repository.
 * A packed CLI must not inherit it: from `dist/` the same relative path lands in `node_modules/@velella/lateen`, which
 * would make the engine depend on a theme it does not ship. So a fallback that resolves inside any `node_modules` tree
 * is refused, while the checkout beside a developer's source tree still works.
 */
export function siblingThemeRoot(moduleUrl: string): string | undefined {
  const path = fileURLToPath(new URL("../../../lateen", moduleUrl));
  return path.split(sep).includes("node_modules") ? undefined : path;
}

/** Folder of a `lateen` checkout beside this package, or `undefined` in a packed install. */
const SIBLING_THEME = siblingThemeRoot(import.meta.url);

/**
 * Picks the theme root: `--theme`, then `theme.name` in the site config (path or package),
 * then a `lateen` checkout beside this package when it exists.
 */
export async function resolveThemeRoot(siteRoot: string, themeFlag: string | undefined): Promise<string | undefined> {
  if (themeFlag !== undefined) return resolve(themeFlag);

  const { config } = loadConfig(siteRoot);
  const name = config.theme.name;
  if (name !== undefined && name.length > 0) {
    if (name.startsWith(".") || name.startsWith("/") || isAbsolute(name)) {
      return resolve(siteRoot, name);
    }
    if (await exists(resolve(siteRoot, name))) return resolve(siteRoot, name);
    const fromSite = resolvePackage(name, siteRoot);
    if (fromSite !== undefined) return fromSite;
    const fromCwd = resolvePackage(name, process.cwd());
    if (fromCwd !== undefined) return fromCwd;
    return undefined;
  }

  if (SIBLING_THEME !== undefined && (await exists(SIBLING_THEME))) return SIBLING_THEME;
  return undefined;
}
