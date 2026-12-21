/**
 * The `acc-0214-final-security-review` acceptance case (#2259): the two public entry points the epic names, run twice
 * from the installed tarball. `mizzen doctor` runs the security review against a site carrying a private block and a
 * leaked credential, and a clean site, proving the same site fails the same way twice at the same stable code. `npm
 * audit` measures the release's dependency set in the checkout the case is run from, twice, and must count no
 * advisory. The scenario returns one line a verified-change test matches, and that test records the test identifier,
 * the commit, and the tarball SHA-256.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseContext } from "./cases.ts";

/** The package the case runs from, so the audit reads the release's own dependency declarations. */
const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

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
    "index.md": "---\ntitle: Home\n---\n\n# Home\n\nPublic.\n\n:::private\nPRIVATE-CANARY-0214\n:::\n",
  };
  if (leak) files["leak.md"] = `---\ntitle: Leak\n---\n\nnpm_${"e".repeat(36)}\n`;
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(site, path, ".."), { recursive: true });
    writeFileSync(join(site, path), text);
  }
  return site;
}

/** Reads the diagnostics `mizzen doctor --format json` prints. */
function diagnostics(ctx: CaseContext, site: string, theme: string): { status: number; ids: string[]; text: string } {
  const result = ctx.mizzen(["doctor", site, "--theme", theme, "--format", "json"], site);
  const parsed = JSON.parse(result.stdout) as { diagnostics?: { id: string }[] };
  return { status: result.status, ids: (parsed.diagnostics ?? []).map((found) => found.id), text: result.stdout };
}

/** The advisory counts `npm audit --json` reports, tolerating the exit code npm uses for a finding. */
function auditCounts(): Record<string, number> {
  let stdout: string;
  try {
    stdout = execFileSync("npm", ["audit", "--json"], { cwd: PACKAGE, encoding: "utf8", stdio: "pipe", timeout: 300_000 });
  } catch (error) {
    stdout = (error as { stdout?: string }).stdout ?? "";
  }
  const audit = JSON.parse(stdout) as { metadata?: { vulnerabilities?: Record<string, number> } };
  return audit.metadata?.vulnerabilities ?? {};
}

export function acceptFinalSecurityReview(ctx: CaseContext): string {
  const { dir } = ctx;
  const theme = writeTheme(dir);

  // A clean site: the security check runs and passes, and two runs print the same bytes.
  const clean = writeSite(join(dir, "clean"), false);
  const firstClean = diagnostics(ctx, clean, theme);
  const secondClean = diagnostics(ctx, clean, theme);
  assert.equal(firstClean.status, 0, firstClean.text);
  assert.equal(firstClean.text.includes("security-review."), false, "a clean site reports no security finding");
  assert.equal(firstClean.text, secondClean.text, "two clean runs print the same bytes");

  // A site whose public page carries a credential: doctor fails, names the finding, and is deterministic. The private
  // block is never published.
  const leak = writeSite(join(dir, "leak"), true);
  const failed = diagnostics(ctx, leak, theme);
  assert.equal(failed.status, 1, failed.text);
  assert.ok(failed.ids.includes("security-review.no-credential"), "the leaked credential is reported");
  const secondLeak = diagnostics(ctx, leak, theme);
  assert.equal(failed.text, secondLeak.text, "two failing runs print the same bytes");
  assert.equal(failed.text.includes("PRIVATE-CANARY-0214"), false, "the private block never reaches the report");

  // The audit entry point: the release's dependency set counts the same advisories twice, and none.
  const firstAudit = auditCounts();
  const secondAudit = auditCounts();
  assert.deepEqual(firstAudit, secondAudit, "two audit runs count the same advisories");
  assert.equal(firstAudit["total"] ?? 0, 0, "the dependency set carries no advisory");

  return "final security review: a clean site passes twice with the same bytes, a leaked credential fails at security-review.no-credential deterministically, and npm audit counts no advisory twice";
}
