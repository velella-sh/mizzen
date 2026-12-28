import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Page, Site, SiteConfig } from "../src/contracts/index.ts";
import { changesFeed } from "../src/outputs/feed.ts";
import { translationsFile } from "../src/outputs/translations.ts";

const POS = { file: "test/no-such-git-dates-source/page.md", line: 1, column: 1, endLine: 1, endColumn: 1 };

const LANGUAGES = [
  { code: "de", name: "Deutsch", prefix: "/de" },
  { code: "en", name: "English", prefix: "" },
  { code: "fa", name: "فارسی", prefix: "/fa" },
] as const;

function config(overrides: Partial<SiteConfig> = {}): SiteConfig {
  return {
    title: "Example",
    base: "",
    lang: "en",
    dir: "ltr",
    languages: [],
    source: ".",
    include: [],
    exclude: [],
    navigation: "_data/navigation.yml",
    collections: {},
    feeds: {},
    defaults: [],
    theme: { options: {} },
    search: {},
    redirects: {},
    outputs: {},
    ...overrides,
  };
}

function page(url: string, overrides: Partial<Page> = {}): Page {
  return {
    url,
    source: POS,
    frontMatter: {},
    title: url,
    lang: "en",
    dir: "ltr",
    toc: { min: 2, max: 3 },
    headings: [],
    html: "",
    markdown: "",
    kind: "doc",
    ...overrides,
  };
}

function site(pages: readonly Page[], overrides: Partial<SiteConfig> = {}): Site {
  return { config: config(overrides), pages, nav: {}, collections: {}, data: {} };
}

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const posix = process.platform !== "win32";

function repository(): string {
  const root = mkdtempSync(join(tmpdir(), "git-dates-batch-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Git Dates Test"], { cwd: root });
  execFileSync("git", ["config", "user.email", "git-dates@example.com"], { cwd: root });
  return root;
}

function commit(root: string, date: string, message = "change"): void {
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["commit", "-q", "-m", message], {
    cwd: root,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Git Dates Test",
      GIT_AUTHOR_EMAIL: "git-dates@example.com",
      GIT_COMMITTER_NAME: "Git Dates Test",
      GIT_COMMITTER_EMAIL: "git-dates@example.com",
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  });
}

function writeCommit(root: string, path: string, date: string, text = `# ${path}\n`): void {
  write(root, path, text);
  commit(root, date, path);
}

function entryDate(xml: string, id: string): string | undefined {
  for (const match of xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)) {
    const entry = match[0];
    if (entry.includes(`<id>${id}</id>`)) return /<updated>([^<]+)<\/updated>/.exec(entry)?.[1];
  }
  return undefined;
}

function statuses(files: Awaited<ReturnType<typeof translationsFile>>): Map<string, string> {
  const records = JSON.parse(String(files[0]?.contents)) as Array<{ url: string; lang: string; status: string }>;
  return new Map(records.map((record) => [`${record.url}\u0000${record.lang}`, record.status]));
}

/** Runs `body` with a logging `git` wrapper first on PATH, returning the log lines it recorded. */
async function withLoggedGit<T>(body: (logs: () => string[]) => Promise<T>): Promise<T> {
  const bin = mkdtempSync(join(tmpdir(), "git-dates-batch-bin-"));
  const log = join(bin, "calls.log");
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const original = process.env.PATH;
  try {
    writeFileSync(
      join(bin, "git"),
      ['#!/bin/sh', `printf '%s\\n' "$*" >> '${log}'`, `exec '${realGit}' "$@"`, ""].join("\n"),
    );
    chmodSync(join(bin, "git"), 0o755);
    process.env.PATH = original === undefined ? bin : `${bin}:${original}`;
    return await body(() =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== ""),
    );
  } finally {
    if (original === undefined) delete process.env.PATH;
    else process.env.PATH = original;
    rmSync(bin, { recursive: true, force: true });
  }
}

async function withPath<T>(path: string, body: () => Promise<T>): Promise<T> {
  const original = process.env.PATH;
  process.env.PATH = path;
  try {
    return await body();
  } finally {
    if (original === undefined) delete process.env.PATH;
    else process.env.PATH = original;
  }
}

