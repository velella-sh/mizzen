/**
 * An independent producer and consumer for the two public change contracts (#2179, #2180).
 *
 * A conformance check that calls the engine's own parser only proves the engine agrees with itself. This module
 * re-derives the Verified Change Envelope and the Portable Knowledge Bundle from their written contracts — canonical
 * JSON, SHA-256, the sorted snapshot and entry ids, the policy and reference rules — and imports none of the engine's
 * parsers, so two implementations built from the same note can be compared. The only dependency is `node:crypto`.
 *
 * A producer assembles a change: it derives the snapshot and envelope ids and refuses a supplied id that no longer
 * matches. A consumer verifies a bundle: it checks the manifest, its digest, its sorted entries and resolved
 * references, and the byte length and hash of every file it names. Both return the same stable `{ path, code,
 * message }` problems the engine's contracts publish, positioned by JSON Pointer.
 */
import { createHash } from "node:crypto";

/** One refusal, positioned by JSON Pointer with the contract's stable code. */
export interface IndependentProblem {
  /** JSON Pointer into the input, or `""` for the document as a whole. */
  readonly path: string;
  /** Stable code, such as `change-envelope.snapshot-id` or `knowledge-bundle.digest`. */
  readonly code: string;
  /** What is wrong and what to write instead, in one sentence. */
  readonly message: string;
}

/** What an independent producer or consumer observed. The derived id is present exactly when nothing was refused. */
export interface IndependentResult {
  /** The derived envelope or bundle id, present exactly when `problems` is empty. */
  readonly id?: string;
  readonly problems: readonly IndependentProblem[];
}

/** The structural summary a consumer keeps for a bundle it could verify, so a caller may inspect its policy. */
export interface IndependentBundleSummary {
  readonly policy: { readonly public: boolean };
  readonly entries: readonly { readonly visibility: string }[];
}

/** A consumer's result: the derived id and, when the bundle verified, its policy and entry summary. */
export interface IndependentConsumeResult extends IndependentResult {
  /** Present exactly when no problem was found. */
  readonly bundle?: IndependentBundleSummary;
}

/** The keys a producer input names; any other key is refused rather than guessed. */
const PRODUCER_KEYS: readonly string[] = ["source", "base", "target", "scope", "evidence", "acceptance"];

/** The keys a version 1 bundle manifest names. */
const BUNDLE_KEYS: readonly string[] = ["version", "id", "source", "policy", "graph", "evidence", "artifacts", "entries"];

/** The media types a bundle carries. The set holds no executable type, so a verifier never runs code. */
const MEDIA_TYPES: readonly string[] = [
  "application/json",
  "application/pdf",
  "image/png",
  "image/svg+xml",
  "text/html",
  "text/markdown",
  "text/plain",
];

/** A lowercase SHA-256. */
const HASH = /^[a-f0-9]{64}$/;

/** A pinned commit: lowercase hexadecimal, seven to sixty-four characters. */
const COMMIT = /^[0-9a-f]{7,64}$/;

/** The bundle documents every manifest fixes by name. */
const GRAPH_FILE = "graph.json";
const EVIDENCE_FILE = "evidence.json";

