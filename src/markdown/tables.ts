/**
 * True when `markdown` contains a GFM table delimiter row: cells of optional alignment colons around one or more
 * hyphens, separated by pipes. Blockquote, list, and indentation prefixes in front of the row are stripped so tables
 * nested inside containers still match.
 */
export function hasTableDelimiter(markdown: string): boolean {
  for (const raw of markdown.split("\n")) {
    let line = raw;
    for (;;) {
      const quote = /^[ \t]*> ?/.exec(line);
      if (quote !== null) {
        line = line.slice(quote[0].length);
        continue;
      }
      const list = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/.exec(line);
      if (list !== null) {
        line = line.slice(list[0].length);
        continue;
      }
      break;
    }
    if (!line.includes("|")) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
    if (cells.length > 0 && cells.every((cell) => /^[ \t]*:?-+:?[ \t]*$/.test(cell))) return true;
  }
  return false;
}
