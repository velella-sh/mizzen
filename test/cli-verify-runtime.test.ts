/**
 * `mizzen verify <dir> --runtime <file>` records and compares the Node and OS Compatibility matrix (#2149): the first
 * run writes the matrix, a second run of the same folder agrees with it, a difference from the baseline is reported at
 * the file it concerns with a stable code, and a malformed matrix is refused instead of trusted. A folder that does not
 * match its own build records nothing, because compatibility with another runtime cannot rest on a mismatched folder.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/index.ts";
import { parseRuntimeMatrix } from "../src/cli/runtime-matrix.ts";

const THEME = fileURLToPath(new URL("../../lateen", import.meta.url));
const REPO = fileURLToPath(new URL("../", import.meta.url));

function capture() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, io: { log: (text: string) => logs.push(text), error: (text: string) => errors.push(text) } };
}

/** A two-page site including one name a filesystem may store decomposed, so the matrix carries a Unicode path. */
function site(): string {
  const root = mkdtempSync(join(tmpdir(), "runtime-matrix-"));
  const files: Record<string, string> = {
    "mizzen.yml": "title: Runtime Matrix\nurl: https://example.org\n",
    "index.md": "---\ntitle: Home\n---\n# Home\n",
    "caf\u00e9.md": "---\ntitle: Cafe\n---\n# Cafe\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Builds `root` into `out` and returns its path. */
async function build(root: string, out: string): Promise<void> {
  const { io, errors } = capture();
  assert.equal(await main(["build", root, "--out", out, "--theme", THEME], io), 0, errors.join("\n"));
}

test("the first run writes the matrix and a second run of the same folder agrees", async () => {
  const root = site();
  const out = join(root, "_out");
  const matrixFile = join(root, "matrix.json");
  try {
    await build(root, out);
    const first = capture();
    assert.equal(await main(["verify", out, "--runtime", matrixFile], first.io), 0, first.errors.join("\n"));
    assert.ok(existsSync(matrixFile), "the matrix was written");

    const written = parseRuntimeMatrix(JSON.parse(readFileSync(matrixFile, "utf8")));
    assert.deepEqual(written.problems, []);
    assert.ok(written.matrix!.paths.some((entry) => entry.path === "caf\u00e9/index.html"), "a Unicode path is recorded");
    const unicode = written.matrix!.paths.find((entry) => entry.path === "caf\u00e9/index.html")!;
    assert.equal(unicode.path.normalize("NFC"), unicode.path, "the recorded identity is NFC whatever the filesystem stored");

    // The bytes on disk are stable: a second recording of the same folder writes the same matrix.
    const again = join(root, "matrix-again.json");
    assert.equal(await main(["verify", out, "--runtime", again], capture().io), 0);
    assert.equal(readFileSync(again, "utf8"), readFileSync(matrixFile, "utf8"), "two recordings are byte-identical");

    // And a comparison against the recording agrees on every path, in text, with exit 0.
    const compare = capture();
    assert.equal(await main(["verify", out, "--runtime", matrixFile], compare.io), 0, compare.errors.join("\n"));
    assert.match(compare.logs.join("\n"), /matches the baseline on every path/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a difference from the baseline is reported at the file it concerns, with a stable code", async () => {
  const root = site();
  const out = join(root, "_out");
  const matrixFile = join(root, "matrix.json");
  try {
    await build(root, out);
    assert.equal(await main(["verify", out, "--runtime", matrixFile], capture().io), 0);

    // A baseline that recorded a different hash and an extra file cannot describe this folder.
    const baseline = JSON.parse(readFileSync(matrixFile, "utf8")) as {
      build: string;
      paths: { path: string; length: number; normalization: string }[];
    };
    baseline.build = "f".repeat(64);
    baseline.paths.push({ path: "gone.html", length: 9, normalization: "nfc" });
    baseline.paths.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    writeFileSync(matrixFile, `${JSON.stringify(baseline, null, 2)}\n`);

    const result = capture();
    assert.equal(await main(["verify", out, "--runtime", matrixFile], result.io), 1, "a difference exits 1");
    const text = result.errors.join("\n");
    assert.match(text, /runtime-matrix\.build/, "the build hash difference is named");
    assert.match(text, /gone\.html/, "the extra file is named");
    assert.match(text, /\d+ differences? from the baseline/, "the number of differences is reported");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a malformed matrix is refused instead of trusted", async () => {
  const root = site();
  const out = join(root, "_out");
  const matrixFile = join(root, "matrix.json");
  try {
    await build(root, out);
    writeFileSync(matrixFile, `${JSON.stringify({ version: 9, build: "nope", paths: [], runtime: null }, null, 2)}\n`);
    const result = capture();
    assert.equal(await main(["verify", out, "--runtime", matrixFile], result.io), 1);
    const text = result.errors.join("\n");
    assert.match(text, /runtime-matrix\.version/);
    assert.match(text, /runtime-matrix\.build/);
    assert.match(text, /runtime-matrix\.runtime/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a folder that does not match its own build records no matrix", async () => {
  const root = site();
  const out = join(root, "_out");
  const matrixFile = join(root, "matrix.json");
  try {
    await build(root, out);
    writeFileSync(join(out, "index.html"), "tampered\n");
    const result = capture();
    assert.equal(await main(["verify", out, "--runtime", matrixFile], result.io), 1, "a mismatch exits 1");
    assert.equal(existsSync(matrixFile), false, "nothing is recorded over a folder that does not match its build");
    assert.match(result.errors.join("\n"), /differs from the build/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the flag is refused on any command other than verify", () => {
  const result = spawnSync(process.execPath, [join(REPO, "bin/mizzen.ts"), "build", ".", "--runtime", "x.json"], {
    encoding: "utf8",
    cwd: REPO,
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--runtime is only valid for verify/);
});