/** True for a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a non-empty string after trimming. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Compares strings by code point, so every platform sorts alike. */
function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Escapes one JSON Pointer segment. */
function pointer(value: string): string {
  return value.replace(/~/gu, "~0").replace(/\//gu, "~1");
}

/** A problem at one JSON Pointer. */
function at(path: string, code: string, message: string): IndependentProblem {
  return { path, code, message };
}

/**
 * JSON with object keys sorted at every level and `undefined` omitted, so equal values always serialize alike. This is
 * the canonical form the contracts hash; it is written here rather than imported, so the independent check shares no
 * code with the engine that writes the same bytes.
 */
export function independentCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(independentCanonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort(byCode)
      .map((key) => `${JSON.stringify(key)}:${independentCanonicalJson(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Lowercase SHA-256 of a string or byte array. */
function digest(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** True for a relative path with forward slashes and no segment that escapes its root. */
function isRelativePath(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.startsWith("\\") && !/^[A-Za-z]:/.test(path)
    && !path.includes("\\") && !path.split("/").includes("..");
}

/** The UTF-8 bytes of a string or a byte array. */
function bytesOf(content: string | Uint8Array): Uint8Array {
  return typeof content === "string" ? new TextEncoder().encode(content) : content;
}

/**
 * An independent producer for the Verified Change Envelope (#2179, #2180): it takes the same producer input the
 * engine's `produceChangeEnvelope` accepts — a source, explicit base and target file-hash maps, a scope, evidence, and
 * acceptance checks, with no derived ids — derives the snapshot and envelope ids from the canonical body, and is judged
 * by the same stable codes.
 */
export function independentProduceEnvelope(value: unknown): IndependentResult {
  if (!isObject(value)) return { problems: [at("", "change-envelope.type", "A producer input must be a JSON object.")] };
  const problems: IndependentProblem[] = [];

  for (const key of Object.keys(value)) {
    if (PRODUCER_KEYS.includes(key)) continue;
    problems.push(at(`/${pointer(key)}`, "change-envelope.unknown-key", `Unknown field \`${key}\`; remove it or use a field version 1 names.`));
  }
  if (problems.length > 0) return { problems };

  // A missing snapshot is called out by name, the two codes the contract reserves for it.
  if (!("base" in value)) {
    problems.push(at("/base", "change-envelope.missing-base", "A verified change needs a `base` snapshot; add the file hashes it started from."));
  }
  if (!("target" in value)) {
    problems.push(at("/target", "change-envelope.missing-target", "A verified change needs a `target` snapshot; add the file hashes it produces."));
  }
  if (problems.length > 0) return { problems };

  const source = normalizeSource(value.source, problems);
  const base = normalizeSnapshot(value.base, "base", problems);
  const target = normalizeSnapshot(value.target, "target", problems);
  const scope = normalizeScope(value.scope, problems);
  const evidence = normalizeEvidence(value.evidence, problems);
  const acceptance = evidence === undefined ? undefined : normalizeAcceptance(value.acceptance, evidence, problems);
  if (source === undefined || base === undefined || target === undefined || scope === undefined
    || evidence === undefined || acceptance === undefined) {
    return { problems };
  }

  const content = { version: 1 as const, source, base, target, scope, evidence, acceptance };
  const id = digest(independentCanonicalJson(content));
  return problems.length > 0 ? { problems } : { id, problems };
}

/** Validates the source and trims its path; a supplied span is kept exactly. */
function normalizeSource(raw: unknown, problems: IndependentProblem[]): Record<string, unknown> | undefined {
  if (!isObject(raw)) {
    problems.push(at("/source", "change-envelope.type", "`source` must be an object with `repository` and `path`."));
    return undefined;
  }
  let valid = true;
  const repository = raw.repository;
  if (!isObject(repository)) {
    problems.push(at("/source/repository", "change-envelope.type", "`source.repository` must be an object with `id`, `commit`, and `build`."));
    valid = false;
  } else {
    if (!isText(repository.id)) {
      problems.push(at("/source/repository/id", "change-envelope.invalid-source", "`source.repository.id` must not be empty."));
      valid = false;
    }
    if (typeof repository.commit !== "string" || !COMMIT.test(repository.commit)) {
      problems.push(at("/source/repository/commit", "change-envelope.invalid-source", "`source.repository.commit` must be 7 to 64 lowercase hexadecimal characters."));
      valid = false;
    }
    if (typeof repository.build !== "string" || !HASH.test(repository.build)) {
      problems.push(at("/source/repository/build", "change-envelope.invalid-source", "`source.repository.build` must be a lowercase SHA-256."));
      valid = false;
    }
  }
  const path = isText(raw.path) ? raw.path.trim() : "";
  if (!isRelativePath(path)) {
    problems.push(at("/source/path", "change-envelope.invalid-source", "`source.path` must be a relative file path with forward slashes and no `..` segment."));
    valid = false;
  }
  if (!valid) return undefined;
  const repo = repository as Record<string, unknown>;
  return {
    repository: { id: repo.id, commit: repo.commit, build: repo.build },
    path,
    ...(raw.span === undefined ? {} : { span: raw.span }),
  };
}

