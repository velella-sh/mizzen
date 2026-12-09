/**
 * The Lossless Upgrades and Migrations runtime (`0212-migration-assurance`): it compares two surfaces and answers one
 * question in four parts — did a change keep every address, the content behind it, the order a reader meets them in,
 * and a way back to the state before the change? `mizzen diff --assurance` compares two builds; `mizzen import
 * --assurance` compares a source project with the project it generated.
 *
 * The comparison is pure and offline: it reads two values, writes nothing, sorts every list, and points each finding
 * at the address or path that justifies it. The reader validates a saved record and returns either the record or every
 * reason it was refused, never both.
 */
import { createHash } from "node:crypto";
import type {
  MigrationAssurance,
  MigrationAssuranceCategory,
  MigrationAssuranceCategoryResult,
  MigrationAssuranceFinding,
  MigrationAssuranceParseResult,
  MigrationAssuranceProblem,
  MigrationAssuranceSource,
  MigrationAssuranceStatus,
  MigrationAssuranceSurface,
} from "../contracts/migration-assurance.ts";
import { MIGRATION_ASSURANCE_VERSION } from "../contracts/version.ts";

/** The four categories, in the order a record lists them. */
export const ASSURANCE_CATEGORIES: readonly MigrationAssuranceCategory[] = ["urls", "content", "order", "rollback"];

/** The sources a record may name. */
const SOURCES: ReadonlySet<string> = new Set(["diff", "import"]);

/** The statuses a result may carry. */
const STATUSES: ReadonlySet<string> = new Set(["preserved", "changed", "lost"]);

const HASH = /^[0-9a-f]{64}$/;

/** Compares strings by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compares by category order first, then path, then code. */
function byFinding(a: MigrationAssuranceFinding, b: MigrationAssuranceFinding): number {
  return (
    ASSURANCE_CATEGORIES.indexOf(a.category) - ASSURANCE_CATEGORIES.indexOf(b.category) ||
    byCodePoint(a.path, b.path) ||
    byCodePoint(a.code, b.code)
  );
}

/** SHA-256 of the text, as 64 lowercase hex characters. */
export function hashOfText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** An object with its keys sorted, so a fingerprint never depends on insertion order. */
function canonicalOf(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalOf).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => byCodePoint(a, b));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalOf(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The fingerprint of one surface: the SHA-256 of its addresses, content hashes, and redirects as canonical JSON. It is
 * the one value two sides compare and, for rollback, the one value a restored side must reproduce.
 */
export function surfaceFingerprint(surface: Omit<MigrationAssuranceSurface, "fingerprint">): string {
  const hashes = Object.fromEntries(Object.entries(surface.hashes).sort(([a], [b]) => byCodePoint(a, b)));
  return hashOfText(canonicalOf({ urls: [...surface.urls], hashes, redirects: [...surface.redirects].sort(byCodePoint) }));
}

/** A surface with the fingerprint its other fields imply. */
export function surfaceOf(input: Omit<MigrationAssuranceSurface, "fingerprint">): MigrationAssuranceSurface {
  const base = { label: input.label, urls: [...input.urls], hashes: input.hashes, redirects: [...input.redirects] };
  return { ...base, fingerprint: surfaceFingerprint(base) };
}

/** The address a redirect rule points from: the first whitespace-delimited field of a `_redirects` line. */
function redirectSource(rule: string): string {
  return rule.trim().split(/\s+/)[0] ?? "";
}

/** The address a redirect rule points at: the second field, with any scheme and host reduced to a path. */
function redirectTarget(rule: string): string {
  const target = rule.trim().split(/\s+/)[1] ?? "";
  const absolute = /^[a-z][a-z\d+.-]*:\/\/[^/]+(\/.*)?$/i.exec(target);
  return absolute === null ? target : (absolute[1] ?? "/");
}

/** The redirect rules of one side, keyed by the address each covers. */
function redirectMap(rules: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const rule of rules) map.set(redirectSource(rule), redirectTarget(rule));
  return map;
}

