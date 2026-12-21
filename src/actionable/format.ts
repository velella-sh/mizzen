/**
 * Render one {@link ActionableReport} as the deterministic text both public entry points print.
 *
 * One line per fact, in the order a reader acts: the version and source, the bottleneck with its measurement, why the
 * work happened, the failures with their positions, and the next fix. Lists are printed in the order the producer
 * sorted them, so the same report always prints the same bytes.
 */
import type { ActionableReport } from "../contracts/actionable.ts";
import type { SourcePos } from "../contracts/source.ts";

/** ` at file:line:column`, or an empty string when the source recorded no position. */
function at(pos: SourcePos | undefined): string {
  return pos === undefined ? "" : ` at ${pos.file}:${pos.line}:${pos.column}`;
}

/** The whole report as text, ending with a newline. */
export function formatActionableReport(report: ActionableReport): string {
  return `${formatActionableReportLines(report).join("\n")}\n`;
}

/** The report's lines, so a caller such as `trace show` can append them to its own summary. */
export function formatActionableReportLines(report: ActionableReport): readonly string[] {
  return [
    `actionable v${report.version} (${report.source})`,
    `bottleneck ${report.bottleneck.kind} ${report.bottleneck.id}: ${report.bottleneck.detail} (${report.bottleneck.measure.unit} ${report.bottleneck.measure.value})`,
    ...report.rebuild.map((cause) => `rebuild ${cause.kind}: ${cause.detail}${cause.output === undefined ? "" : ` -> ${cause.output}`}${at(cause.pos)}`),
    ...report.failures.map((failure) =>
      `failure ${failure.code}: ${failure.detail}${failure.sequence === undefined ? "" : ` (event ${failure.sequence})`}${failure.output === undefined ? "" : ` -> ${failure.output}`}${at(failure.pos)}`,
    ),
    ...report.fix.map((fix) => `fix ${fix.code}: ${fix.detail}${at(fix.pos)}`),
  ];
}