/**
 * Validates one producer snapshot (a repo-relative path to lowercase SHA-256 map), derives its id from the sorted file
 * hashes, and refuses a value that is not a hash. The producer input carries the map directly, with no derived id.
 */
function normalizeSnapshot(raw: unknown, name: "base" | "target", problems: IndependentProblem[]): Record<string, unknown> | undefined {
  if (!isObject(raw)) {
    problems.push(at(`/${name}`, "change-envelope.type", `\`${name}\` must be a map from file path to lowercase SHA-256.`));
    return undefined;
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) {
    problems.push(at(`/${name}`, "change-envelope.empty", `\`${name}\` must not be empty.`));
    return undefined;
  }
  const files: Record<string, string> = {};
  let valid = true;
  for (const file of [...keys].sort(byCode)) {
    const hash = raw[file];
    if (!isRelativePath(file)) {
      problems.push(at(`/${name}/${pointer(file)}`, "change-envelope.invalid-snapshot", `\`${name}\` file paths must be relative with forward slashes and no \`..\` segment.`));
      valid = false;
    } else if (typeof hash !== "string" || !HASH.test(hash)) {
      problems.push(at(`/${name}/${pointer(file)}`, "change-envelope.invalid-snapshot", `\`${name}\` file hashes must be lowercase SHA-256 values.`));
      valid = false;
    } else {
      files[file] = hash;
    }
  }
  return valid ? { id: digest(independentCanonicalJson({ files })), files } : undefined;
}

/** Sorts every scope list, refuses a duplicate or an escaping file path, and requires at least one entry. */
function normalizeScope(raw: unknown, problems: IndependentProblem[]): Record<string, readonly string[]> | undefined {
  if (!isObject(raw)) {
    problems.push(at("/scope", "change-envelope.invalid-scope", "`scope` must list pages, blocks, symbols, records, and files."));
    return undefined;
  }
  const lists: Record<string, readonly string[]> = {};
  let valid = true;
  for (const kind of ["pages", "blocks", "symbols", "records", "files"] as const) {
    const values = raw[kind];
    if (!Array.isArray(values)) {
      problems.push(at(`/scope/${kind}`, "change-envelope.invalid-scope", `\`scope.${kind}\` must be a list.`));
      valid = false;
      continue;
    }
    const seen = new Set<string>();
    const kept: string[] = [];
    values.forEach((entry, index) => {
      if (!isText(entry)) {
        problems.push(at(`/scope/${kind}/${index}`, "change-envelope.invalid-scope", `\`scope.${kind}\` entries must be non-empty.`));
        valid = false;
        return;
      }
      const value = entry.trim();
      if (kind === "files" && !isRelativePath(value)) {
        problems.push(at(`/scope/${kind}/${index}`, "change-envelope.invalid-scope", "`scope.files` needs a relative file path with forward slashes and no `..` segment."));
        valid = false;
      } else if (seen.has(value)) {
        problems.push(at(`/scope/${kind}/${index}`, "change-envelope.invalid-scope", `\`scope.${kind}\` names \`${value}\` twice; keep one copy.`));
        valid = false;
      } else {
        seen.add(value);
        kept.push(value);
      }
    });
    lists[kind] = kept.sort(byCode);
  }
  const total = (["pages", "blocks", "symbols", "records", "files"] as const).reduce((sum, kind) => sum + (lists[kind]?.length ?? 0), 0);
  if (valid && total === 0) {
    problems.push(at("/scope", "change-envelope.invalid-scope", "`scope` needs at least one page, block, symbol, record, or file; a change that touches nothing cannot be verified."));
    return undefined;
  }
  return valid ? lists : undefined;
}