/** Where a before address lives on the after side: itself, a recorded move, or the source of a redirect. */
type Placement = { readonly kind: "same" | "moved" | "redirected"; readonly target: string };

/** One comparison of two surfaces, plus the moves that connect them. */
export interface AssuranceInput {
  readonly source: MigrationAssuranceSource;
  readonly before: MigrationAssuranceSurface;
  readonly after: MigrationAssuranceSurface;
  /**
   * Before address to after address, for an address that kept its content under another name: a page the diff reported
   * as moved, or a source page an import mapped to a destination. An address in neither the map nor the after surface,
   * but named by a redirect, is `redirected`.
   */
  readonly moves?: Readonly<Record<string, string>>;
}

/**
 * Compares two surfaces on the four categories.
 *
 * - `urls`: a before address the after side still answers is kept; one it answers under a moved name or only through a
 *   redirect changed; one it answers nowhere is lost.
 * - `content`: a before address whose after placement keeps the same hash is kept; a differing hash changed; a before
 *   address with no placement lost its content.
 * - `order`: the addresses present on both sides must keep their relative order.
 * - `rollback`: the before surface must reproduce its recorded fingerprint, and every before address must stay
 *   reachable after the change — served directly, under a moved name, or through a redirect.
 */
export function assuranceOf(input: AssuranceInput): MigrationAssurance {
  const { source, before, after } = input;
  const moves = input.moves ?? {};
  const afterUrls = new Set(after.urls);
  const redirects = redirectMap(after.redirects);
  const placements = new Map<string, Placement>();
  const findings: MigrationAssuranceFinding[] = [];
  const add = (category: MigrationAssuranceCategory, code: string, path: string, message: string): void => {
    findings.push({ category, code, path, message });
  };

  // Where each before address lands, so `urls`, `content`, and `rollback` agree on one answer per address.
  for (const url of before.urls) {
    const moved = moves[url];
    const redirected = redirects.get(url);
    if (afterUrls.has(url)) placements.set(url, { kind: "same", target: url });
    else if (moved !== undefined && afterUrls.has(moved)) placements.set(url, { kind: "moved", target: moved });
    else if (redirected !== undefined) placements.set(url, { kind: "redirected", target: redirected });
  }

  // urls: kept at the same address, changed to a moved name or a redirect, or lost.
  let urlsChanged = 0;
  let urlsLost = 0;
  for (const url of before.urls) {
    const placement = placements.get(url);
    if (placement === undefined) {
      urlsLost++;
      add("urls", "assurance.url-lost", url, `The address ${url} is no longer answered: no page, move, or redirect covers it.`);
    } else if (placement.kind === "moved") {
      urlsChanged++;
      add("urls", "assurance.url-moved", url, `The address ${url} is answered at ${placement.target} after the change, not at its own address.`);
    } else if (placement.kind === "redirected") {
      urlsChanged++;
      add("urls", "assurance.url-redirected", url, `The address ${url} is answered only through a redirect after the change.`);
    }
  }

  // content: the hash behind a placement that lands on an after address.
  let contentBefore = 0;
  let contentChanged = 0;
  let contentLost = 0;
  for (const url of before.urls) {
    const was = before.hashes[url];
    if (was !== undefined) contentBefore++;
    const placement = placements.get(url);
    const now = placement === undefined ? undefined : after.hashes[placement.target];
    if (placement === undefined || now === undefined) {
      contentLost++;
      add("content", "assurance.content-lost", url, `The content at ${url} cannot be confirmed after the change.`);
      continue;
    }
    if (was === now) continue;
    contentChanged++;
    add("content", "assurance.content-changed", url, `The content at ${url} changed (${was ?? "no hash"} -> ${now}).`);
  }

  // order: the addresses both sides serve, compared by their keys' relative order.
  const surviving = before.urls.filter((url) => afterUrls.has(url));
  const afterOrder = after.urls.filter((url) => surviving.includes(url));
  let orderChanged = 0;
  for (const [index, url] of surviving.entries()) {
    if (afterOrder[index] === url) continue;
    orderChanged++;
    add("order", "assurance.order-changed", url, `The address ${url} moved in the published order (was #${index + 1}, now #${afterOrder.indexOf(url) + 1}).`);
  }

  // rollback: the before side must reproduce its fingerprint, and every before address must stay reachable.
  let rollbackBefore = before.urls.length;
  let rollbackLost = 0;
  const restored = surfaceFingerprint(before);
  if (restored !== before.fingerprint) {
    rollbackLost++;
    add("rollback", "assurance.rollback-drift", "before", `The before surface no longer reproduces its fingerprint (${restored} -> ${before.fingerprint}); it cannot be restored byte for byte.`);
  }
  for (const url of before.urls) {
    if (!placements.has(url)) {
      rollbackLost++;
      add("rollback", "assurance.rollback-unreachable", url, `Nothing serves ${url} after the change, so the site cannot be rolled back to it.`);
    }
  }

  const contentAfter = before.urls.filter((url) => {
    const placement = placements.get(url);
    return placement !== undefined && after.hashes[placement.target] !== undefined;
  }).length;
  const categories: MigrationAssuranceCategoryResult[] = [
    resultOf("urls", before.urls.length, after.urls.length, urlsChanged + urlsLost, urlsLost),
    resultOf("content", contentBefore, contentAfter, contentChanged + contentLost, contentLost),
    resultOf("order", surviving.length, afterOrder.length, orderChanged, 0),
    resultOf("rollback", rollbackBefore, before.urls.length - rollbackLost, rollbackLost, rollbackLost),
  ];
  const sorted = findings.sort(byFinding);
  return {
    version: MIGRATION_ASSURANCE_VERSION,
    source,
    before,
    after,
    categories,
    findings: sorted,
    passed: categories.every((category) => category.status === "preserved"),
  };
}

