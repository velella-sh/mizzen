/**
 * Page headings with their exact source positions.
 *
 * The Markdown tree gives each heading's node position; the expanded body's include spans map that position back to
 * the file a reader opens. Extracted from the model so the model's own file stays within its line budget.
 */
import type { Heading as MdHeading } from "mdast";
import type { Heading } from "../contracts/index.ts";
import { sourceSpanOf, type IncludeSpan } from "../content/include-spans.ts";

/** Headings with their positions, from the top-level `h` nodes and the expanded body's source spans. */
export function headingsOf(
  tree: { readonly children: readonly { readonly type: string }[] },
  collected: readonly { readonly depth: number; readonly text: string; readonly id: string; readonly toc?: false }[],
  file: string,
  spans: readonly IncludeSpan[] = [],
): Heading[] {
  const nodes = tree.children.filter((n): n is MdHeading => n.type === "heading");
  return collected.map((h, i) => {
    const position = nodes[i]?.position;
    const start = position?.start;
    const end = position?.end;
    const line = start?.line ?? 1;
    const column = start?.column ?? 1;
    const endLine = end?.line ?? line;
    const endColumn =
      endLine === line ? Math.max(column, (end?.column ?? column) - 1) : Math.max(1, (end?.column ?? 1) - 1);
    const mapped = position === undefined || spans.length === 0 ? undefined : sourceSpanOf(spans, position.start, position.end);
    return {
      depth: h.depth as Heading["depth"],
      id: h.id,
      text: h.text,
      pos: mapped ?? { file, line, column, endLine, endColumn },
      ...(h.toc === false ? { toc: false as const } : {}),
    };
  });
}