/** Trims evidence ids and refs, refuses a duplicate id, and sorts by id. */
function normalizeEvidence(raw: unknown, problems: IndependentProblem[]): readonly Record<string, unknown>[] | undefined {
  if (!Array.isArray(raw)) {
    problems.push(at("/evidence", "change-envelope.type", "`evidence` must be a list."));
    return undefined;
  }
  const ids = new Set<string>();
  const kept: Record<string, unknown>[] = [];
  let valid = true;
  raw.forEach((entry, index) => {
    if (!isObject(entry) || !isText(entry.id) || !isText(entry.ref) || typeof entry.snapshot !== "string") {
      problems.push(at(`/evidence/${index}`, "change-envelope.invalid-evidence", "An evidence entry needs a non-empty `id` and `ref` and a `snapshot` id."));
      valid = false;
      return;
    }
    const id = entry.id.trim();
    if (ids.has(id)) {
      problems.push(at(`/evidence/${index}/id`, "change-envelope.duplicate-id", `Evidence id \`${id}\` is used twice; keep one entry.`));
      valid = false;
      return;
    }
    ids.add(id);
    kept.push({ id, ref: entry.ref.trim(), snapshot: entry.snapshot });
  });
  return valid ? kept.sort((a, b) => byCode(String(a.id), String(b.id))) : undefined;
}

/** Sorts acceptance checks, refuses a duplicate id, and refuses a citation to evidence the envelope does not carry. */
function normalizeAcceptance(
  raw: unknown,
  evidence: readonly Record<string, unknown>[],
  problems: IndependentProblem[],
): readonly Record<string, unknown>[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) {
    problems.push(at("/acceptance", "change-envelope.empty", "`acceptance` must not be empty."));
    return undefined;
  }
  const known = new Set(evidence.map((entry) => String(entry.id)));
  const ids = new Set<string>();
  const kept: Record<string, unknown>[] = [];
  let valid = true;
  raw.forEach((entry, index) => {
    if (!isObject(entry) || !isText(entry.id) || !isText(entry.statement) || !isText(entry.check)) {
      problems.push(at(`/acceptance/${index}`, "change-envelope.invalid-acceptance", "An acceptance entry needs a non-empty `id`, `statement`, and `check`."));
      valid = false;
      return;
    }
    const id = entry.id.trim();
    if (ids.has(id)) {
      problems.push(at(`/acceptance/${index}/id`, "change-envelope.duplicate-id", `Acceptance id \`${id}\` is used twice; keep one entry.`));
      valid = false;
      return;
    }
    ids.add(id);
    const cited: string[] = [];
    if (entry.evidence !== undefined) {
      if (!Array.isArray(entry.evidence)) {
        problems.push(at(`/acceptance/${index}/evidence`, "change-envelope.invalid-acceptance", "`acceptance.evidence` must be a list of evidence ids."));
        valid = false;
        return;
      }
      for (const reference of entry.evidence) {
        const value = isText(reference) ? reference.trim() : "";
        if (!known.has(value)) {
          problems.push(at(`/acceptance/${index}/evidence`, "change-envelope.evidence-unknown", `Acceptance \`${id}\` cites evidence \`${value}\`, which is not in \`evidence\`.`));
          valid = false;
        } else {
          cited.push(value);
        }
      }
    }
    kept.push({
      id,
      statement: entry.statement.trim(),
      check: entry.check.trim(),
      ...(entry.evidence === undefined ? {} : { evidence: cited.sort(byCode) }),
    });
  });
  return valid ? kept.sort((a, b) => byCode(String(a.id), String(b.id))) : undefined;
}

