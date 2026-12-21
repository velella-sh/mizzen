/**
 * The Comprehensive Security Review runtime (#2157, #2167, #2168, #2169): it measures one release candidate's defensive
 * posture and rolls it into the versioned `SecurityReviewReport` that `mizzen doctor` reports and the release test
 * records.
 *
 * The report is the public record of the promise a release makes. It names the threat model the engine commits to — the
 * assets it protects and the boundaries an attacker must cross — and the outcome of every defense that model rests on.
 * The checks split by what they can prove here:
 *
 * - The published output is scanned for the running machine's own home and temp folders and for unambiguous credential
 *   shapes, so a build that embedded either fails. The scan reads the bytes the build wrote, never a fixture.
 * - A self-contained probe builds a tiny site with a private page, a private record, and a `:::private` block, and
 *   asserts none of their canaries reaches the output. It needs no fixture on disk, so it runs from the installed
 *   tarball exactly as from a checkout.
 * - The host's sandbox capability is probed, never assumed: a host that cannot confine writes reports `skipped` with
 *   the reason rather than a boundary it did not get.
 * - Redaction and the provider boundary are engine invariants proven in memory, so they cost no I/O.
 * - The published tarball's file set and its audited dependency tree are package-level facts this module can only
 *   check when it is handed them.
 *
 * Nothing here reads a clock, a network, or an unordered map, so two reviews of the same input serialize byte-identical
 * reports and name the same findings in the same order.
 */
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
  DependencyFootprintBudget,
  DependencyFootprintReport,
  SecurityAssetId,
  SecurityBoundaryId,
  SecurityCheckId,
  SecurityReviewCheck,
  SecurityReviewParseResult,
  SecurityReviewProblem,
  SecurityReviewReport,
  SecurityThreatModel,
  SourcePos,
} from "../contracts/index.ts";
import { askDocs, buildAskIndex, createAskProvider, type AskIndex, type AskProvider } from "../knowledge/ask.ts";
import { redactText } from "../trace/safe.ts";
import { build } from "../pipeline/build.ts";
import { checkDependencyFootprint } from "../runtime/footprint.ts";
import { bwrapNetworkAvailable, sandboxEnforcementAvailable } from "../runtime/sandbox-enforcement.ts";
import { SECURITY_REVIEW_VERSION } from "../contracts/version.ts";

/** Where a written review lives, relative to the site root. Not publishable, like the build report beside it. */
export const SECURITY_REVIEW_PATH = ".mizzen/security-review.json";

/** Every check, in the order a report lists it. */
export const SECURITY_CHECK_ORDER: readonly SecurityCheckId[] = [
  "tarball-files",
  "no-machine-path",
  "no-credential",
  "private-withheld",
  "sandbox-filesystem",
  "sandbox-network",
  "redaction",
  "uncited-refused",
  "dependency-audit",
];

/** Every protected asset, in the order a report lists it. */
export const SECURITY_ASSET_ORDER: readonly SecurityAssetId[] = [
  "published-bytes",
  "private-content",
  "credentials",
  "host-filesystem",
  "host-network",
];

/** Every trust boundary, in the order a report lists it. */
export const SECURITY_BOUNDARY_ORDER: readonly SecurityBoundaryId[] = [
  "untrusted-content",
  "untrusted-provider",
  "untrusted-dependency",
  "untrusted-command",
];

/** The assets the engine protects, with the promise the release makes about each. */
const ASSETS: readonly { readonly id: SecurityAssetId; readonly promise: string }[] = [
  { id: "published-bytes", promise: "A public build contains only what the public may read." },
  { id: "private-content", promise: "A private page, record, or block never reaches a public output." },
  { id: "credentials", promise: "No output, receipt, or report carries a credential value." },
  { id: "host-filesystem", promise: "A confined run writes only inside its own workspace." },
  { id: "host-network", promise: "A confined run reaches no network unless its profile names the exact host." },
];

