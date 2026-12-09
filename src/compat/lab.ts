/**
 * The External Consumer Compatibility Lab (#2246): test themes, producers, and consumers against several Mizzen
 * versions and publish one canonical conformance report (JSON) and one compatibility matrix (Markdown).
 *
 * A consumer states what it needs from the engine — a theme contract range, an envelope or bundle format version, or
 * the CLI commands it calls. A version states what this engine offers. Every consumer-version pair becomes one cell:
 * `compatible` when every declared requirement holds, `incompatible` when one does not, and `skipped` when the consumer
 * declares nothing to judge. An incompatible cell names a stable `external-compatibility.*` code and the consumer's
 * declared source position, so a reader sees which release a consumer works with and why it does not.
 *
 * Building is synchronous and reads no file, network, clock, or environment.
 */
import type {
  ExternalCompatibilityCell,
  ExternalCompatibilityCheck,
  ExternalCompatibilityConsumerInput,
  ExternalCompatibilityInput,
  ExternalCompatibilityKind,
  ExternalCompatibilityProblem,
  ExternalCompatibilityReason,
  ExternalCompatibilityReport,
  ExternalCompatibilityResult,
  ExternalCompatibilitySummary,
  ExternalCompatibilityVersionInput,
  ExternalCompatibilityVersionRow,
} from "../contracts/external-compatibility-lab.ts";
import type { SourcePos } from "../contracts/source.ts";
import { canonicalJson } from "../data/canonical.ts";

/** The only input version this release reads. */
const VERSION = 1;

/** The keys version 1 names on the input; anything else is refused instead of guessed. */
const INPUT_KEYS = ["version", "versions", "consumers"] as const;

/** The keys a version row names. */
const VERSION_KEYS = ["mizzen", "theme", "envelope", "bundle", "cli"] as const;

/** The keys a consumer names. */
const CONSUMER_KEYS = ["id", "kind", "version", "requires", "source"] as const;

/** The keys a requirement names. */
const REQUIREMENT_KEYS = ["theme", "envelope", "bundle", "cli"] as const;

/** The kinds of consumer this release tests. */
const KINDS: ReadonlySet<ExternalCompatibilityKind> = new Set(["theme", "producer", "consumer"]);

/** An object with string keys. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A non-empty string after trimming. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** A list of non-empty strings. */
function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => isText(entry));
}

/** Sorts by code point, never by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A repository-relative path: no leading slash, no backslash, no empty, `.` or `..` segment. */
function relativePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** A whole number of at least one. */
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/** A valid inclusive source span in a repository-relative file. */
function validSpan(value: unknown): value is SourcePos {
  if (!isRecord(value) || typeof value.file !== "string" || !relativePath(value.file)) return false;
  if (!positive(value.line) || !positive(value.column) || !positive(value.endLine) || !positive(value.endColumn)) return false;
  if (value.endLine < value.line) return false;
  return value.endLine > value.line || value.endColumn >= value.column;
}

/** One problem, with a JSON Pointer and a sentence that says what to write instead. */
function problem(path: string, code: string, message: string, pos?: SourcePos): ExternalCompatibilityProblem {
  return { path, code, message, ...(pos === undefined ? {} : { pos }) };
}

/** The keys of `value` that version 1 does not name, in input order. */
function unknownKeys(value: Record<string, unknown>, keys: readonly string[], path: string): readonly ExternalCompatibilityProblem[] {
  return Object.keys(value)
    .filter((key) => !keys.includes(key))
    .map((key) => problem(`${path}/${key}`, "external-compatibility.unknown-key", `Remove ${path}/${key}; version 1 does not name that field.`));
}

/** Validates the top-level shape before any version or consumer is read. */
function topProblems(input: ExternalCompatibilityInput): readonly ExternalCompatibilityProblem[] {
  if (!isRecord(input)) return [problem("", "external-compatibility.type", "Supply an object with version 1, versions, and consumers.")];
  const problems: ExternalCompatibilityProblem[] = [];
  if (input.version !== VERSION) {
    problems.push(problem("", "external-compatibility.version", "Set version to 1; this release reads no other version."));
  }
  problems.push(...unknownKeys(input, INPUT_KEYS, ""));
  if (!Array.isArray(input.versions)) {
    problems.push(problem("/versions", "external-compatibility.type", "Supply `versions` as a list of version objects."));
  }
  if (!Array.isArray(input.consumers)) {
    problems.push(problem("/consumers", "external-compatibility.type", "Supply `consumers` as a list of consumer objects."));
  }
  return problems;
}

/** The fields of one version's theme contract, or undefined when the shape is wrong. */
function themeOf(raw: unknown, path: string): ExternalCompatibilityVersionInput["theme"] | undefined {
  if (!isRecord(raw)) return undefined;
  const whole = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
  return whole(raw.major) && whole(raw.minor) ? { major: raw.major, minor: raw.minor } : undefined;
}