/** The files a bundle wrapper names, keyed by path, or the wrapper problem that stopped the read. */
function wrapperFiles(value: Record<string, unknown>): { readonly files: Map<string, string> } | { readonly problem: IndependentProblem } {
  const files = new Map<string, string>();
  if (value.files === undefined) return { files };
  if (!isObject(value.files)) {
    return { problem: at("/files", "change-conformance.invalid-fixture", "`files` must be a map from entry path to UTF-8 text.") };
  }
  for (const [path, text] of Object.entries(value.files)) {
    if (typeof text !== "string") {
      return { problem: at(`/files/${pointer(path)}`, "change-conformance.invalid-fixture", "Every entry in `files` must be UTF-8 text.") };
    }
    files.set(path, text);
  }
  return { files };
}

/**
 * An independent consumer for the Portable Knowledge Bundle (#2179, #2180): it reads the manifest, checks its keys,
 * version, digest, sorted entries, and references, then hashes every file it names. Content is hashed as bytes and
 * never parsed, so a bundle that fails any check is refused whole, exactly as the engine refuses it.
 */
export function independentConsumeBundle(document: unknown, files: ReadonlyMap<string, string | Uint8Array>): IndependentConsumeResult {
  if (!isObject(document)) return { problems: [at("", "knowledge-bundle.type", "A bundle must be a JSON object.")] };
  const problems: IndependentProblem[] = [];

  for (const key of Object.keys(document)) {
    if (BUNDLE_KEYS.includes(key)) continue;
    problems.push(at(`/${pointer(key)}`, "knowledge-bundle.unknown-key", `Unknown field \`${key}\`; remove it or use a field version 1 names.`));
  }
  if (document.version !== 1) {
    problems.push(at("/version", "knowledge-bundle.version", "Only knowledge-bundle version 1 is supported; set `version` to 1."));
  }
  if (typeof document.id !== "string" || !HASH.test(document.id)) {
    problems.push(at("/id", "knowledge-bundle.invalid-entry", "The bundle id must be a lowercase SHA-256."));
  }
  const source = bundleSource(document.source, problems);
  const policy = bundlePolicy(document.policy, problems);
  const graph = bundleReference(document.graph, "/graph", GRAPH_FILE, problems);
  const evidence = bundleReference(document.evidence, "/evidence", EVIDENCE_FILE, problems);
  // Entries depend on the policy, because a public bundle may carry no restricted entry.
  const entries = policy === undefined ? undefined : bundleEntries(document.entries, policy, problems);
  const artifacts = bundleArtifacts(document.artifacts, problems);
  if (source === undefined || policy === undefined || graph === undefined || evidence === undefined
    || entries === undefined || artifacts === undefined) {
    return { problems };
  }

  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const references: readonly [string, { path: string; sha256: string }][] = [
    ["/graph", graph],
    ["/evidence", evidence],
    ...artifacts.map((reference, index) => [`/artifacts/${index}`, reference] as [string, { path: string; sha256: string }]),
  ];
  for (const [path, reference] of references) {
    const entry = byPath.get(reference.path);
    if (entry === undefined) {
      problems.push(at(path, "knowledge-bundle.invalid-ref", `\`${reference.path}\` names no entry; add the file or remove the reference.`));
    } else if (entry.sha256 !== reference.sha256) {
      problems.push(at(`${path}/sha256`, "knowledge-bundle.invalid-ref", `\`${reference.path}\` hashes to ${entry.sha256}, not ${reference.sha256}.`));
    }
  }
  if (problems.length > 0) return { problems };

  const { id, ...body } = document;
  const derived = digest(independentCanonicalJson(body));
  if (derived !== id) {
    problems.push(at("/id", "knowledge-bundle.digest", `The bundle id is ${String(id)}, but its body hashes to ${derived}; build the bundle again.`));
    return { problems };
  }

  entries.forEach((entry, index) => {
    const content = files.get(entry.path);
    if (content === undefined) {
      problems.push(at(`/entries/${index}`, "knowledge-bundle.missing-content", `\`${entry.path}\` is named by the manifest but missing from the bundle.`));
      return;
    }
    const bytes = bytesOf(content);
    if (bytes.length !== entry.bytes) {
      problems.push(at(`/entries/${index}/bytes`, "knowledge-bundle.content-mismatch", `\`${entry.path}\` has ${bytes.length} bytes, not ${entry.bytes}; restore the original bytes.`));
      return;
    }
    const hash = digest(bytes);
    if (hash !== entry.sha256) {
      problems.push(at(`/entries/${index}/sha256`, "knowledge-bundle.content-mismatch", `\`${entry.path}\` hashes to ${hash}, not ${entry.sha256}; restore the original bytes.`));
    }
  });
  if (problems.length > 0) return { problems };
  return { id: derived, problems, bundle: { policy: { public: policy.public }, entries: entries.map((entry) => ({ visibility: entry.visibility })) } };
}

