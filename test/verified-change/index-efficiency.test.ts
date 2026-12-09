/**
 * `acc-0213-index-efficiency-3` on the installed tarball (#2231): the epic's public entry points are `mizzen build` and
 * the `syncSearch` receipt. The package is compiled and packed in a scratch copy — never the checkout's shared `dist`
 * another test may be rebuilding — the tarball's SHA-256 is recorded, and it is installed into a clean project. Two
 * separate clean sites build twice with the installed binary: both write byte-identical `.mizzen/search-index.json` and
 * `.mizzen/search-efficiency.json`. A third build in one site reads the stored index as `previous` and changes nothing.
 * The installed `syncSearch` then sends every document once, no write on the repeat, and the same receipt twice. The
 * evidence a release cites — the case id, commit, and tarball SHA-256 — is read from the run.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as ReportModule from "../../src/search-efficiency/report.ts";
import type * as SyncModule from "../../src/outputs/search-sync.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const TSC = join(PACKAGE, "node_modules", "typescript", "bin", "tsc");
/** The identity this acceptance case records in the evidence below. */
const CASE = "acc-0213-index-efficiency-3";

/** The current checkout's commit, or `unknown` outside git or a shallow clone without it. */
function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: PACKAGE, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/** Runs a command and returns its stdout. */
function run(command: string, args: readonly string[], cwd: string): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    shell: process.platform === "win32",
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function tree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const THEME = {
  "src/index.ts": 'export const theme = { name: "acceptance", folders: ["layouts"] };\n',
  "layouts/doc.ts":
    'export default (p: any) => `<html><head><title>${p.page.title}</title></head><body>${p.page.html}</body></html>`;\n',
};

const SITE = {
  "mizzen.yml": "title: Efficiency\nurl: https://example.org\ndefaults:\n  - path: \"\"\n    values:\n      layout: doc\n",
  "index.md": "---\ntitle: Home\n---\n\nWelcome to the efficiency site. Reports when a rule is missing.\n",
  "guide/install.md": "---\ntitle: Install\n---\n\nInstall the package and build the site.\n",
};

/** One clean site and its theme under `parent`, returning the site root. */
function cleanSite(parent: string, name: string): string {
  const theme = join(parent, `${name}-theme`);
  tree(theme, THEME);
  const root = join(parent, name);
  tree(root, SITE);
  return root;
}