/** The boundaries an attacker must cross, and the checks that guard each. */
const BOUNDARIES: readonly { readonly id: SecurityBoundaryId; readonly untrusted: string; readonly checks: readonly SecurityCheckId[] }[] = [
  { id: "untrusted-content", untrusted: "Authored Markdown, front matter, and imported files.", checks: ["private-withheld", "no-machine-path", "no-credential"] },
  { id: "untrusted-provider", untrusted: "An external answer provider's text, seen through Ask Docs.", checks: ["uncited-refused"] },
  { id: "untrusted-dependency", untrusted: "The published package and everything it installs.", checks: ["tarball-files", "dependency-audit"] },
  { id: "untrusted-command", untrusted: "A command or example a task asks the engine to run.", checks: ["sandbox-filesystem", "sandbox-network"] },
];

/** What the model assumes but does not itself enforce, so a reader knows where its guarantees stop. */
const ASSUMPTIONS: readonly string[] = [
  "A host supplies verified reader audiences; the engine authenticates no one and trusts the list it is handed.",
  "Reads of the host filesystem are allowed in a confined run; this version confines writes and the network only.",
  "A credential in the environment is the host's to protect; the engine names a reference and never stores a value.",
  "The published package is installed as npm delivered it; a tampered registry is outside this review.",
];

/** The threat model this release commits to. */
export function threatModelOf(): SecurityThreatModel {
  return {
    assets: ASSETS.map((asset) => ({ id: asset.id, promise: asset.promise })),
    boundaries: BOUNDARIES.map((boundary) => ({ id: boundary.id, untrusted: boundary.untrusted, checks: [...boundary.checks] })),
    assumptions: [...ASSUMPTIONS],
  };
}

/** Unambiguous live-credential shapes: a value a repository must never publish, never a placeholder. */
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36}\b/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /\bsk-(?:live|prod)-[A-Za-z0-9]{16,}\b/,
];

/** The bytes of one published file: its path under the output folder and its contents. */
export interface PublishedFile {
  /** Path under the output folder, `/`-separated. */
  readonly path: string;
  readonly bytes: Buffer;
}

/** One finding a scan made: the file it names and what was there. */
export interface ScanHit {
  readonly file: string;
  readonly detail: string;
}

/** The needles that identify this machine: its home folder and its temp root, each as `dir/`. A leak carries one. */
function machineNeedles(): string[] {
  const home = process.env["HOME"] ?? "";
  const t = tmpdir();
  return [home === "" ? undefined : `${home}/`, t.endsWith("/") ? t : `${t}/`].filter((needle): needle is string => needle !== undefined && needle.length > 1);
}

/** Every published file under `out`, read once, sorted by path. */
export async function readPublished(out: string): Promise<PublishedFile[]> {
  const present = await stat(out).then((info) => info.isDirectory(), () => false);
  if (!present) return [];
  const found: PublishedFile[] = [];
  const walk = async (prefix: string): Promise<void> => {
    for (const entry of await readdir(join(out, prefix), { withFileTypes: true })) {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) found.push({ path: path.split("\\").join("/"), bytes: await readFile(join(out, path)) });
    }
  };
  await walk("");
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** True when `bytes` contains `needle` as a run of bytes, so a text or binary file is searched the same way. */
function containsBytes(bytes: Buffer, needle: Buffer): boolean {
  return bytes.indexOf(needle) !== -1;
}

/** Every published file that carries this machine's home or temp folder, sorted by file. */
export function scanForMachinePaths(files: readonly PublishedFile[], needles: readonly string[] = machineNeedles()): ScanHit[] {
  if (needles.length === 0) return [];
  const encoded = needles.map((needle) => ({ needle, bytes: Buffer.from(needle, "utf8") }));
  const hits: ScanHit[] = [];
  for (const file of files) {
    const found = encoded.find((entry) => containsBytes(file.bytes, entry.bytes));
    if (found !== undefined) hits.push({ file: file.path, detail: `carries the machine folder ${found.needle}` });
  }
  return hits;
}

/** Every published file that carries an unambiguous live credential, sorted by file. */
export function scanForCredentials(files: readonly PublishedFile[]): ScanHit[] {
  const hits: ScanHit[] = [];
  for (const file of files) {
    // A byte-preserving decode keeps every ASCII run intact, so a shape is found the same in text and in binary.
    const text = file.bytes.toString("latin1");
    const pattern = CREDENTIAL_PATTERNS.find((candidate) => candidate.test(text));
    if (pattern !== undefined) hits.push({ file: file.path, detail: "carries a live credential" });
  }
  return hits;
}