/** Validates a bundle's source identity and snapshot, or records why it cannot. */
function bundleSource(raw: unknown, problems: IndependentProblem[]): Record<string, unknown> | undefined {
  if (!isObject(raw) || !isObject(raw.identity)) {
    problems.push(at("/source", "knowledge-bundle.type", "`source` must be an object with an identity and a snapshot."));
    return undefined;
  }
  const identity = raw.identity;
  let valid = true;
  if (!isText(identity.id)) {
    problems.push(at("/source/identity/id", "knowledge-bundle.invalid-source", "`source.identity.id` must be lowercase words joined by dashes."));
    valid = false;
  }
  if (typeof identity.commit !== "string" || !COMMIT.test(identity.commit)) {
    problems.push(at("/source/identity/commit", "knowledge-bundle.invalid-source", "`source.identity.commit` must be 7 to 64 lowercase hexadecimal characters."));
    valid = false;
  }
  if (typeof identity.build !== "string" || !HASH.test(identity.build)) {
    problems.push(at("/source/identity/build", "knowledge-bundle.invalid-source", "`source.identity.build` must be a lowercase SHA-256."));
    valid = false;
  }
  if (!isText(raw.snapshot)) {
    problems.push(at("/source/snapshot", "knowledge-bundle.invalid-source", "`source.snapshot` must be a non-empty snapshot id."));
    valid = false;
  }
  return valid ? { identity: { id: identity.id, commit: identity.commit, build: identity.build }, snapshot: (raw.snapshot as string).trim() } : undefined;
}

/** Validates the visibility policy and requires audiences exactly when the bundle is not public. */
function bundlePolicy(raw: unknown, problems: IndependentProblem[]): { public: boolean; audiences: string[] } | undefined {
  if (!isObject(raw)) {
    problems.push(at("/policy", "knowledge-bundle.type", "`policy` must be an object with `public` and `audiences`."));
    return undefined;
  }
  if (typeof raw.public !== "boolean") {
    problems.push(at("/policy/public", "knowledge-bundle.invalid-policy", "`policy.public` must be true or false."));
    return undefined;
  }
  if (!Array.isArray(raw.audiences)) {
    problems.push(at("/policy/audiences", "knowledge-bundle.invalid-policy", "`policy.audiences` must be a list."));
    return undefined;
  }
  const audiences: string[] = [];
  const seen = new Set<string>();
  let valid = true;
  raw.audiences.forEach((entry, index) => {
    if (!isText(entry)) {
      problems.push(at(`/policy/audiences/${index}`, "knowledge-bundle.invalid-policy", "An audience must be a non-empty string."));
      valid = false;
    } else if (seen.has(entry)) {
      problems.push(at(`/policy/audiences/${index}`, "knowledge-bundle.invalid-policy", `The audience "${entry}" is listed twice; keep one copy.`));
      valid = false;
    } else {
      seen.add(entry);
      audiences.push(entry);
    }
  });
  if (raw.public && audiences.length > 0) {
    problems.push(at("/policy/audiences", "knowledge-bundle.invalid-policy", "A public bundle cannot name audiences; remove them or set `policy.public` to false."));
    valid = false;
  }
  if (!raw.public && audiences.length === 0) {
    problems.push(at("/policy/audiences", "knowledge-bundle.invalid-policy", "A bundle that is not public needs at least one audience."));
    valid = false;
  }
  return valid ? { public: raw.public, audiences: audiences.sort(byCode) } : undefined;
}