test(
  "feed and translations share one batched git history read and keep canonical UTC dates",
  { skip: hasGit && posix ? false : "git and a POSIX shell are required" },
  async () => {
    const root = repository();
    try {
      writeCommit(root, "guide/a.md", "2026-09-15T00:00:00Z");
      writeCommit(root, "guide/a.md", "2026-10-05T12:00:00+03:30", "# changed\n");
      writeCommit(root, "guide/b.md", "2026-10-02T00:00:00Z");
      writeCommit(root, "fa/guide/a.md", "2026-09-01T10:00:00Z");
      writeCommit(root, "fa/guide/b.md", "2026-09-02T00:00:00Z");

      const model = site(
        [
          page("/guide/a/", { lang: "en", source: { ...POS, file: "guide/a.md" } }),
          page("/fa/guide/a/", { lang: "fa", source: { ...POS, file: "fa/guide/a.md" } }),
          page("/guide/b/", { lang: "en", source: { ...POS, file: "guide/b.md" } }),
          page("/fa/guide/b/", { lang: "fa", source: { ...POS, file: "fa/guide/b.md" } }),
        ],
        { url: "https://x.io", languages: LANGUAGES },
      );

      await withLoggedGit(async (logs) => {
        const feedFiles = await changesFeed(model, root);
        const translationFiles = await translationsFile(model, root);
        const logCalls = logs().filter((call) => call.startsWith("log "));
        assert.equal(logCalls.length, 1, `one whole-root log serves every page: ${logCalls.join(" | ")}`);

        const xml = String(feedFiles[0]?.contents);
        assert.equal(entryDate(xml, "https://x.io/guide/a/"), "2026-10-05T08:30:00.000Z");
        assert.equal(entryDate(xml, "https://x.io/guide/b/"), "2026-10-02T00:00:00.000Z");
        assert.equal(entryDate(xml, "https://x.io/fa/guide/a/"), "2026-09-01T10:00:00.000Z");

        const status = statuses(translationFiles);
        assert.equal(status.get("/guide/a/\u0000fa"), "stale");
        assert.equal(status.get("/guide/b/\u0000fa"), "stale");
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "renamed, deleted, and untracked files keep their last-commit and fallback behavior",
  { skip: hasGit ? false : "git is not installed" },
  async () => {
    const root = repository();
    try {
      writeCommit(root, "guide/old.md", "2026-10-01T00:00:00Z");
      execFileSync("git", ["mv", "guide/old.md", "guide/new.md"], { cwd: root });
      commit(root, "2026-10-20T00:00:00Z", "rename");

      writeCommit(root, "guide/deleted.md", "2026-09-01T00:00:00Z");
      rmSync(join(root, "guide/deleted.md"));
      commit(root, "2026-12-01T00:00:00Z", "delete");

      writeCommit(root, "fa/guide/old.md", "2026-11-01T00:00:00Z");
      writeCommit(root, "fa/guide/deleted.md", "2026-11-01T00:00:00Z");
      write(root, "guide/untracked.md", "# Untracked\n");

      const model = site(
        [
          page("/guide/new/", { source: { ...POS, file: "guide/new.md" } }),
          page("/guide/old/", {
            source: { ...POS, file: "guide/old.md" },
            frontMatter: { last_modified_at: "2026-10-05" },
          }),
          page("/fa/guide/old/", {
            lang: "fa",
            source: { ...POS, file: "fa/guide/old.md" },
          }),
          page("/guide/deleted/", {
            source: { ...POS, file: "guide/deleted.md" },
            frontMatter: { last_modified_at: "2026-10-05" },
          }),
          page("/fa/guide/deleted/", {
            lang: "fa",
            source: { ...POS, file: "fa/guide/deleted.md" },
          }),
          page("/guide/untracked/", { source: { ...POS, file: "guide/untracked.md" } }),
        ],
        { url: "https://x.io", languages: LANGUAGES },
      );

      const xml = String((await changesFeed(model, root))[0]?.contents);
      assert.equal(entryDate(xml, "https://x.io/guide/new/"), "2026-10-20T00:00:00.000Z");
      assert.equal(entryDate(xml, "https://x.io/guide/old/"), "2026-10-05T00:00:00.000Z");
      assert.equal(
        entryDate(xml, "https://x.io/guide/deleted/"),
        "2026-10-05T00:00:00.000Z",
        "a deleted file's history is not used when the file is absent",
      );
      assert.equal(entryDate(xml, "https://x.io/guide/untracked/"), undefined);

      const status = statuses(await translationsFile(model, root));
      assert.equal(status.get("/guide/old/\u0000fa"), "translated", "the missing old path falls back to front matter");
      assert.equal(
        status.get("/guide/deleted/\u0000fa"),
        "translated",
        "a deleted source falls back to front matter, never its deletion commit",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "a subdirectory site resolves relative git dates and the repository dir prefix",
  { skip: hasGit ? false : "git is not installed" },
  async () => {
    const root = repository();
    try {
      writeCommit(root, "docs/guide/install.md", "2026-10-05T12:00:00+03:30");
      writeCommit(root, "docs/fa/guide/install.md", "2026-09-01T00:00:00Z");
      const siteRoot = join(root, "docs");
      const model = site(
        [
          page("/guide/install/", { lang: "en", source: { ...POS, file: "docs/guide/install.md" } }),
          page("/fa/guide/install/", { lang: "fa", source: { ...POS, file: "docs/fa/guide/install.md" } }),
        ],
        {
          url: "https://x.io",
          repository: { url: "https://github.com/x/y", dir: "docs" },
          languages: LANGUAGES,
        },
      );

      const xml = String((await changesFeed(model, siteRoot))[0]?.contents);
      assert.equal(entryDate(xml, "https://x.io/guide/install/"), "2026-10-05T08:30:00.000Z");
      const status = statuses(await translationsFile(model, siteRoot));
      assert.equal(status.get("/guide/install/\u0000fa"), "stale");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "a merge conflict resolution keeps the merge date and files created in the merge",
  { skip: hasGit ? false : "git is not installed" },
  async () => {
    const root = repository();
    try {
      writeCommit(root, "guide/a.md", "2026-01-01T00:00:00Z", "base\n");
      const main = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
      execFileSync("git", ["checkout", "-q", "-b", "topic"], { cwd: root });
      writeCommit(root, "guide/a.md", "2026-01-03T00:00:00Z", "topic\n");
      execFileSync("git", ["checkout", "-q", main], { cwd: root });
      writeCommit(root, "guide/a.md", "2026-01-02T00:00:00Z", "main\n");
      const merge = spawnSync("git", ["merge", "topic"], { cwd: root, encoding: "utf8" });
      assert.notEqual(merge.status, 0, "the two sides conflict");
      write(root, "guide/a.md", "resolved\n");
      write(root, "guide/created.md", "created in the merge\n");
      execFileSync("git", ["add", "-A"], { cwd: root });
      const mergeEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: "Git Dates Test",
        GIT_AUTHOR_EMAIL: "git-dates@example.com",
        GIT_COMMITTER_NAME: "Git Dates Test",
        GIT_COMMITTER_EMAIL: "git-dates@example.com",
        GIT_AUTHOR_DATE: "2026-01-06T00:00:00Z",
        GIT_COMMITTER_DATE: "2026-01-06T00:00:00Z",
      };
      execFileSync("git", ["commit", "-q", "-m", "merge topic"], { cwd: root, env: mergeEnv });

      const model = site(
        [
          page("/guide/a/", { source: { ...POS, file: "guide/a.md" } }),
          page("/guide/created/", { source: { ...POS, file: "guide/created.md" } }),
        ],
        { url: "https://x.io" },
      );
      const xml = String((await changesFeed(model, root))[0]?.contents);
      assert.equal(entryDate(xml, "https://x.io/guide/a/"), "2026-01-06T00:00:00.000Z");
      assert.equal(entryDate(xml, "https://x.io/guide/created/"), "2026-01-06T00:00:00.000Z");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "a merge resolution that keeps one parent's older file reports that parent's date",
  { skip: hasGit ? false : "git is not installed" },
  async () => {
    const root = repository();
    try {
      writeCommit(root, "guide/a.md", "2026-01-01T00:00:00Z", "base a\n");
      writeCommit(root, "guide/b.md", "2026-01-01T00:00:00Z", "base b\n");
      const main = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
      execFileSync("git", ["checkout", "-q", "-b", "topic"], { cwd: root });
      writeCommit(root, "guide/a.md", "2026-01-05T00:00:00Z", "topic a\n");
      writeCommit(root, "guide/b.md", "2026-01-05T00:00:00Z", "topic b\n");
      execFileSync("git", ["checkout", "-q", main], { cwd: root });
      writeCommit(root, "guide/a.md", "2026-01-03T00:00:00Z", "main a\n");
      writeCommit(root, "guide/b.md", "2026-01-03T00:00:00Z", "main b\n");
      const merge = spawnSync("git", ["merge", "topic"], { cwd: root, encoding: "utf8" });
      assert.notEqual(merge.status, 0, "the two sides conflict");
      write(root, "guide/a.md", "main a\n");
      write(root, "guide/b.md", "topic b\n");
      execFileSync("git", ["add", "-A"], { cwd: root });
      execFileSync("git", ["commit", "-q", "-m", "merge topic"], {
        cwd: root,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Git Dates Test",
          GIT_AUTHOR_EMAIL: "git-dates@example.com",
          GIT_COMMITTER_NAME: "Git Dates Test",
          GIT_COMMITTER_EMAIL: "git-dates@example.com",
          GIT_AUTHOR_DATE: "2026-01-06T00:00:00Z",
          GIT_COMMITTER_DATE: "2026-01-06T00:00:00Z",
        },
      });

      const model = site(
        [
          page("/guide/a/", { source: { ...POS, file: "guide/a.md" } }),
          page("/guide/b/", { source: { ...POS, file: "guide/b.md" } }),
        ],
        { url: "https://x.io" },
      );
      const xml = String((await changesFeed(model, root))[0]?.contents);
      assert.equal(entryDate(xml, "https://x.io/guide/a/"), "2026-01-03T00:00:00.000Z");
      assert.equal(entryDate(xml, "https://x.io/guide/b/"), "2026-01-05T00:00:00.000Z");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("non-git folders and failed git history fall back to front matter without throwing", async () => {
  const plain = mkdtempSync(join(tmpdir(), "git-dates-plain-"));
  try {
    write(plain, "guide/install.md", "# Install\n");
    const feedModel = site(
      [
        page("/install/", { source: { ...POS, file: "guide/install.md" } }),
        page("/dated/", { frontMatter: { last_modified_at: "2026-10-01" } }),
      ],
      { url: "https://x.io" },
    );
    const xml = String((await changesFeed(feedModel, plain))[0]?.contents);
    assert.equal(entryDate(xml, "https://x.io/install/"), undefined);
    assert.equal(entryDate(xml, "https://x.io/dated/"), "2026-10-01T00:00:00.000Z");

    const translationModel = site(
      [
        page("/guide/x/", {
          lang: "en",
          source: { ...POS, file: "guide/install.md" },
          frontMatter: { last_modified_at: "2026-10-01" },
        }),
        page("/fa/guide/x/", {
          lang: "fa",
          source: { ...POS, file: "guide/install.md" },
          frontMatter: { last_modified_at: "2026-09-01" },
        }),
      ],
      { languages: LANGUAGES },
    );
    assert.equal(statuses(await translationsFile(translationModel, plain)).get("/guide/x/\u0000fa"), "stale");
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }

  if (posix) {
    const root = mkdtempSync(join(tmpdir(), "git-dates-failing-"));
    const bin = mkdtempSync(join(tmpdir(), "git-dates-failing-bin-"));
    try {
      write(root, "guide/install.md", "# Install\n");
      writeFileSync(
        join(bin, "git"),
        [
          "#!/bin/sh",
          'if [ "$1" = "rev-parse" ]; then',
          "  printf 'true\\n0123456789abcdef0123456789abcdef01234567\\n'",
          "  exit 0",
          "fi",
          "exit 128",
          "",
        ].join("\n"),
      );
      chmodSync(join(bin, "git"), 0o755);
      const model = site(
        [
          page("/install/", { source: { ...POS, file: "guide/install.md" } }),
          page("/dated/", { frontMatter: { last_modified_at: "2026-10-01" } }),
        ],
        { url: "https://x.io" },
      );
      await withPath(bin, async () => {
        const xml = String((await changesFeed(model, root))[0]?.contents);
        assert.equal(entryDate(xml, "https://x.io/install/"), undefined);
        assert.equal(entryDate(xml, "https://x.io/dated/"), "2026-10-01T00:00:00.000Z");
      });

      const missingGit = mkdtempSync(join(tmpdir(), "git-dates-nogit-bin-"));
      try {
        await withPath(missingGit, async () => {
          const translationModel = site(
            [
              page("/guide/x/", {
                lang: "en",
                source: { ...POS, file: "guide/install.md" },
                frontMatter: { last_modified_at: "2026-10-01" },
              }),
              page("/fa/guide/x/", {
                lang: "fa",
                source: { ...POS, file: "guide/install.md" },
                frontMatter: { last_modified_at: "2026-09-01" },
              }),
            ],
            { languages: LANGUAGES },
          );
          const files = await translationsFile(translationModel, root);
          assert.equal(statuses(files).get("/guide/x/\u0000fa"), "stale");
        });
      } finally {
        rmSync(missingGit, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
    }
  }
});