/** Validates every version's fields and detects a repeated mizzen version. */
function versionProblems(versions: readonly ExternalCompatibilityVersionInput[]): readonly ExternalCompatibilityProblem[] {
  const problems: ExternalCompatibilityProblem[] = [];
  const seen = new Set<string>();
  versions.forEach((value, index) => {
    const path = `/versions/${index}`;
    if (!isRecord(value)) {
      problems.push(problem(path, "external-compatibility.version-field", "Write every version as an object with mizzen, theme, envelope, bundle, and cli."));
      return;
    }
    problems.push(...unknownKeys(value, VERSION_KEYS, path));
    if (!isText(value.mizzen)) {
      problems.push(problem(`${path}/mizzen`, "external-compatibility.version-field", "Name the engine version, such as `0.2.12`."));
    } else if (seen.has(value.mizzen)) {
      problems.push(problem(`${path}/mizzen`, "external-compatibility.duplicate-version", `Remove the second version named ${value.mizzen}.`));
    } else {
      seen.add(value.mizzen);
    }
    if (themeOf(value.theme, `${path}/theme`) === undefined) {
      problems.push(problem(`${path}/theme`, "external-compatibility.version-field", "Write `theme` as `{ major, minor }` with whole numbers."));
    }
    if (!positive(value.envelope)) {
      problems.push(problem(`${path}/envelope`, "external-compatibility.version-field", "Write `envelope` as the whole format version the release writes, at least 1."));
    }
    if (!positive(value.bundle)) {
      problems.push(problem(`${path}/bundle`, "external-compatibility.version-field", "Write `bundle` as the whole format version the release writes, at least 1."));
    }
    if (!isStringList(value.cli)) {
      problems.push(problem(`${path}/cli`, "external-compatibility.version-field", "Write `cli` as a list of the command phrases the release dispatches."));
    }
  });
  return problems;
}

/** Validates one consumer's requirement block, or returns undefined when its shape is wrong. */
function requirementProblems(raw: unknown, path: string, kind: ExternalCompatibilityKind | undefined): readonly ExternalCompatibilityProblem[] {
  if (!isRecord(raw)) return [problem(path, "external-compatibility.requirement", "Write every requirement as an object; omit a field the consumer does not need.")];
  const problems: ExternalCompatibilityProblem[] = [...unknownKeys(raw, REQUIREMENT_KEYS, path)];
  if (raw.theme !== undefined) {
    const theme = raw.theme;
    if (kind !== undefined && kind !== "theme") {
      problems.push(problem(`${path}/theme`, "external-compatibility.requirement", "Only a `theme` consumer declares a theme contract requirement."));
    } else if (!isRecord(theme) || !Number.isInteger(theme.major) || (theme.major as number) < 0) {
      problems.push(problem(`${path}/theme`, "external-compatibility.requirement", "Write `theme` as `{ major, minMinor? }` with whole numbers."));
    } else if (theme.minMinor !== undefined && (!Number.isInteger(theme.minMinor) || (theme.minMinor as number) < 0)) {
      problems.push(problem(`${path}/theme/minMinor`, "external-compatibility.requirement", "Write `minMinor` as a whole number, or remove it."));
    }
  }
  if (raw.envelope !== undefined && !positive(raw.envelope)) {
    problems.push(problem(`${path}/envelope`, "external-compatibility.requirement", "Write `envelope` as a whole format version, at least 1."));
  }
  if (raw.bundle !== undefined && !positive(raw.bundle)) {
    problems.push(problem(`${path}/bundle`, "external-compatibility.requirement", "Write `bundle` as a whole format version, at least 1."));
  }
  if (raw.cli !== undefined && !isStringList(raw.cli)) {
    problems.push(problem(`${path}/cli`, "external-compatibility.requirement", "Write `cli` as a list of the command phrases the consumer calls."));
  }
  return problems;
}