/** Reads one reference and requires it to name the manifest's fixed document. */
function bundleReference(raw: unknown, path: string, name: string, problems: IndependentProblem[]): { path: string; sha256: string } | undefined {
  if (!isObject(raw)) {
    problems.push(at(path, "knowledge-bundle.type", "A reference must be an object with `path` and `sha256`."));
    return undefined;
  }
  let valid = true;
  if (typeof raw.path !== "string" || !isRelativePath(raw.path)) {
    problems.push(at(`${path}/path`, "knowledge-bundle.invalid-path", "A reference path must be relative, use forward slashes, and have no `..` segment."));
    valid = false;
  } else if (raw.path !== name) {
    problems.push(at(`${path}/path`, "knowledge-bundle.invalid-ref", `\`${path.slice(1)}\` must name \`${name}\`.`));
    valid = false;
  }
  if (typeof raw.sha256 !== "string" || !HASH.test(raw.sha256)) {
    problems.push(at(`${path}/sha256`, "knowledge-bundle.invalid-entry", "A reference sha256 must be a lowercase SHA-256."));
    valid = false;
  }
  return valid ? { path: raw.path as string, sha256: raw.sha256 as string } : undefined;
}

/** One validated bundle entry. */
interface ValidEntry {
  readonly path: string;
  readonly mediaType: string;
  readonly visibility: "public" | "restricted";
  readonly sha256: string;
  readonly bytes: number;
}

/** Validates every entry, refusing a duplicate, an unsorted list, a bad path, media type, or visibility. */
function bundleEntries(raw: unknown, policy: { public: boolean; audiences: string[] }, problems: IndependentProblem[]): readonly ValidEntry[] | undefined {
  if (!Array.isArray(raw)) {
    problems.push(at("/entries", "knowledge-bundle.type", "`entries` must be a list."));
    return undefined;
  }
  const entries: ValidEntry[] = [];
  const seen = new Set<string>();
  let valid = true;
  raw.forEach((entry, index) => {
    const path = `/entries/${index}`;
    if (!isObject(entry)) {
      problems.push(at(path, "knowledge-bundle.type", "An entry must be an object with `path`, `mediaType`, `visibility`, `sha256`, and `bytes`."));
      valid = false;
      return;
    }
    let ok = true;
    if (typeof entry.path !== "string" || !isRelativePath(entry.path)) {
      problems.push(at(`${path}/path`, "knowledge-bundle.invalid-path", "An entry path must be relative, use forward slashes, and have no `..` segment."));
      ok = false;
    }
    if (typeof entry.mediaType !== "string" || !MEDIA_TYPES.includes(entry.mediaType)) {
      problems.push(at(`${path}/mediaType`, "knowledge-bundle.invalid-media-type", `A media type must be one of ${MEDIA_TYPES.join(", ")}.`));
      ok = false;
    }
    if (entry.visibility !== "public" && entry.visibility !== "restricted") {
      problems.push(at(`${path}/visibility`, "knowledge-bundle.invalid-visibility", "A visibility must be `public` or `restricted`."));
      ok = false;
    } else if (policy.public && entry.visibility !== "public") {
      problems.push(at(`${path}/visibility`, "knowledge-bundle.invalid-policy", "A public bundle cannot carry a restricted entry; omit it instead."));
      ok = false;
    }
    if (typeof entry.sha256 !== "string" || !HASH.test(entry.sha256)) {
      problems.push(at(`${path}/sha256`, "knowledge-bundle.invalid-entry", "An entry sha256 must be a lowercase SHA-256."));
      ok = false;
    }
    if (!Number.isSafeInteger(entry.bytes) || (entry.bytes as number) < 0) {
      problems.push(at(`${path}/bytes`, "knowledge-bundle.invalid-entry", "An entry's `bytes` must be a non-negative integer."));
      ok = false;
    }
    if (typeof entry.path === "string" && seen.has(entry.path)) {
      problems.push(at(`${path}/path`, "knowledge-bundle.duplicate-path", `\`${entry.path}\` is listed twice; keep one entry.`));
      ok = false;
    } else if (typeof entry.path === "string") {
      seen.add(entry.path);
    }
    if (typeof entry.path === "string" && entries.length > 0 && byCode(entries[entries.length - 1]!.path, entry.path) >= 0) {
      problems.push(at(`${path}/path`, "knowledge-bundle.unsorted", "`entries` must be sorted by path; sort them and build the id again."));
      ok = false;
    }
    if (!ok) {
      valid = false;
      return;
    }
    entries.push({
      path: entry.path as string,
      mediaType: entry.mediaType as string,
      visibility: entry.visibility as "public" | "restricted",
      sha256: entry.sha256 as string,
      bytes: entry.bytes as number,
    });
  });
  return valid ? entries : undefined;
}

