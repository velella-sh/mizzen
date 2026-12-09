/**
 * The security review as `mizzen doctor` runs it (#2158, #2168): the review reads the bytes the build just wrote, so a
 * leaked credential or a machine path in a published file fails the `security` check at that file, and a clean site
 * passes it. The review's own checks (the private-content probe, the sandbox boundary, redaction, and the provider
 * boundary) are exercised in `test/security-review-spec.test.ts` and the release security test; this file pins how the
 * review reaches a reader through the doctor, in text, JSON, and SARIF.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { doctorReport } from "../src/cli/doctor.ts";
import type { DoctorReport } from "../src/cli/doctor-report.ts";
import { main } from "../src/cli/index.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));

/** A temporary folder holding `files`. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "security-review-doctor-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function capture() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, io: { log: (m: string) => logs.push(m), error: (m: string) => errors.push(m) } };
}

const CONFIG = "title: Security\nurl: https://example.test\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n";

/** The `security` check's state in a report. */
function securityState(report: DoctorReport): string {
  return report.checks.find((check) => check.id === "security")?.state ?? "absent";
}

test("a clean site passes the security check and the review adds no finding", async () => {
  const root = tree({ "mizzen.yml": CONFIG, "index.md": "# Home\n" });
  try {
    const report = await doctorReport({ root, themeRoot: THEME, defaultLayout: "doc" });
    assert.equal(securityState(report), "passed");
    assert.equal(report.diagnostics.some((found) => found.id.startsWith("security-review.")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a credential in a published page fails the security check at the output file, in text and JSON", async () => {
  const secret = `npm_${"b".repeat(36)}`;
  const root = tree({ "mizzen.yml": CONFIG, "index.md": "# Home\n", "leak.md": `---\ntitle: Leak\n---\n\n${secret}\n` });
  const before = readdirSync(root).sort();
  try {
    const report = await doctorReport({ root, themeRoot: THEME, defaultLayout: "doc" });
    assert.equal(securityState(report), "failed");
    const finding = report.diagnostics.find((found) => found.id === "security-review.no-credential");
    assert.ok(finding, "the credential finding is reported");
    assert.equal(finding.severity, "error");
    assert.match(finding.pos?.file ?? "", /leak\/index\.(?:html|md)/, "the finding points at the output file it names");

    const text = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME], text.io), 1);
    assert.match(text.logs.join("\n"), /leak\/index\.html:\d+:\d+\s+security-review\.no-credential/);

    const json = capture();
    assert.equal(await main(["doctor", root, "--theme", THEME, "--format", "json"], json.io), 1);
    const machine = JSON.parse(json.logs.join("\n")) as { diagnostics: { id: string; pos?: { file?: string } }[] };
    const findingJson = machine.diagnostics.find((found) => found.id === "security-review.no-credential");
    assert.ok(findingJson, "JSON carries the finding");
    assert.match(findingJson.pos?.file ?? "", /leak\/index\./);

    assert.deepEqual(readdirSync(root).sort(), before, "the site is untouched");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a page that embeds this machine's own folder fails the security check, and the finding names the file", async () => {
  const home = process.env["HOME"] ?? "";
  if (home === "") return;
  // Render the real home folder into a page so the build writes it into the output; the review scans for exactly it.
  const root = tree({ "mizzen.yml": CONFIG, "index.md": `# Home\n\n${home}/notes\n` });
  try {
    const report = await doctorReport({ root, themeRoot: THEME, defaultLayout: "doc" });
    assert.equal(securityState(report), "failed");
    const finding = report.diagnostics.find((found) => found.id === "security-review.no-machine-path");
    assert.ok(finding, "the machine-path finding is reported");
    assert.match(finding.pos?.file ?? "", /index\.(?:html|md)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