/** Validates every consumer's fields and source, and detects a repeated consumer id. */
function consumerProblems(consumers: readonly ExternalCompatibilityConsumerInput[]): readonly ExternalCompatibilityProblem[] {
  const problems: ExternalCompatibilityProblem[] = [];
  const seen = new Set<string>();
  consumers.forEach((value, index) => {
    const path = `/consumers/${index}`;
    if (!isRecord(value)) {
      problems.push(problem(path, "external-compatibility.consumer", "Write every consumer as an object with id, kind, version, requires, and source."));
      return;
    }
    problems.push(...unknownKeys(value, CONSUMER_KEYS, path));
    const source = validSpan(value.source) ? value.source : undefined;
    const kind = typeof value.kind === "string" && KINDS.has(value.kind as ExternalCompatibilityKind) ? (value.kind as ExternalCompatibilityKind) : undefined;
    if (!isText(value.id)) {
      problems.push(problem(`${path}/id`, "external-compatibility.consumer", "Give the consumer a non-empty id.", source));
    } else if (seen.has(value.id)) {
      problems.push(problem(`${path}/id`, "external-compatibility.duplicate-consumer", `Remove the second consumer named ${value.id}.`, source));
    } else {
      seen.add(value.id);
    }
    if (kind === undefined) {
      problems.push(problem(`${path}/kind`, "external-compatibility.kind", "Write `kind` as `theme`, `producer`, or `consumer`.", source));
    }
    if (!isText(value.version)) {
      problems.push(problem(`${path}/version`, "external-compatibility.consumer", "Name the consumer's own version, such as `0.2.3`.", source));
    }
    problems.push(...requirementProblems(value.requires, `${path}/requires`, kind));
    if (source === undefined) {
      problems.push(problem(`${path}/source`, "external-compatibility.source", "Write the consumer's declaration as a repository-relative position with 1-based inclusive lines and columns."));
    }
  });
  return problems;
}

/** Every problem, in path then code then message order so a reversed input gives the same list. */
function ordered(problems: readonly ExternalCompatibilityProblem[]): readonly ExternalCompatibilityProblem[] {
  return [...problems].sort((a, b) => byCodePoint(a.path, b.path) || byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message));
}

/** True when `minor` meets the theme's `minMinor`, which defaults to zero. */
function satisfiesTheme(version: ExternalCompatibilityVersionInput["theme"], required: NonNullable<ExternalCompatibilityConsumerInput["requires"]["theme"]>): boolean {
  return version.major === required.major && version.minor >= (required.minMinor ?? 0);
}

/** The checks and reasons one consumer and one version produce, sorted by id and code. */
function cellOf(
  consumer: ExternalCompatibilityConsumerInput,
  version: ExternalCompatibilityVersionInput,
): ExternalCompatibilityCell {
  const checks: ExternalCompatibilityCheck[] = [];
  const reasons: ExternalCompatibilityReason[] = [];
  const pos = consumer.source;
  const requires = consumer.requires;

  if (requires.theme !== undefined) {
    const ok = satisfiesTheme(version.theme, requires.theme);
    const wanted = `${requires.theme.major}.${requires.theme.minMinor ?? 0}`;
    const have = `${version.theme.major}.${version.theme.minor}`;
    checks.push({
      id: "theme",
      status: ok ? "pass" : "fail",
      detail: ok ? `Theme contract ${have} meets ${wanted}.` : `Theme contract ${have} does not meet ${wanted}.`,
    });
    if (!ok) {
      const code = version.theme.major !== requires.theme.major ? "external-compatibility.theme-major" : "external-compatibility.theme-minor";
      reasons.push({ code, message: `The theme needs theme contract ${wanted}, and Mizzen ${version.mizzen} implements ${have}.`, pos });
    }
  }
  if (requires.envelope !== undefined) {
    const ok = requires.envelope === version.envelope;
    checks.push({
      id: "envelope",
      status: ok ? "pass" : "fail",
      detail: ok ? `Envelope version ${version.envelope} is the one required.` : `Envelope version ${version.envelope} is not the required ${requires.envelope}.`,
    });
    if (!ok) reasons.push({ code: "external-compatibility.envelope", message: `The consumer needs envelope version ${requires.envelope}, and Mizzen ${version.mizzen} writes ${version.envelope}.`, pos });
  }
  if (requires.bundle !== undefined) {
    const ok = requires.bundle === version.bundle;
    checks.push({
      id: "bundle",
      status: ok ? "pass" : "fail",
      detail: ok ? `Bundle version ${version.bundle} is the one required.` : `Bundle version ${version.bundle} is not the required ${requires.bundle}.`,
    });
    if (!ok) reasons.push({ code: "external-compatibility.bundle", message: `The consumer needs bundle version ${requires.bundle}, and Mizzen ${version.mizzen} writes ${version.bundle}.`, pos });
  }
  if (requires.cli !== undefined) {
    for (const phrase of requires.cli) {
      const ok = version.cli.includes(phrase);
      checks.push({
        id: `cli:${phrase}`,
        status: ok ? "pass" : "fail",
        detail: ok ? `Mizzen ${version.mizzen} dispatches a command starting with \`${phrase}\`.` : `Mizzen ${version.mizzen} dispatches no command starting with \`${phrase}\`.`,
      });
      if (!ok) reasons.push({ code: "external-compatibility.cli", message: `The consumer calls \`${phrase}\`, which Mizzen ${version.mizzen} does not dispatch.`, pos });
    }
  }

  const failed = reasons.length > 0;
  const outcome = failed ? "incompatible" : checks.length === 0 ? "skipped" : "compatible";
  return {
    consumer: consumer.id,
    kind: consumer.kind,
    version: consumer.version,
    outcome,
    checks: [...checks].sort((a, b) => byCodePoint(a.id, b.id)),
    reasons: [...reasons].sort((a, b) => byCodePoint(a.code, b.code) || byCodePoint(a.message, b.message)),
  };
}