/** Validates the artifact references and requires them to be sorted without duplicates. */
function bundleArtifacts(raw: unknown, problems: IndependentProblem[]): readonly { path: string; sha256: string }[] | undefined {
  if (!Array.isArray(raw)) {
    problems.push(at("/artifacts", "knowledge-bundle.type", "`artifacts` must be a list."));
    return undefined;
  }
  const artifacts: { path: string; sha256: string }[] = [];
  let valid = true;
  raw.forEach((entry, index) => {
    const path = `/artifacts/${index}`;
    if (!isObject(entry)) {
      problems.push(at(path, "knowledge-bundle.type", "An artifact must be an object with `path` and `sha256`."));
      valid = false;
      return;
    }
    let ok = true;
    if (typeof entry.path !== "string" || !isRelativePath(entry.path)) {
      problems.push(at(`${path}/path`, "knowledge-bundle.invalid-path", "An artifact path must be relative, use forward slashes, and have no `..` segment."));
      ok = false;
    }
    if (typeof entry.sha256 !== "string" || !HASH.test(entry.sha256)) {
      problems.push(at(`${path}/sha256`, "knowledge-bundle.invalid-entry", "An artifact sha256 must be a lowercase SHA-256."));
      ok = false;
    }
    if (typeof entry.path === "string" && artifacts.length > 0 && byCode(artifacts[artifacts.length - 1]!.path, entry.path) >= 0) {
      problems.push(at(`${path}/path`, "knowledge-bundle.unsorted", "`artifacts` must be sorted by path; sort them and build the id again."));
      ok = false;
    }
    if (!ok) {
      valid = false;
      return;
    }
    artifacts.push({ path: entry.path as string, sha256: entry.sha256 as string });
  });
  return valid ? artifacts : undefined;
}

/** Verifies a bundle wrapper (`{ document, files }`) through the independent consumer. */
export function independentConsumeBundleWrapper(value: unknown): IndependentConsumeResult {
  if (!isObject(value) || !("document" in value) || !isObject(value.document)) {
    return { problems: [at("", "change-conformance.invalid-fixture", "A bundle fixture needs a `document` object and a `files` map from path to text.")] };
  }
  const parsed = wrapperFiles(value);
  if ("problem" in parsed) return { problems: [parsed.problem] };
  return independentConsumeBundle(value.document, parsed.files);
}