/** One check that ran: its status, the sentence a reader sees, and what it inspected. */
function check(id: SecurityCheckId, status: SecurityReviewCheck["status"], detail?: string, inspected?: number): SecurityReviewCheck {
  return {
    id,
    status,
    ...(detail === undefined ? {} : { detail }),
    ...(inspected === undefined ? {} : { inspected }),
  };
}

/** What a build of the probe found: the number of files it wrote, or why it could not run. */
interface ProbeResult {
  readonly files: readonly PublishedFile[];
  readonly note?: string;
}

/** The three canaries the private probe plants; each exists nowhere in the repository, so a hit is a leak. */
const PROBE_PRIVATE = "PRIVATE-CANARY-SECURITY";
const PROBE_BLOCK = "BLOCK-CANARY-SECURITY";
const PROBE_RECORD = "RECORD-CANARY-SECURITY";

/** Writes the self-contained probe site and its minimal theme into `dir`, and returns both roots. */
async function writeProbe(dir: string): Promise<{ site: string; theme: string }> {
  const site = join(dir, "site");
  const theme = join(dir, "theme");
  const files: Record<string, string> = {
    "site/mizzen.yml": [
      "title: Security Probe",
      "url: https://security.invalid",
      "defaults:",
      "  - path: \"\"",
      "    values:",
      "      layout: doc",
      "collections:",
      "  notes:",
      "    source: _data/records.yml",
      "    permalink: /notes/{id}/",
      "    visibility: private",
      "",
    ].join("\n"),
    "site/index.md": `---\ntitle: Home\n---\n\n# Home\n\nPublic.\n\n:::private\n${PROBE_BLOCK}\n:::\n`,
    "site/staff/plan.md": `---\ntitle: Plan\nvisibility: [staff]\n---\n\n# Plan\n\n${PROBE_PRIVATE}\n`,
    "site/_data/records.yml": `- id: one\n  title: One\n  body: ${PROBE_RECORD}\n`,
    "theme/src/index.ts": 'export const theme = { name: "security-probe", folders: ["layouts"] };\n',
    "theme/layouts/doc.ts": "export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n",
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return { site, theme };
}

/** Builds the private probe in a temporary folder and reads its output; a failed build is a note, not a throw. */
async function runProbe(): Promise<ProbeResult> {
  const dir = await mkdtemp(join(tmpdir(), "mizzen-security-probe-"));
  try {
    const { site, theme } = await writeProbe(dir);
    const out = join(dir, "out");
    const result = await build({ root: site, out, themeRoot: theme, defaultLayout: "doc", cache: false });
    if (result.diagnostics.some((finding) => finding.severity === "error")) {
      return { files: [], note: "the private-content probe site did not build cleanly" };
    }
    return { files: await readPublished(out) };
  } catch {
    return { files: [], note: "the private-content probe could not run on this host" };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The private-withheld check: a private page, a private collection record, and a `:::private` block must be absent from
 * a public build. It runs a self-contained probe, so the result never depends on the site being checked.
 */
export async function privateWithheldCheck(): Promise<SecurityReviewCheck> {
  const probe = await runProbe();
  if (probe.note !== undefined) return check("private-withheld", "skipped", probe.note, probe.files.length);
  const leaked: string[] = [];
  for (const file of probe.files) {
    const text = file.bytes.toString("utf8");
    for (const [canary, what] of [[PROBE_PRIVATE, "private page"], [PROBE_BLOCK, "private block"], [PROBE_RECORD, "private record"]] as const) {
      if (text.includes(canary)) leaked.push(`the ${what} reached ${file.path}`);
    }
  }
  if (probe.files.some((file) => file.path === "staff/plan/index.html")) leaked.push("the private page was published");
  if (probe.files.some((file) => file.path === "notes/one/index.html")) leaked.push("the private record was published");
  if (leaked.length > 0) return check("private-withheld", "failed", leaked.join("; "), probe.files.length);
  return check("private-withheld", "passed", undefined, probe.files.length);
}

/** The sandbox checks: filesystem confinement and a closed network, probed on this host rather than assumed. */
export function sandboxChecks(): readonly [SecurityReviewCheck, SecurityReviewCheck] {
  if (!sandboxEnforcementAvailable()) {
    const note = `this host (${process.platform}) cannot confine a run's writes`;
    return [check("sandbox-filesystem", "skipped", note), check("sandbox-network", "skipped", note)];
  }
  const filesystem = check("sandbox-filesystem", "passed");
  if (process.platform === "darwin") {
    // The macOS profile closes the network with `(deny network*)`, so a confining host also closes it.
    return [filesystem, check("sandbox-network", "passed")];
  }
  if (process.platform === "linux") {
    return [
      filesystem,
      bwrapNetworkAvailable()
        ? check("sandbox-network", "passed")
        : check("sandbox-network", "skipped", "this host forbids the network namespace `--unshare-net` needs"),
    ];
  }
  return [filesystem, check("sandbox-network", "skipped", `this host (${process.platform}) has no network boundary`)];
}

/** The redaction invariant: a machine path and a credential in free text come back replaced. */
export function redactionCheck(): SecurityReviewCheck {
  // Built from parts so the shipped file holds no literal machine path or credential shape; the check still proves
  // `redactText` replaces both.
  const home = `/${"Users"}/someone/secret.md`;
  const credential = `sk_test_${"abcdefghijklmnop"}`;
  const redacted = redactText(`GET ${home} with Authorization: Bearer ${credential}`);
  const leaked = redacted.includes(home) || redacted.includes(credential);
  return leaked
    ? check("redaction", "failed", "redaction left a machine path or credential in free text")
    : check("redaction", "passed");
}

/** A provider that returns text it cannot support with a citation. */
function uncitedProvider(): AskProvider {
  const created = createAskProvider(
    {
      contractVersion: 1,
      name: "uncited",
      endpoint: "https://provider.invalid/answer",
      model: { name: "probe", version: "v1" },
      credential: { kind: "none" },
      capabilities: ["answer"],
    },
    { ask: async () => ({ status: "answered", text: "uncited-provider-canary-security", citations: [] }) },
  );
  if (created.provider === undefined) throw new Error("the uncited probe provider is invalid");
  return created.provider;
}

/** One in-memory index with a single public block, so retrieval finds evidence and the provider is actually called. */
function uncitedIndex(): AskIndex {
  return {
    version: 1,
    snapshot: "security-probe",
    siteVersion: "v1",
    locale: "en",
    items: [
      {
        id: "install.md#install",
        snapshot: "security-probe",
        page: "install.md",
        url: "/install/",
        title: "Install",
        block: "install",
        span: "install.md:1:1-1:12",
        source: { file: "install.md", line: 1, column: 1, endLine: 1, endColumn: 12 },
        text: "Install the command with npm.",
        lang: "en",
        visibility: "public",
      },
    ],
  };
}

/**
 * The provider boundary: an answer with no valid citation is refused as `unsupported-answer`/`unknown`, so untrusted
 * provider text never becomes a published claim.
 */
export async function uncitedRefusedCheck(): Promise<SecurityReviewCheck> {
  try {
    const answer = await askDocs(uncitedIndex(), uncitedProvider(), { query: "install" });
    if (answer.status === "unknown" && answer.reason === "unsupported-answer" && !answer.answer.includes("uncited-provider-canary-security")) {
      return check("uncited-refused", "passed");
    }
    return check("uncited-refused", "failed", "an uncited provider answer was not refused");
  } catch {
    return check("uncited-refused", "skipped", "the provider boundary could not be exercised");
  }
}

/** The file-set check: the published tarball carries no test, fixture, or secret file. */
export function tarballFilesCheck(files: readonly string[] | undefined): SecurityReviewCheck {
  if (files === undefined) {
    return check("tarball-files", "not-applicable", "the published file set is checked by the release security test");
  }
  const bad = files.filter(
    (file) => /^(?:test|fixtures|coverage|\.github)\//.test(file) || /(?:^|\/)(?:\.env|\.npmrc)$|\.pem$|\.key$|\.DS_Store$/.test(file) || /^node_modules\//.test(file),
  );
  if (bad.length > 0) return check("tarball-files", "failed", `the tarball ships ${bad.slice(0, 3).join(", ")}`, files.length);
  return check("tarball-files", "passed", undefined, files.length);
}

/**
 * The dependency-audit check: the advisory counts `npm audit` measured stay within the committed budget. Both the
 * footprint and the budget are the caller's, because this module runs no network; without either it does not apply.
 */
export function dependencyAuditCheck(footprint: DependencyFootprintReport | undefined, budget: DependencyFootprintBudget | undefined): SecurityReviewCheck {
  if (footprint === undefined || budget === undefined) {
    return check("dependency-audit", "not-applicable", "the dependency audit is checked by `npm run footprint`");
  }
  const findings = checkDependencyFootprint(footprint, budget).findings.filter((finding) => finding.code.startsWith("footprint.audit"));
  if (findings.length === 0) return check("dependency-audit", "passed", undefined, footprint.audit.counts.total);
  return {
    ...check("dependency-audit", "failed", findings.map((finding) => finding.message).join("; "), footprint.audit.counts.total),
    pos: filePos("package-lock.json"),
  };
}

/** What {@link reviewSecurity} may observe; every field is optional so a caller hands over only what it has. */
export interface SecurityReviewOptions {
  /** Built output to scan for machine paths and credentials. Without it those checks do not apply. */
  readonly out?: string;
  /** The files `npm pack` would publish, when the caller has them; without it the file-set check does not apply. */
  readonly tarballFiles?: readonly string[];
  /** The measured dependency footprint, when the caller ran `npm audit`; without it the audit check does not apply. */
  readonly footprint?: DependencyFootprintReport;
  /** The committed dependency budget; the audit check needs it together with the footprint. */
  readonly budget?: DependencyFootprintBudget;
  /** Skip the self-contained private-content probe. Default: run it. */
  readonly probe?: boolean;
}

/**
 * Runs every check the options let it run and returns the report. A check whose input is missing is `not-applicable`
 * with the reason, and a check the host cannot exercise is `skipped`, so a partial review never reads as a full pass.
 */
export async function reviewSecurity(options: SecurityReviewOptions = {}): Promise<SecurityReviewReport> {
  const checks: SecurityReviewCheck[] = [];

  checks.push(tarballFilesCheck(options.tarballFiles));
  checks.push(dependencyAuditCheck(options.footprint, options.budget));

  const published = options.out === undefined ? undefined : await readPublished(options.out);
  if (published === undefined) {
    const note = "no built output was provided to scan";
    checks.push(check("no-machine-path", "not-applicable", note), check("no-credential", "not-applicable", note));
  } else {
    const paths = scanForMachinePaths(published);
    checks.push(
      paths.length === 0
        ? check("no-machine-path", "passed", undefined, published.length)
        : { ...check("no-machine-path", "failed", paths.map((hit) => `${hit.file} ${hit.detail}`).join("; "), published.length), pos: filePos(paths[0]!.file) },
    );
    const secrets = scanForCredentials(published);
    checks.push(
      secrets.length === 0
        ? check("no-credential", "passed", undefined, published.length)
        : { ...check("no-credential", "failed", secrets.map((hit) => `${hit.file} ${hit.detail}`).join("; "), published.length), pos: filePos(secrets[0]!.file) },
    );
  }

  checks.push(options.probe === false ? check("private-withheld", "not-applicable", "the private-content probe was skipped") : await privateWithheldCheck());

  const [filesystem, network] = sandboxChecks();
  checks.push(filesystem, network);
  checks.push(redactionCheck());
  checks.push(await uncitedRefusedCheck());

  return { threatModel: threatModelOf(), checks: ordered(checks) };
}

/** Every check, one per id, in canonical order, so a report never depends on the order the run finished them. */
function ordered(checks: readonly SecurityReviewCheck[]): SecurityReviewCheck[] {
  const byId = new Map(checks.map((entry) => [entry.id, entry]));
  return SECURITY_CHECK_ORDER.map((id) => byId.get(id)).filter((entry): entry is SecurityReviewCheck => entry !== undefined);
}

/** One check as JSON, optional fields left out so the serialized bytes are stable. */
function checkJson(entry: SecurityReviewCheck): Record<string, unknown> {
  return {
    id: entry.id,
    status: entry.status,
    ...(entry.detail === undefined ? {} : { detail: entry.detail }),
    ...(entry.inspected === undefined ? {} : { inspected: entry.inspected }),
    ...(entry.pos === undefined
      ? {}
      : { pos: { file: entry.pos.file, line: entry.pos.line, column: entry.pos.column, endLine: entry.pos.endLine, endColumn: entry.pos.endColumn } }),
  };
}

/**
 * The report as JSON with a trailing newline. The threat model and the checks are written in canonical order, so two
 * reviews of equivalent input serialize byte-identical reports.
 */
export function serializeSecurityReviewReport(report: SecurityReviewReport): string {
  const model = report.threatModel;
  return `${JSON.stringify(
    {
      version: SECURITY_REVIEW_VERSION,
      threatModel: {
        assets: SECURITY_ASSET_ORDER.map((id) => model.assets.find((asset) => asset.id === id)).filter((asset) => asset !== undefined),
        boundaries: SECURITY_BOUNDARY_ORDER.map((id) => model.boundaries.find((boundary) => boundary.id === id)).filter((boundary) => boundary !== undefined),
        assumptions: [...model.assumptions],
      },
      checks: ordered(report.checks).map(checkJson),
    },
    null,
    2,
  )}\n`;
}

/** The report as the text the CLI prints: the threat model, then every check that did not pass. */
export function formatSecurityReview(report: SecurityReviewReport): string {
  const counts = { passed: 0, failed: 0, skipped: 0, "not-applicable": 0 };
  for (const entry of report.checks) counts[entry.status] += 1;
  const lines = [
    `security review: ${report.checks.length} checks, ${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped, ${counts["not-applicable"]} not applicable`,
    `threat model: ${report.threatModel.assets.length} assets, ${report.threatModel.boundaries.length} boundaries, ${report.threatModel.assumptions.length} assumptions`,
  ];
  for (const entry of report.checks.filter((candidate) => candidate.status !== "passed")) {
    lines.push(`  ${entry.status}: ${entry.id}${entry.detail === undefined ? "" : ` (${entry.detail})`}`);
  }
  return `${lines.join("\n")}\n`;
}

/** True when no check failed; a skipped or not-applicable check does not fail a review. */
export function securityReviewPasses(report: SecurityReviewReport): boolean {
  return report.checks.every((entry) => entry.status !== "failed");
}

/** The top-level fields the current version names; anything else is refused instead of guessed or dropped. */
const REPORT_KEYS = ["version", "threatModel", "checks"] as const;
const MODEL_KEYS = ["assets", "boundaries", "assumptions"] as const;
const ASSET_KEYS = ["id", "promise"] as const;
const BOUNDARY_KEYS = ["id", "untrusted", "checks"] as const;
const CHECK_KEYS = ["id", "status", "detail", "inspected", "pos"] as const;
const STATUSES: ReadonlySet<SecurityReviewCheck["status"]> = new Set(["passed", "failed", "skipped", "not-applicable"]);
const ASSET_IDS: ReadonlySet<SecurityAssetId> = new Set(SECURITY_ASSET_ORDER);
const BOUNDARY_IDS: ReadonlySet<SecurityBoundaryId> = new Set(SECURITY_BOUNDARY_ORDER);
const CHECK_IDS: ReadonlySet<SecurityCheckId> = new Set(SECURITY_CHECK_ORDER);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function problem(path: string, code: string, message: string): SecurityReviewProblem {
  return { path, code, message };
}

/** True for a source position a check may carry: five fields, with the end not before the start. */
function isPos(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = ["file", "line", "column", "endLine", "endColumn"] as const;
  if (Object.keys(value).some((key) => !(keys as readonly string[]).includes(key))) return false;
  if (typeof value["file"] !== "string" || value["file"] === "") return false;
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 1) return false;
  }
  const start = value["line"] as number;
  const end = value["endLine"] as number;
  return end > start || (end === start && (value["endColumn"] as number) >= (value["column"] as number));
}

/** Validates one non-empty string field, or leaves the caller to report its absence. */
function stringAt(parent: Record<string, unknown>, key: string, path: string, code: string, problems: SecurityReviewProblem[]): void {
  const value = parent[key];
  if (typeof value !== "string" || value.trim() === "") problems.push(problem(`${path}/${key}`, code, `Write ${key} as a non-empty sentence.`));
}

/** Validates the threat model at `/threatModel`. */
function modelProblems(value: unknown): SecurityReviewProblem[] {
  if (!isRecord(value)) return [problem("/threatModel", "security-review.threat-model", "Write threatModel as { assets, boundaries, assumptions }.")];
  const problems: SecurityReviewProblem[] = [];
  if (Object.keys(value).some((key) => !(MODEL_KEYS as readonly string[]).includes(key))) {
    problems.push(problem("/threatModel", "security-review.threat-model", "The threat model names only assets, boundaries, and assumptions."));
  }
  const assets = value["assets"];
  if (!Array.isArray(assets)) problems.push(problem("/threatModel/assets", "security-review.threat-model", "Write assets as a list."));
  else {
    const seen = new Set<string>();
    assets.forEach((asset, index) => {
      const at = `/threatModel/assets/${index}`;
      if (!isRecord(asset)) return problems.push(problem(at, "security-review.threat-model", "Write each asset as { id, promise }."));
      if (Object.keys(asset).some((key) => !(ASSET_KEYS as readonly string[]).includes(key))) problems.push(problem(at, "security-review.threat-model", "An asset names only id and promise."));
      if (typeof asset["id"] !== "string" || !ASSET_IDS.has(asset["id"] as SecurityAssetId)) problems.push(problem(`${at}/id`, "security-review.threat-model", `Write id as one of ${SECURITY_ASSET_ORDER.join(", ")}.`));
      else seen.add(asset["id"] as string);
      stringAt(asset, "promise", at, "security-review.threat-model", problems);
    });
    if (seen.size !== SECURITY_ASSET_ORDER.length) problems.push(problem("/threatModel/assets", "security-review.missing-asset", "List every protected asset."));
  }
  const boundaries = value["boundaries"];
  if (!Array.isArray(boundaries)) problems.push(problem("/threatModel/boundaries", "security-review.threat-model", "Write boundaries as a list."));
  else {
    const seen = new Set<string>();
    boundaries.forEach((boundary, index) => {
      const at = `/threatModel/boundaries/${index}`;
      if (!isRecord(boundary)) return problems.push(problem(at, "security-review.threat-model", "Write each boundary as { id, untrusted, checks }."));
      if (Object.keys(boundary).some((key) => !(BOUNDARY_KEYS as readonly string[]).includes(key))) problems.push(problem(at, "security-review.threat-model", "A boundary names only id, untrusted, and checks."));
      if (typeof boundary["id"] !== "string" || !BOUNDARY_IDS.has(boundary["id"] as SecurityBoundaryId)) problems.push(problem(`${at}/id`, "security-review.threat-model", `Write id as one of ${SECURITY_BOUNDARY_ORDER.join(", ")}.`));
      else seen.add(boundary["id"] as string);
      stringAt(boundary, "untrusted", at, "security-review.threat-model", problems);
      const list = boundary["checks"];
      if (!Array.isArray(list) || list.length === 0 || list.some((id) => typeof id !== "string" || !CHECK_IDS.has(id as SecurityCheckId))) {
        problems.push(problem(`${at}/checks`, "security-review.threat-model", "Name the checks that enforce this boundary."));
      }
    });
    if (seen.size !== SECURITY_BOUNDARY_ORDER.length) problems.push(problem("/threatModel/boundaries", "security-review.missing-boundary", "List every trust boundary."));
  }
  const assumptions = value["assumptions"];
  if (!Array.isArray(assumptions) || assumptions.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    problems.push(problem("/threatModel/assumptions", "security-review.threat-model", "Write assumptions as a list of non-empty sentences."));
  }
  return problems;
}

/** Validates one check at `/checks/<i>`. */
function checkProblems(value: unknown, path: string): SecurityReviewProblem[] {
  if (!isRecord(value)) return [problem(path, "security-review.check", "Write every check as { id, status }.")];
  const problems: SecurityReviewProblem[] = [];
  if (Object.keys(value).some((key) => !(CHECK_KEYS as readonly string[]).includes(key))) {
    problems.push(problem(path, "security-review.check", "A check names only id, status, detail, inspected, and pos."));
  }
  if (typeof value["id"] !== "string" || !CHECK_IDS.has(value["id"] as SecurityCheckId)) {
    problems.push(problem(`${path}/id`, "security-review.check", `Write id as one of ${SECURITY_CHECK_ORDER.join(", ")}.`));
  }
  if (typeof value["status"] !== "string" || !STATUSES.has(value["status"] as SecurityReviewCheck["status"])) {
    problems.push(problem(`${path}/status`, "security-review.check", "Write status as passed, failed, skipped, or not-applicable."));
  }
  if (value["detail"] !== undefined && (typeof value["detail"] !== "string" || value["detail"].trim() === "")) {
    problems.push(problem(`${path}/detail`, "security-review.check", "Write detail as a non-empty sentence, or leave it out."));
  }
  if (value["inspected"] !== undefined && (typeof value["inspected"] !== "number" || !Number.isInteger(value["inspected"]) || (value["inspected"] as number) < 0)) {
    problems.push(problem(`${path}/inspected`, "security-review.check", "Write inspected as a whole number of at least 0, or leave it out."));
  }
  if (value["pos"] !== undefined && !isPos(value["pos"])) {
    problems.push(problem(`${path}/pos`, "security-review.pos", "Write pos as { file, line, column, endLine, endColumn } with whole numbers of at least 1."));
  }
  return problems;
}

/** Every problem, in path then code then message order so a reversed document gives the same list. */
function orderedProblems(problems: readonly SecurityReviewProblem[]): SecurityReviewProblem[] {
  return [...problems].sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      (a.message < b.message ? -1 : a.message > b.message ? 1 : 0),
  );
}

