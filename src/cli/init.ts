/**
 * `mizzen init --starter <name> [dir] [--theme <dir>] [--lang <a,b>]` and `mizzen init --list`: starts a site by copying
 * a theme's `starters/<name>/` folder into a target folder.
 *
 * A starter is a folder of ordinary site files. Its optional `starter.json` is the version 1 starter contract
 * (`STARTER_CONTRACT_VERSION`): `title` and `description`, and a `languages` block whose `optional` list names the
 * language codes a person may leave out. A file is in an optional language when its name is `<name>.<lang>.<ext>` or
 * when it sits under a top-level `<lang>/` folder. `starter.json` itself is never copied. The command refuses a target
 * folder that is not empty, so it never overwrites anything, and it copies in code-point order so two runs write the
 * same folder.
 *
 * A `starter.json` this version does not understand is refused instead of guessed: an unknown key, a wrong type, a
 * version other than 1, or a malformed optional language is reported with a stable `starter.*` code and the source
 * position of the field. A starter folder without `starter.json` is valid and simply declares no optional languages.
 */
import { cp, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { SourcePos } from "../contracts/source.ts";
import { STARTER_CONTRACT_VERSION } from "../contracts/version.ts";

/** The file that describes a starter inside its folder. */
export const STARTER_FILE = "starter.json";

/** What the command needs. */
export interface InitOptions {
  /** The resolved theme root, or `undefined` when none was found. */
  readonly themeRoot: string | undefined;
  /** The starter to copy; absent for `--list`. */
  readonly starter?: string;
  /** The target folder. */
  readonly target: string;
  /** Print the starters instead of copying. */
  readonly list: boolean;
  /** Keep only these optional languages; unset keeps every one. */
  readonly langs?: readonly string[];
}

/** What the command reports. */
export interface InitResult {
  readonly code: number;
  readonly messages: readonly string[];
  readonly errors: readonly string[];
}

/** One reason a `starter.json` is not the version 1 document. */
export interface StarterProblem {
  /** A stable code such as `starter.unknown-key`; a code is never reused for another meaning. */
  readonly code: string;
  /** What is wrong, in one line. */
  readonly message: string;
  /** Where the problem is in the starter's `starter.json`, when the document has the field. */
  readonly pos?: SourcePos;
}

/** A starter as `starter.json` describes it, read leniently so `--list` can still name a malformed one. */
export interface StarterInfo {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly optionalLanguages: readonly string[];
}

/** The result of reading one `starter.json`: the best-effort metadata and every problem found. */
export interface StarterParse {
  readonly starter: StarterInfo;
  readonly problems: readonly StarterProblem[];
}

const KNOWN_KEYS = new Set(["version", "title", "description", "languages"]);
const KNOWN_LANGUAGE_KEYS = new Set(["default", "optional"]);
const KNOWN_OPTIONAL_KEYS = new Set(["code", "name", "prefix"]);

const fail = (message: string): InitResult => ({ code: 1, messages: [], errors: [message] });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The 1-based position of a quoted key in the raw JSON, or the first character when the key is absent. */
function point(raw: string, needle: string, file: string): SourcePos {
  const index = raw.indexOf(`"${needle}"`);
  if (index === -1) return { file, line: 1, column: 1, endLine: 1, endColumn: 2 };
  const before = raw.slice(0, index);
  const line = before.split("\n").length;
  const column = index - before.lastIndexOf("\n");
  return { file, line, column, endLine: line, endColumn: column + needle.length + 2 };
}

function problemText(problem: StarterProblem): string {
  const where = problem.pos === undefined ? "" : `${problem.pos.file}:${problem.pos.line}:${problem.pos.column} `;
  return `${problem.code}: ${where}${problem.message}`;
}

/**
 * Reads a `starter.json` text against the version 1 starter contract. Unknown keys, wrong types, a version other
 * than 1, and a malformed optional language are problems; the returned metadata holds every value that was valid.
 */
export function parseStarter(name: string, raw: string, file = `starters/${name}/${STARTER_FILE}`): StarterParse {
  const problems: StarterProblem[] = [];
  const at = (key: string): SourcePos => point(raw, key, file);
  const start: SourcePos = { file, line: 1, column: 1, endLine: 1, endColumn: 2 };
  const empty: StarterInfo = { name, title: "", description: "", optionalLanguages: [] };

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return {
      starter: empty,
      problems: [
        {
          code: "starter.document",
          message: `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
          pos: start,
        },
      ],
    };
  }
  if (!isRecord(value)) {
    return { starter: empty, problems: [{ code: "starter.document", message: "must be a JSON object", pos: start }] };
  }

  for (const key of Object.keys(value)) {
    if (!KNOWN_KEYS.has(key)) problems.push({ code: "starter.unknown-key", message: `unknown key "${key}"`, pos: at(key) });
  }

  if (value["version"] !== undefined && value["version"] !== STARTER_CONTRACT_VERSION) {
    problems.push({
      code: "starter.version",
      message: `version must be ${STARTER_CONTRACT_VERSION}`,
      pos: at("version"),
    });
  }

  const text = (key: "title" | "description"): string => {
    const field = value[key];
    if (field === undefined) {
      problems.push({ code: "starter.required", message: `"${key}" is required`, pos: start });
      return "";
    }
    if (typeof field !== "string") {
      problems.push({ code: "starter.type", message: `"${key}" must be a string`, pos: at(key) });
      return "";
    }
    if (field.length === 0) {
      problems.push({ code: "starter.required", message: `"${key}" must not be empty`, pos: at(key) });
      return "";
    }
    return field;
  };
  const title = text("title");
  const description = text("description");

  const optionalLanguages: string[] = [];
  const languages = value["languages"];
  if (languages !== undefined) {
    if (!isRecord(languages)) {
      problems.push({ code: "starter.type", message: `"languages" must be an object`, pos: at("languages") });
    } else {
      for (const key of Object.keys(languages)) {
        if (!KNOWN_LANGUAGE_KEYS.has(key)) {
          problems.push({ code: "starter.unknown-key", message: `unknown key "languages.${key}"`, pos: at(key) });
        }
      }
      const fallback = languages["default"];
      if (fallback !== undefined && (typeof fallback !== "string" || fallback.length === 0)) {
        problems.push({ code: "starter.type", message: `"languages.default" must be a non-empty string`, pos: at("default") });
      }
      const optional = languages["optional"];
      if (optional !== undefined) {
        if (!Array.isArray(optional)) {
          problems.push({ code: "starter.type", message: `"languages.optional" must be a list`, pos: at("optional") });
        } else {
          const seen = new Set<string>();
          for (const entry of optional) {
            if (!isRecord(entry)) {
              problems.push({
                code: "starter.language",
                message: "each optional language must be an object",
                pos: at("optional"),
              });
              continue;
            }
            for (const key of Object.keys(entry)) {
              if (!KNOWN_OPTIONAL_KEYS.has(key)) {
                problems.push({ code: "starter.unknown-key", message: `unknown key "languages.optional.${key}"`, pos: at(key) });
              }
            }
            let code: string | undefined;
            for (const key of ["code", "name", "prefix"] as const) {
              const field = entry[key];
              if (field === undefined) {
                problems.push({
                  code: "starter.language",
                  message: `an optional language needs "${key}"`,
                  pos: at("optional"),
                });
              } else if (typeof field !== "string") {
                problems.push({ code: "starter.language", message: `"${key}" must be a string`, pos: at(key) });
              } else if (key !== "prefix" && field.length === 0) {
                problems.push({ code: "starter.language", message: `"${key}" must not be empty`, pos: at(key) });
              } else if (key === "code") {
                code = field;
              }
            }
            if (code !== undefined) {
              if (seen.has(code)) {
                problems.push({
                  code: "starter.language",
                  message: `optional language "${code}" is declared twice`,
                  pos: at("code"),
                });
              } else {
                seen.add(code);
                optionalLanguages.push(code);
              }
            }
          }
        }
      }
    }
  }

  return { starter: { name, title, description, optionalLanguages }, problems };
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface StarterFile {
  readonly info: StarterInfo;
  readonly problems: readonly StarterProblem[];
  /** The position of the `languages` block, for an option that names a language the starter does not declare. */
  readonly languages?: SourcePos;
}

/** Reads one starter's `starter.json`; a missing file means a starter with no metadata, never a problem. */
async function infoOf(dir: string, name: string): Promise<StarterFile> {
  let raw: string;
  try {
    raw = await readFile(join(dir, STARTER_FILE), "utf8");
  } catch {
    return { info: { name, title: "", description: "", optionalLanguages: [] }, problems: [] };
  }
  const file = `starters/${name}/${STARTER_FILE}`;
  const parsed = parseStarter(name, raw, file);
  const languages = raw.includes('"languages"') ? point(raw, "languages", file) : undefined;
  return { info: parsed.starter, problems: parsed.problems, ...(languages === undefined ? {} : { languages }) };
}

/** The starters a theme ships, in code-point order. */
async function startersOf(themeRoot: string): Promise<string[]> {
  const root = join(themeRoot, "starters");
  try {
    const entries = await readdir(root, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort(byCodePoint);
  } catch {
    return [];
  }
}

/** The optional language a relative path belongs to, if any. */
function languageOf(path: string, optional: readonly string[]): string | undefined {
  const parts = path.split("/");
  if (optional.includes(parts[0]!)) return parts[0];
  const name = parts[parts.length - 1]!;
  const segments = name.split(".");
  if (segments.length >= 3) {
    const lang = segments[segments.length - 2]!;
    if (optional.includes(lang)) return lang;
  }
  return undefined;
}

/** Runs the command. */
export async function init(options: InitOptions): Promise<InitResult> {
  const { themeRoot } = options;
  if (themeRoot === undefined) return fail("starter.no-theme: no theme found; set theme.name in the config or pass --theme");
  const names = await startersOf(themeRoot);

  if (options.list) {
    if (names.length === 0) return { code: 0, messages: ["The theme ships no starters."], errors: [] };
    const lines: string[] = [];
    const errors: string[] = [];
    for (const name of names) {
      const read = await infoOf(join(themeRoot, "starters", name), name);
      lines.push(`${name}\t${read.info.title}\t${read.info.description}`.replace(/\t+$/, ""));
      errors.push(...read.problems.map(problemText));
    }
    return { code: errors.length === 0 ? 0 : 1, messages: lines, errors };
  }

  const starter = options.starter;
  if (starter === undefined) return fail("init needs --starter <name>; run mizzen init --list to see the starters");
  const dir = join(themeRoot, "starters", starter);
  if (!names.includes(starter) || !(await isDirectory(dir))) {
    const known = names.length === 0 ? "the theme ships none" : `the theme ships ${names.join(", ")}`;
    return fail(`starter.not-found: starter "${starter}" not found in the theme at ${themeRoot}; ${known}`);
  }

  const read = await infoOf(dir, starter);
  if (read.problems.length > 0) return { code: 1, messages: [], errors: read.problems.map(problemText) };

  if (await isDirectory(options.target)) {
    if ((await readdir(options.target)).length > 0) {
      return fail(`starter.target-not-empty: ${options.target} is not empty; choose a new or empty folder`);
    }
  } else {
    try {
      await stat(options.target);
      return fail(`starter.target-file: ${options.target} exists and is not a folder`);
    } catch {
      // The target does not exist; it is created below.
    }
  }

  const unknown = (options.langs ?? []).filter((lang) => !read.info.optionalLanguages.includes(lang));
  if (unknown.length > 0) {
    return fail(
      problemText({
        code: "starter.unknown-language",
        message: `starter "${starter}" has no optional language ${unknown.join(", ")}; its optional languages are ${read.info.optionalLanguages.join(", ") || "none"}`,
        ...(read.languages === undefined ? {} : { pos: read.languages }),
      }),
    );
  }
  const left =
    options.langs === undefined
      ? new Set<string>()
      : new Set(read.info.optionalLanguages.filter((lang) => !options.langs!.includes(lang)));

  await mkdir(options.target, { recursive: true });
  await cp(dir, options.target, {
    recursive: true,
    filter: (source) => {
      const path = relative(dir, source).split(sep).join("/");
      if (path === "") return true;
      if (path === STARTER_FILE) return false;
      const lang = languageOf(path, read.info.optionalLanguages);
      if (lang !== undefined && left.has(lang)) return false;
      return true;
    },
  });
  return {
    code: 0,
    messages: [`Copied the ${starter} starter into ${options.target}.`],
    errors: [],
  };
}
