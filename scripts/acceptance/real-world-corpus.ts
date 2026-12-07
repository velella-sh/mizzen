/**
 * The `acc-0210-real-world-corpus` acceptance case: from the installed binary, evaluate a set of pinned public-site
 * snapshots with their importers and reproduce the recorded baseline, then write the migration proof card for the same
 * source. The case writes its own snapshots and baseline into the temporary folder, runs `mizzen import --corpus` twice
 * with identical bytes, and proves a tampered baseline is refused with a stable code. It reads no network and no
 * checkout: the snapshots are the small, faithful excerpts the repository's fixture documents.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CaseContext } from "./cases.ts";

/** Writes `files` under `root`, creating parent folders. */
function tree(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** The Nextra, MkDocs, and Sphinx snapshots a consumer would migrate; small but real in shape. */
const SNAPSHOTS: Readonly<Record<string, string>> = {
  "nextra/source/pages/_meta.json": '{\n  "index": "Introduction"\n}\n',
  "nextra/source/pages/index.mdx": "# Introduction\n\nRead the guide.\n",
  "mkdocs/source/mkdocs.yml": "site_name: MkDocs\ndocs_dir: docs\nnav:\n  - Home: index.md\n",
  "mkdocs/source/docs/index.md": "# MkDocs\n\nA fast static site generator.\n",
  "sphinx/source/conf.py": 'project = "Sphinx"\nroot_doc = "index"\n',
  "sphinx/source/index.rst": "Sphinx\n======\n\nSphinx builds documentation.\n\n.. raw:: html\n\n   <div>banner</div>\n",
};

/** Runs the CLI and returns its result, failing the case on a non-zero exit. */
function ok(ctx: CaseContext, args: readonly string[]): string {
  const result = ctx.mizzen(args, ctx.dir);
  assert.equal(result.status, 0, `${args.join(" ")} exited ${result.status}: ${result.stderr || result.stdout}`);
  return result.stdout;
}

/** A placeholder case: an all-zero baseline the record run replaces with what the importer actually observed. */
function placeholder(importer: string): string {
  const zero = { full: 0, approximate: 0, manual: 0 };
  const measure = { blocks: 0, links: 0, assets: 0, unsupported: 0 };
  return `    {\n      "importer": "${importer}",\n      "source": "${importer}/source",\n      "accuracy": { "files": ${JSON.stringify(zero)}, "blocks": ${JSON.stringify(zero)} },\n      "coverage": { "before": ${JSON.stringify(measure)}, "after": ${JSON.stringify(measure)} },\n      "findings": []\n    }`;
}

export function acceptRealWorldCorpus(ctx: CaseContext): string {
  const site = join(ctx.dir, "corpus");
  tree(site, SNAPSHOTS);

  // Record the baseline: an all-zero placeholder per importer, so the record run reports every case as changed (exit 1)
  // and `--out` writes what the importers actually observed. That recorded file is what the check compares against.
  const placeholderManifest = join(site, "placeholder.json");
  const importers = ["mkdocs", "nextra", "sphinx"];
  writeFileSync(
    placeholderManifest,
    `{\n  "version": 1,\n  "format": "mizzen-real-world-corpus",\n  "cases": [\n${importers.map(placeholder).join(",\n")}\n  ]\n}\n`,
  );
  const baseline = join(site, "baseline.json");
  const recorded = ctx.mizzen(["import", "--corpus", placeholderManifest, "--out", baseline], ctx.dir);
  assert.equal(recorded.status, 1, "recording placeholder cases reports them as changed");
  const recordedCorpus = JSON.parse(readFileSync(baseline, "utf8")) as { cases: { importer: string; source: string }[] };
  assert.deepEqual(recordedCorpus.cases.map((entry) => entry.importer), importers, "each case was evaluated in importer order");
  assert.deepEqual(recordedCorpus.cases.map((entry) => entry.source), importers.map((name) => `${name}/source`), "the recorded source is the baseline-relative folder");

  // The recorded baseline passes the check, twice, with the same bytes.
  const first = ok(ctx, ["import", "--corpus", baseline]);
  const second = ok(ctx, ["import", "--corpus", baseline]);
  assert.equal(second, first, "two runs of --corpus write the same report bytes");
  assert.match(first, /3 cases: 3 unchanged\./);

  // The proof card entry point over the same snapshots, twice, writes identical bytes.
  const cardOne = join(ctx.dir, "card-one.json");
  const cardTwo = join(ctx.dir, "card-two.json");
  ok(ctx, ["import", "plain", join(site, "sphinx", "source"), "--proof-card", cardOne]);
  ok(ctx, ["import", "plain", join(site, "sphinx", "source"), "--proof-card", cardTwo]);
  assert.equal(readFileSync(cardTwo, "utf8"), readFileSync(cardOne, "utf8"), "two runs of --proof-card write the same bytes");
  const card = JSON.parse(readFileSync(cardOne, "utf8")) as { format: string; complete: boolean };
  assert.equal(card.format, "mizzen-migration-proof-card");

  // A baseline that claims a case carried more than it does is refused with a stable code and a non-zero exit.
  const parsed = JSON.parse(readFileSync(baseline, "utf8")) as { cases: { importer: string; accuracy: { files: { full: number } } }[] };
  const tampered = join(site, "tampered.json");
  const target = parsed.cases.find((entry) => entry.importer === "mkdocs") ?? parsed.cases[0]!;
  target.accuracy.files.full += 3;
  writeFileSync(tampered, `${JSON.stringify(parsed, null, 2)}\n`);
  const regressed = ctx.mizzen(["import", "--corpus", tampered], ctx.dir);
  assert.equal(regressed.status, 1, "a regression exits 1");
  assert.match(regressed.stdout, /regressed/);

  return `baseline recorded, ${first.match(/\d+ cases/)?.[0] ?? "cases"} reproducible twice, proof card stable, a tampered baseline is refused`;
}