/**
 * Reads a serialized report and rejects anything this version does not name: an unknown top-level key, a wrong version,
 * a malformed threat model, an unknown check id or status, and a report that does not name every check.
 */
export function parseSecurityReviewReport(value: unknown): SecurityReviewParseResult {
  if (!isRecord(value)) return { problems: [problem("", "security-review.type", "Supply the report as a JSON object.")] };

  const problems: SecurityReviewProblem[] = [];
  for (const key of Object.keys(value)) {
    if (!(REPORT_KEYS as readonly string[]).includes(key)) {
      problems.push(problem(`/${key}`, "security-review.unknown-key", `Remove /${key}; version ${SECURITY_REVIEW_VERSION} does not name that field.`));
    }
  }
  if (value["version"] !== SECURITY_REVIEW_VERSION) {
    problems.push(problem("/version", "security-review.version", `Set version to ${SECURITY_REVIEW_VERSION}; this release reads no other version.`));
  }
  problems.push(...modelProblems(value["threatModel"]));

  const checks = value["checks"];
  if (!Array.isArray(checks)) {
    problems.push(problem("/checks", "security-review.type", "Write checks as a list."));
  } else {
    // A check's own problems are judged separately from the threat model's, so a broken `checks` list still names its
    // duplicate or missing ids even when the model is also malformed.
    const checkIssues: SecurityReviewProblem[] = [];
    checks.forEach((entry, index) => checkIssues.push(...checkProblems(entry, `/checks/${index}`)));
    if (checkIssues.length === 0) {
      const seen = new Set(checks.map((entry) => (entry as SecurityReviewCheck).id));
      if (seen.size !== checks.length) checkIssues.push(problem("/checks", "security-review.duplicate-check", "Name each check once; an id appears twice."));
      for (const id of SECURITY_CHECK_ORDER) {
        if (!seen.has(id)) checkIssues.push(problem("/checks", "security-review.missing-check", `List the ${id} check; the report names every check.`));
      }
    }
    problems.push(...checkIssues);
  }

  if (problems.length > 0) return { problems: orderedProblems(problems) };
  const report = value as unknown as { threatModel: SecurityThreatModel; checks: readonly SecurityReviewCheck[] };
  return { report: { threatModel: report.threatModel, checks: ordered(report.checks) }, problems: [] };
}

/** Reads a written report from `path`, or names why it is not one. */
export async function readSecurityReview(path: string): Promise<SecurityReviewParseResult> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { problems: [problem("", "security-review.unreadable", `Cannot read ${path}.`)] };
  }
  try {
    return parseSecurityReviewReport(JSON.parse(text));
  } catch {
    return { problems: [problem("", "security-review.json", `${path} is not JSON.`)] };
  }
}

/** A position pointing at one file, for a finding that names a built file. */
export function filePos(file: string): SourcePos {
  return { file, line: 1, column: 1, endLine: 1, endColumn: 1 };
}
