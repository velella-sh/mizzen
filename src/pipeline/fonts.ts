/**
 * The `font-display: optional` helpers: the font files a stylesheet declares that a page may preload.
 *
 * A face declared `optional` is used only when it is there at the first paint, so a page preloads its files; otherwise
 * a slow connection never shows the font, and a late one lays the text out twice. Extracted from the build so the
 * build's own file stays within its line budget and the rules can be tested alone.
 */

/** One shipped font file a page would preload: the face's family and the woff2 it names. */
export interface OptionalFontFace {
  /** The `font-family` of the `@font-face`, without its quotes. */
  readonly family: string;
  /** The first woff2 URL in the face. */
  readonly url: string;
}

/**
 * The font files a stylesheet declares with `font-display: optional`, with the family that declares each. A face
 * without a family or a woff2 URL is left out; one file declared twice is one entry.
 */
export function optionalFontFaces(css: string): OptionalFontFace[] {
  const found: OptionalFontFace[] = [];
  const seen = new Set<string>();
  for (const face of css.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
    if (!/font-display:\s*optional/.test(face)) continue;
    const url = /url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/.exec(face)?.[1];
    const family = /font-family:\s*(?:"([^"]+)"|'([^']+)'|([^;]+))/.exec(face);
    const name = (family?.[1] ?? family?.[2] ?? family?.[3] ?? "").trim();
    if (url === undefined || name === "" || seen.has(url)) continue;
    seen.add(url);
    found.push({ family: name, url });
  }
  return found;
}

/** The woff2 files a stylesheet declares with `font-display: optional`, once each. */
export function optionalFonts(css: string): string[] {
  return optionalFontFaces(css).map((face) => face.url);
}