/** One category's counts and the status they imply: any loss is `lost`, else any change is `changed`, else `preserved`. */
function resultOf(
  category: MigrationAssuranceCategory,
  before: number,
  after: number,
  changed: number,
  lost: number,
): MigrationAssuranceCategoryResult {
  const status: MigrationAssuranceStatus = lost > 0 ? "lost" : changed > 0 ? "changed" : "preserved";
  return { category, status, before, after, changed };
}

/** The record as bytes: two-space JSON, sorted by construction, and one trailing line feed. */
export function migrationAssuranceJson(assurance: MigrationAssurance): string {
  return `${JSON.stringify(assurance, null, 2)}\n`;
}

/** The record as the text `mizzen import` and `mizzen diff` print: each side, one line per category, then each finding. */
export function migrationAssuranceText(assurance: MigrationAssurance): string {
  const lines = [
    `Migration assurance (${assurance.source}): ${assurance.passed ? "lossless" : "not lossless"}.`,
    `  before ${assurance.before.label} (${assurance.before.urls.length} addresses, ${assurance.before.fingerprint.slice(0, 12)})`,
    `  after  ${assurance.after.label} (${assurance.after.urls.length} addresses, ${assurance.after.fingerprint.slice(0, 12)})`,
  ];
  for (const category of assurance.categories) {
    lines.push(`  ${category.category}: ${category.status} (${category.before} before, ${category.after} after, ${category.changed} changed)`);
  }
  for (const finding of assurance.findings) {
    const where = finding.pos === undefined ? "" : `${finding.pos.file}:${finding.pos.line}:${finding.pos.column}  `;
    lines.push(`  ${where}${finding.code}  ${finding.message}`);
  }
  return `${lines.join("\n")}\n`;
}