/** The counts each outcome resolves to over every cell. */
function summaryOf(rows: readonly ExternalCompatibilityVersionRow[]): ExternalCompatibilitySummary {
  const cells = rows.flatMap((row) => row.cells);
  return {
    compatible: cells.filter((cell) => cell.outcome === "compatible").length,
    incompatible: cells.filter((cell) => cell.outcome === "incompatible").length,
    skipped: cells.filter((cell) => cell.outcome === "skipped").length,
  };
}

/**
 * Builds the public report. Every shape problem is reported before a report exists, so a consumer or a version whose
 * meaning is unclear is never tested and a plausible input never hides a real one.
 */
export function createExternalCompatibilityReport(input: ExternalCompatibilityInput): ExternalCompatibilityResult {
  const top = topProblems(input);
  if (top.length > 0) return { problems: ordered(top) };

  const versionIssues = versionProblems(input.versions);
  if (versionIssues.length > 0) return { problems: ordered(versionIssues) };
  const consumerIssues = consumerProblems(input.consumers);
  if (consumerIssues.length > 0) return { problems: ordered(consumerIssues) };

  const consumers = [...input.consumers].sort((a, b) => byCodePoint(a.id, b.id));
  const rows: ExternalCompatibilityVersionRow[] = [...input.versions]
    .sort((a, b) => byCodePoint(a.mizzen, b.mizzen))
    .map((version) => ({
      mizzen: version.mizzen,
      theme: version.theme,
      envelope: version.envelope,
      bundle: version.bundle,
      cells: consumers.map((consumer) => cellOf(consumer, version)),
    }));
  const summary = summaryOf(rows);
  return {
    report: {
      version: VERSION,
      format: "mizzen-external-compatibility",
      versions: rows,
      summary,
      passed: summary.incompatible === 0,
    },
    problems: [],
  };
}

/** The report as canonical JSON with one trailing LF; two runs give the same bytes. */
export function externalCompatibilityJson(report: ExternalCompatibilityReport): string {
  return `${canonicalJson(report)}\n`;
}

/** Escapes text for a Markdown table cell. */
function cell(text: string): string {
  return text.replace(/\\/gu, "\\\\").replace(/\|/gu, "\\|").replace(/\r?\n/gu, " ");
}

/** The compatibility matrix: one row per consumer, one column per version, then every incompatibility in full. */
export function externalCompatibilityMarkdown(report: ExternalCompatibilityReport): string {
  const versions = report.versions.map((row) => row.mizzen);
  const consumers = report.versions[0]?.cells.map((cellValue) => cellValue.consumer) ?? [];
  const kindOf = new Map<string, string>();
  for (const row of report.versions) for (const entry of row.cells) kindOf.set(entry.consumer, entry.kind);

  const lines = [
    "# External consumer compatibility matrix",
    "",
    `Mizzen versions: ${versions.map(cell).join(", ")}.`,
    "",
    `| Consumer | Kind | ${versions.map(cell).join(" | ")} |`,
    `| --- | --- | ${versions.map(() => "---").join(" | ")} |`,
  ];
  for (const consumer of consumers) {
    const outcomes = report.versions.map((row) => cell(row.cells.find((entry) => entry.consumer === consumer)?.outcome ?? "skipped"));
    lines.push(`| ${cell(consumer)} | ${cell(kindOf.get(consumer) ?? "")} | ${outcomes.join(" | ")} |`);
  }
  lines.push("", `${report.summary.compatible} compatible, ${report.summary.incompatible} incompatible, ${report.summary.skipped} skipped.`, "");

  const incompatibilities = report.versions.flatMap((row) =>
    row.cells.flatMap((entry) => entry.reasons.map((reason) => ({ consumer: entry.consumer, mizzen: row.mizzen, code: reason.code, message: reason.message }))),
  );
  lines.push("## Incompatibilities", "");
  if (incompatibilities.length === 0) {
    lines.push("No incompatibility was found.", "");
  } else {
    lines.push("| Consumer | Mizzen | Code | Detail |", "| --- | --- | --- | --- |");
    for (const entry of incompatibilities) {
      lines.push(`| ${cell(entry.consumer)} | ${cell(entry.mizzen)} | ${cell(entry.code)} | ${cell(entry.message)} |`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}`;
}
