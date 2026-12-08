/**
 * The Node and OS Compatibility acceptance scenario (#2150): build one small site, then record the runtime matrix from
 * the built folder twice with `mizzen verify --runtime`, and compare a second run against the first. The two
 * recordings must be byte-identical, and the comparison must agree on every path — that is what proves the installed
 * package writes the same bytes on this runtime and operating system as on any other that runs the same case.
 *
 * The scenario uses a Unicode name on purpose: a checkout may store it composed or decomposed, and the matrix records
 * the NFC identity either way, so a decomposed filesystem cannot hide behind a matching build hash.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { RuntimeMatrix } from "../../src/contracts/runtime-matrix.ts";
import type { CaseContext } from "./cases.ts";

const MATRIX = ".mizzen/runtime-matrix.json";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeMinimalTheme(dir: string): string {
  const themeDir = join(dir, "theme");
  mkdirSync(join(themeDir, "src"), { recursive: true });
  mkdirSync(join(themeDir, "layouts"), { recursive: true });
  writeFileSync(join(themeDir, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(themeDir, "layouts/doc.ts"), 'export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n');
  return themeDir;
}

/** Writes a small site whose page names are Unicode, so normalization is part of what the matrix records. */
function writeSite(dir: string): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Runtime Matrix\nurl: https://example.org\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "caf\u00e9.md": "---\ntitle: Cafe\n---\n# Cafe\n",
    "\u65e5\u672c\u8a9e.md": "---\ntitle: Japanese\n---\n# \u65e5\u672c\u8a9e\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads a written matrix and returns it with the SHA-256 of its exact bytes. */
function readMatrix(root: string, file: string): { matrix: RuntimeMatrix; sha256: string; text: string } {
  const path = join(root, file);
  assert.ok(existsSync(path), `${file} was not written`);
  const text = readFileSync(path, "utf8");
  return { matrix: parse(text), sha256: createHash("sha256").update(text).digest("hex"), text };
}

/** Parses a matrix, keeping it opaque here: the release scope checks its shape in the contract's own tests. */
function parse(text: string): RuntimeMatrix {
  return JSON.parse(text) as RuntimeMatrix;
}

export function acceptRuntimeMatrix({ dir, mizzen }: CaseContext): string {
  const themeDir = writeMinimalTheme(dir);
  const site = writeSite(dir);

  const build = (out: string) => {
    const result = mizzen(["build", site, "--out", out, "--theme", themeDir], dir);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };
  build("out-1");

  // First recording: the matrix holds the whole-build hash and every written path. It must name the Unicode page.
  const first = mizzen(["verify", "out-1", "--runtime", join(dir, "matrix-1.json")], dir);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const recorded = readMatrix(dir, "matrix-1.json");
  assert.ok(recorded.matrix.paths.some((entry) => entry.path === "caf\u00e9/index.html"), "a composed Unicode path is recorded");
  assert.ok(recorded.matrix.paths.some((entry) => entry.path === "\u65e5\u672c\u8a9e/index.html"), "a non-Latin Unicode path is recorded");
  assert.ok(
    recorded.matrix.paths.every((entry) => entry.path.normalize("NFC") === entry.path),
    "every recorded path is Unicode NFC whatever the filesystem stored",
  );

  // Second recording: a fresh run over the same folder writes the same bytes.
  const second = mizzen(["verify", "out-1", "--runtime", join(dir, "matrix-2.json")], dir);
  assert.equal(second.status, 0, second.stderr || second.stdout);
  const again = readMatrix(dir, "matrix-2.json");
  assert.equal(again.sha256, recorded.sha256, "two recordings of the same folder are byte-identical");

  // Comparison: this run against the first recording agrees on every path. This is the case's pass condition.
  const compare = mizzen(["verify", "out-1", "--runtime", join(dir, "matrix-1.json")], dir);
  assert.equal(compare.status, 0, compare.stderr || compare.stdout);
  assert.match(`${compare.stdout}${compare.stderr}`, /matches the baseline on every path/);

  // A tampered baseline is refused at the file it concerns, so a difference can never pass silently.
  const tampered = { ...recorded.matrix, build: "0".repeat(64) };
  writeFileSync(join(dir, "matrix-bad.json"), `${JSON.stringify(tampered, null, 2)}\n`);
  const differ = mizzen(["verify", "out-1", "--runtime", join(dir, "matrix-bad.json")], dir);
  assert.equal(differ.status, 1, "a difference exits 1");
  assert.match(`${differ.stdout}${differ.stderr}`, /runtime-matrix\.build/);

  return `two recordings agree (${recorded.sha256.slice(0, 12)}), ${recorded.matrix.paths.length} paths on Node ${recorded.matrix.runtime.node}/${recorded.matrix.runtime.platform}, a tampered baseline exits 1`;
}