test(`${CASE}: the installed build and sync are deterministic and incremental`, async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mizzen-index-efficiency-"));
  try {
    // Build and pack in a scratch copy, so this case never reads the checkout's shared `dist`.
    const scratch = join(workspace, "package");
    mkdirSync(scratch);
    execFileSync(process.execPath, [TSC, "-p", join(PACKAGE, "tsconfig.build.json"), "--outDir", join(scratch, "dist")], {
      cwd: PACKAGE,
      stdio: "pipe",
      timeout: 300_000,
    });
    for (const entry of ["package.json", "bin", "schema", "skills", "CHANGELOG.md"]) {
      cpSync(join(PACKAGE, entry), join(scratch, entry), { recursive: true });
    }
    const [packed] = JSON.parse(
      run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", workspace], scratch),
    ) as { filename: string }[];
    assert.ok(packed, "npm pack wrote one tarball");
    const tarball = join(workspace, packed!.filename);
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex");
    assert.match(digest, /^[0-9a-f]{64}$/);

    // The installed artifact a consumer gets, with its dependencies resolved.
    const project = join(workspace, "project");
    mkdirSync(project);
    writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }, null, 2));
    run("npm", ["install", "--silent", "--no-audit", "--no-fund", tarball], project);
    const installed = join(project, "node_modules", "@velella", "mizzen");
    const bin = join(installed, "bin", "mizzen.js");
    const mizzen = (args: readonly string[], cwd: string): string => {
      const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8", timeout: 300_000 });
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
      return `${result.stdout}${result.stderr}`;
    };

    // Two clean sites, each built once from the same input.
    const one = cleanSite(workspace, "one");
    const two = cleanSite(workspace, "two");
    const themeOne = join(workspace, "one-theme");
    const themeTwo = join(workspace, "two-theme");
    mizzen(["build", one, "--out", join(workspace, "out-one"), "--theme", themeOne, "--diagnose"], workspace);
    mizzen(["build", two, "--out", join(workspace, "out-two"), "--theme", themeTwo, "--diagnose"], workspace);

    const indexText = (root: string): string => readFileSync(join(root, ".mizzen", "search-index.json"), "utf8");
    const reportText = (root: string): string => readFileSync(join(root, ".mizzen", "search-efficiency.json"), "utf8");
    assert.equal(indexText(one), indexText(two), "two clean builds store the same index bytes");
    assert.equal(reportText(one), reportText(two), "two clean builds report the same bytes");

    const report = JSON.parse(reportText(one)) as {
      version: number;
      index: { digest: string; documents: number };
      pagefind: { mode: string; records: number; reused: boolean };
      previous: unknown;
      change: unknown;
    };
    assert.equal(report.version, 1);
    assert.equal(report.index.documents, 2);
    assert.equal(report.pagefind.mode, "records");
    assert.equal(report.pagefind.records, 2);
    assert.equal(report.previous, null);
    assert.equal(report.change, null);

    // The installed readers accept what the build wrote.
    const reportModule = (await import(
      pathToFileURL(join(installed, "dist", "search-efficiency", "report.js")).href
    )) as typeof ReportModule;
    const stored = reportModule.readSearchIndex(JSON.parse(indexText(one)));
    assert.deepEqual(stored.problems, []);
    assert.equal(stored.index?.digest, report.index.digest);
    assert.deepEqual(reportModule.readSearchEfficiencyReport(JSON.parse(reportText(one))).problems, []);

    // A second cold build in the same site reads the stored index as previous and changes nothing.
    rmSync(join(one, ".mizzen", "cache"), { recursive: true, force: true });
    mizzen(["build", one, "--out", join(workspace, "out-one"), "--theme", themeOne, "--diagnose"], workspace);
    const incremental = JSON.parse(reportText(one)) as {
      index: { digest: string };
      previous: { digest: string; documents: number } | null;
      change: { added: number; updated: number; deleted: number; unchanged: number } | null;
    };
    assert.deepEqual(incremental.previous, { digest: report.index.digest, documents: 2 });
    assert.deepEqual(incremental.change, { added: 0, updated: 0, deleted: 0, unchanged: 2 });
    assert.equal(incremental.index.digest, report.index.digest);

    // The installed sync: the whole index once, nothing on the repeat, the same receipts twice.
    const sync = (await import(pathToFileURL(join(installed, "dist", "outputs", "search-sync.js")).href)) as typeof SyncModule;
    const target = {
      provider: "algolia" as const,
      endpoint: "https://example.test",
      application: "APP",
      index: "docs",
      audience: [],
      credential: "WRITE_KEY",
    };
    const credentials = { get: () => "secret" };
    const runs: string[] = [];
    for (const name of ["one", "two"]) {
      const requests: SyncModule.SearchRequest[] = [];
      const transport = async (request: SyncModule.SearchRequest): Promise<SyncModule.SearchResponse> => {
        requests.push(request);
        if (request.url.endsWith("/query")) return { status: 200, body: JSON.stringify({ nbHits: 1 }) };
        return { status: 200, body: "{}" };
      };
      const first = await sync.syncSearch({ index: stored.index!, target, credentials, transport, query: "Home" });
      const second = await sync.syncSearch({
        index: stored.index!,
        previous: stored.index!,
        target,
        credentials,
        transport,
        query: "Home",
      });
      assert.equal(first.outcome, "verified", `${name}: the first sync is verified`);
      assert.equal(first.previousDigest, null, `${name}: the first sync has no previous index`);
      assert.deepEqual(first.counts, { added: 2, updated: 0, deleted: 0, unchanged: 0 }, `${name}: the first sync sends every document`);
      assert.equal(second.outcome, "verified", `${name}: the repeat sync is verified`);
      assert.equal(second.previousDigest, report.index.digest, `${name}: the repeat names the index it diffed`);
      assert.deepEqual(second.counts, { added: 0, updated: 0, deleted: 0, unchanged: 2 }, `${name}: the repeat changes nothing`);
      assert.equal(requests.filter((request) => request.url.endsWith("/batch")).length, 1, `${name}: exactly one batch is written`);
      runs.push(JSON.stringify({ first, second }));
    }
    assert.equal(runs[0], runs[1], "two installed runs give byte-identical receipts");

    // The evidence a release cites. It is read from the run, not printed by a tool.
    const evidence = { case: CASE, commit: commit(), tarballSha256: digest };
    assert.equal(evidence.case, "acc-0213-index-efficiency-3");
    assert.match(evidence.commit, /^[0-9a-f]{7,40}$|^unknown$/);
    assert.match(evidence.tarballSha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