function problem(path: string, code: string, message: string): MigrationAssuranceProblem {
  return { path, code, message };
}

/** One reference token of a JSON Pointer: `~` and `/` are escaped, so a key with a slash is one segment. */
function pointerToken(key: string): string {
  return key.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** True for a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The keys a surface names, exactly. */
const SURFACE_KEYS = ["label", "urls", "hashes", "redirects", "fingerprint"] as const;

/** Reads one surface, or the first problem that stops it. */
function readSurface(value: unknown, path: string): { surface?: MigrationAssuranceSurface; problem?: MigrationAssuranceProblem } {
  if (!isObject(value)) return { problem: problem(path, "assurance.type", "A surface must be a JSON object.") };
  for (const key of Object.keys(value)) {
    if (!(SURFACE_KEYS as readonly string[]).includes(key)) {
      return { problem: problem(`${path}/${key}`, "assurance.unknown-key", `\`${key}\` is not a surface field this version knows.`) };
    }
  }
  if (typeof value.label !== "string" || value.label.trim() === "") {
    return { problem: problem(`${path}/label`, "assurance.type", "`label` must be a non-empty string.") };
  }
  if (!Array.isArray(value.urls) || !value.urls.every((url) => typeof url === "string")) {
    return { problem: problem(`${path}/urls`, "assurance.type", "`urls` must be an array of strings.") };
  }
  const seen = new Set<string>();
  for (const [index, url] of (value.urls as string[]).entries()) {
    if (seen.has(url)) {
      return { problem: problem(`${path}/urls/${index}`, "assurance.duplicate-url", `\`${url}\` appears more than once; keep one entry.`) };
    }
    seen.add(url);
  }
  if (!isObject(value.hashes)) return { problem: problem(`${path}/hashes`, "assurance.type", "`hashes` must be an object from address to SHA-256.") };
  for (const [url, hash] of Object.entries(value.hashes)) {
    if (typeof hash !== "string" || !HASH.test(hash)) {
      return { problem: problem(`${path}/hashes/${pointerToken(url)}`, "assurance.hash", `The hash for \`${url}\` must be 64 lowercase hex characters.`) };
    }
    if (!seen.has(url)) {
      return { problem: problem(`${path}/hashes/${pointerToken(url)}`, "assurance.path", `\`${url}\` has a hash but is not one of the surface's addresses.`) };
    }
  }
  if (!Array.isArray(value.redirects) || !value.redirects.every((rule) => typeof rule === "string")) {
    return { problem: problem(`${path}/redirects`, "assurance.type", "`redirects` must be an array of strings.") };
  }
  if (typeof value.fingerprint !== "string" || !HASH.test(value.fingerprint)) {
    return { problem: problem(`${path}/fingerprint`, "assurance.hash", "`fingerprint` must be 64 lowercase hex characters.") };
  }
  const surface = value as unknown as MigrationAssuranceSurface;
  if (surfaceFingerprint(surface) !== surface.fingerprint) {
    return {
      problem: problem(`${path}/fingerprint`, "assurance.fingerprint", "The fingerprint does not match the surface's addresses, hashes, and redirects."),
    };
  }
  return { surface };
}

/** The record's fields, exactly. */
const RECORD_KEYS = ["version", "source", "before", "after", "categories", "findings", "passed"] as const;

/**
 * Validates and reads a version-1 record. A missing or unknown field, a duplicate address, a hash that is not a
 * SHA-256, a fingerprint that does not reproduce, or a category the record does not carry each return one problem at
 * its JSON Pointer and no record.
 */
export function readMigrationAssurance(value: unknown): MigrationAssuranceParseResult {
  if (!isObject(value)) return { problems: [problem("", "assurance.invalid", "A migration assurance record must be a JSON object.")] };
  if (value.version !== MIGRATION_ASSURANCE_VERSION) {
    return { problems: [problem("/version", "assurance.version", `Only version ${MIGRATION_ASSURANCE_VERSION} is supported; migrate an older record first.`)] };
  }
  for (const key of Object.keys(value)) {
    if (!(RECORD_KEYS as readonly string[]).includes(key)) {
      return { problems: [problem(`/${key}`, "assurance.unknown-key", `\`${key}\` is not a record field this version knows.`)] };
    }
  }
  if (typeof value.source !== "string" || !SOURCES.has(value.source)) {
    return { problems: [problem("/source", "assurance.type", "`source` must be `diff` or `import`.")] };
  }
  const before = readSurface(value.before, "/before");
  if (before.problem !== undefined) return { problems: [before.problem] };
  const after = readSurface(value.after, "/after");
  if (after.problem !== undefined) return { problems: [after.problem] };
  if (!Array.isArray(value.categories) || value.categories.length !== ASSURANCE_CATEGORIES.length) {
    return { problems: [problem("/categories", "assurance.type", `\`categories\` must name exactly ${ASSURANCE_CATEGORIES.join(", ")}.`)] };
  }
  const categories: MigrationAssuranceCategoryResult[] = [];
  for (const [index, raw] of value.categories.entries()) {
    const at = `/categories/${index}`;
    if (!isObject(raw)) return { problems: [problem(at, "assurance.type", "Every category must be a JSON object.")] };
    const expected = ASSURANCE_CATEGORIES[index]!;
    if (raw.category !== expected) {
      return { problems: [problem(`${at}/category`, "assurance.category", `Category ${index} must be \`${expected}\`.`)] };
    }
    if (typeof raw.status !== "string" || !STATUSES.has(raw.status)) {
      return { problems: [problem(`${at}/status`, "assurance.type", "`status` must be `preserved`, `changed`, or `lost`.")] };
    }
    for (const field of ["before", "after", "changed"]) {
      const count = raw[field];
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
        return { problems: [problem(`${at}/${field}`, "assurance.type", `\`${field}\` must be a whole number of at least 0.`)] };
      }
    }
    categories.push({
      category: expected,
      status: raw.status as MigrationAssuranceStatus,
      before: raw.before as number,
      after: raw.after as number,
      changed: raw.changed as number,
    });
  }
  if (!Array.isArray(value.findings)) return { problems: [problem("/findings", "assurance.type", "`findings` must be an array.")] };
  const findings: MigrationAssuranceFinding[] = [];
  for (const [index, raw] of value.findings.entries()) {
    const at = `/findings/${index}`;
    if (!isObject(raw)) return { problems: [problem(at, "assurance.type", "Every finding must be a JSON object.")] };
    if (typeof raw.category !== "string" || !ASSURANCE_CATEGORIES.includes(raw.category as MigrationAssuranceCategory)) {
      return { problems: [problem(`${at}/category`, "assurance.category", "`category` must be one of the four categories.")] };
    }
    for (const field of ["code", "path", "message"]) {
      if (typeof raw[field] !== "string" || raw[field] === "") {
        return { problems: [problem(`${at}/${field}`, "assurance.type", `\`${field}\` must be a non-empty string.`)] };
      }
    }
    findings.push({
      category: raw.category as MigrationAssuranceCategory,
      code: raw.code as string,
      path: raw.path as string,
      message: raw.message as string,
    });
  }
  if (typeof value.passed !== "boolean") return { problems: [problem("/passed", "assurance.type", "`passed` must be a boolean.")] };
  if (value.passed !== categories.every((category) => category.status === "preserved")) {
    return { problems: [problem("/passed", "assurance.inconsistent", "`passed` must be true exactly when every category is preserved.")] };
  }
  return {
    assurance: {
      version: MIGRATION_ASSURANCE_VERSION,
      source: value.source as MigrationAssuranceSource,
      before: before.surface!,
      after: after.surface!,
      categories,
      findings,
      passed: value.passed,
    },
    problems: [],
  };
}
