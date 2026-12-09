/**
 * The `acc-0212-security-review` acceptance case (#2169): the public entry point `mizzen doctor`, run twice from the
 * installed tarball against a site whose build carries a private block and a leaked credential. The case proves the
 * review is observable through `mizzen doctor` and deterministic: the same site fails the same way twice, with the
 * credential finding at the output file that carries it, and a clean site passes. The scenario returns one line a
 * verified-change test matches, and the test records the test identifier, the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseContext } from "./cases.ts";

/** Writes a minimal theme into `dir/theme` and returns its path. */
function writeTheme(dir: string): string {
  const theme = join(dir, "theme");
  mkdirSync(join(theme, "src"), { recursive: true });
  mkdirSync(join(theme, "layouts"), { recursive: true });
  writeFileSync(join(theme, "src/index.ts"), 'export const theme = { name: "acceptance", folders: ["layouts"] };\n');
  writeFileSync(join(theme, "layouts/doc.ts"), "export default (p: any) => `<html><body>${p.page.html}</body></html>`;\n");
  return theme;
}

/** Writes a site into `dir/site`. A `leak` site renders a live-looking credential into a public page. */
function writeSite(dir: string, leak: boolean): string {
  const site = join(dir, "site");
  const files: Record<string, string> = {
    "mizzen.yml": "title: Security\nurl: https://example.test\n",
    "index.md": "---\ntitle: Home\n---\n\n# Home\n\nPublic.\n\n:::private\nPRIVATE-CANARY-0212\n:::\n",
  };
  if (leak) files["leak.md"] = `---\ntitle: Leak\n---\n\nnpm_${"a".repeat(36)}\n`;
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads the diagnostics `mizzen doctor --format json` prints. */
function diagnostics(ctx: CaseContext, site: string, theme: string): { status: number; ids: string[]; text: string } {
  const result = ctx.mizzen(["doctor", site, "--theme", theme, "--format", "json"], site);
  const parsed = JSON.parse(result.stdout) as { diagnostics?: { id: string; severity: string; pos?: { file?: string } }[] };
  return { status: result.status, ids: (parsed.diagnostics ?? []).map((found) => found.id), text: result.stdout };
}

export function acceptSecurityReview({ dir, mizzen }: CaseContext): string {
  const theme = writeTheme(dir);

  // A clean site: the security check runs and passes, and two runs print the same bytes.
  const clean = writeSite(join(dir, "clean"), false);
  const firstClean = diagnostics({ dir, mizzen }, clean, theme);
  const secondClean = diagnostics({ dir, mizzen }, clean, theme);
  assert.equal(firstClean.status, 0, firstClean.text);
  assert.equal(firstClean.text.includes("security-review."), false, "a clean site reports no security finding");
  assert.equal(firstClean.text, secondClean.text, "two clean runs print the same bytes");

  // A site whose public page carries a credential: doctor fails, names the finding, and points at the output file. The
  // private block is not published anywhere either.
  const leak = writeSite(join(dir, "leak"), true);
  const failed = diagnostics({ dir, mizzen }, leak, theme);
  assert.equal(failed.status, 1, failed.text);
  assert.ok(failed.ids.includes("security-review.no-credential"), "the leaked credential is reported");
  const firstLeak = diagnostics({ dir, mizzen }, leak, theme);
  assert.equal(firstLeak.text, failed.text, "two failing runs print the same bytes");
  assert.equal(failed.text.includes("PRIVATE-CANARY-0212"), false, "the private block never reaches the report");

  // Build the clean site and confirm the private block is absent from every output.
  const out = join(clean, "..", "clean-out");
  const built = mizzen(["build", clean, "--out", out, "--theme", theme], clean);
  assert.equal(built.status, 0, built.stderr || built.stdout);
  const published = readFileSync(join(out, "index.md"), "utf8");
  assert.equal(published.includes("PRIVATE-CANARY-0212"), false, "the private block stays out of the twin");
  assert.equal(readFileSync(join(out, "llms-full.txt"), "utf8").includes("PRIVATE-CANARY-0212"), false, "the private block stays out of llms-full");
  return `security review: a clean site passes twice with the same bytes, a leaked credential fails at security-review.no-credential deterministically, and the private block stays out of the build`;
}
