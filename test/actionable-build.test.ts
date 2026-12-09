/**
 * `mizzen build --report` projects the build's own invalidation plan: the widest rebuild, the changed inputs behind it,
 * and the next action. A narrow plan names the input to inspect at its position; a complete plan names the full-build
 * reason that blocked narrowing; a plan that rebuilt nothing says so.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { actionableBuildReport } from "../src/actionable/build.ts";
import { formatActionableReport } from "../src/actionable/format.ts";
import type { InvalidationPlan } from "../src/contracts/invalidation.ts";

const POS = { file: "guide/install.md", line: 1, column: 1, endLine: 1, endColumn: 9 };

const narrow: InvalidationPlan = {
  complete: false,
  reasons: [],
  changes: [{ kind: "changed", path: "guide/install.md", node: "page:guide/install.md" }],
  outputs: [{
    id: "output:guide/install/index.html",
    url: "/guide/install/",
    action: "rebuild",
    direct: [{
      kind: "changed",
      node: "page:guide/install.md",
      explanation: "output:guide/install/index.html → page:guide/install.md (changed)",
      chain: [
        { id: "output:guide/install/index.html", kind: "output", path: "/guide/install/" },
        { id: "page:guide/install.md", kind: "page", path: "guide/install.md", pos: POS },
      ],
    }],
    transitive: [],
  }],
  collections: [],
};

const complete: InvalidationPlan = {
  complete: true,
  reasons: [{ kind: "theme", detail: "A theme change can affect every page, and the graph cannot read theme files." }],
  changes: [],
  outputs: [{
    id: "output:index.html",
    url: "/",
    action: "rebuild",
    direct: [],
    transitive: [{
      kind: "global",
      node: "global:theme",
      explanation: "output:index.html → theme (global)",
      chain: [
        { id: "output:index.html", kind: "output", path: "/" },
        { id: "global:theme", kind: "external", path: "theme" },
      ],
    }],
  }],
  collections: [],
};

const empty: InvalidationPlan = { complete: false, reasons: [], changes: [], outputs: [], collections: [] };

test("a narrow plan names the widest output, its changed input at its position, and the fix", () => {
  const report = actionableBuildReport(narrow);
  assert.equal(report.version, 1);
  assert.equal(report.source, "build");
  assert.equal(report.bottleneck.kind, "output");
  assert.equal(report.bottleneck.id, "/guide/install/");
  assert.deepEqual(report.bottleneck.measure, { unit: "causes", value: 1 });

  assert.ok(report.rebuild.some((cause) => cause.kind === "changed" && cause.detail === "guide/install.md (changed)"));
  const cause = report.rebuild.find((entry) => entry.output === "/guide/install/");
  assert.equal(cause?.pos?.file, "guide/install.md");

  const fix = report.fix.find((entry) => entry.code === "actionable.inspect-input");
  assert.equal(fix?.detail, "Inspect guide/install.md to confirm /guide/install/ must rebuild.");
  assert.deepEqual(fix?.pos, POS);

  const text = formatActionableReport(report);
  assert.match(text, /actionable v1 \(build\)/);
  assert.match(text, /bottleneck output \/guide\/install\//);
  assert.match(text, /rebuild changed: guide\/install\.md \(changed\)/);
  assert.match(text, /fix actionable\.inspect-input:/);
  assert.equal(text, formatActionableReport(actionableBuildReport(narrow)), "the same plan renders the same bytes");
});

test("a complete plan names the full-build reason instead of a widest output", () => {
  const report = actionableBuildReport(complete);
  assert.equal(report.bottleneck.kind, "stage");
  assert.equal(report.bottleneck.id, "outputs");
  assert.deepEqual(report.bottleneck.measure, { unit: "events", value: 1 });
  assert.match(report.bottleneck.detail, /A theme change can affect every page/);
  assert.ok(report.rebuild.some((cause) => cause.kind === "global" && cause.detail.startsWith("Full build:")));
  assert.ok(report.fix.some((fix) => fix.code === "actionable.full-build-reason"), "the full-build reason has a fix");
});

test("an input the graph cannot name becomes the fix that adds it", () => {
  const unknown: InvalidationPlan = {
    complete: false,
    reasons: [],
    changes: [{ kind: "changed", path: "guide/new.md" }],
    outputs: [{
      id: "output:/guide/new/",
      url: "/guide/new/",
      action: "rebuild",
      direct: [{
        kind: "unknown",
        node: "unknown:guide/new.md",
        explanation: "output:/guide/new/ → guide/new.md (unknown)",
        chain: [
          { id: "output:/guide/new/", kind: "output", path: "/guide/new/" },
          { id: "unknown:guide/new.md", kind: "external", path: "guide/new.md" },
        ],
      }],
      transitive: [],
    }],
    collections: [],
  };
  const report = actionableBuildReport(unknown);
  const fix = report.fix.find((entry) => entry.code === "actionable.register-input");
  assert.equal(fix?.detail, "Add guide/new.md to the dependency graph so /guide/new/ can narrow next time.");
  assert.equal(fix?.pos, undefined);

  const renamed: InvalidationPlan = {
    complete: true,
    reasons: [{ kind: "renamed", detail: "guide/old.md was renamed to guide/new.md." }],
    changes: [{ kind: "renamed", from: "guide/old.md", path: "guide/new.md" }],
    outputs: complete.outputs,
    collections: [],
  };
  const renameFix = actionableBuildReport(renamed).fix.find((entry) => entry.code === "actionable.register-rename");
  assert.equal(renameFix?.detail, 'Register "guide/old.md → guide/new.md" in the dependency graph so the next build can narrow.');
});

test("a build that rebuilt nothing says so and names no cause or fix", () => {
  const report = actionableBuildReport(empty);
  assert.equal(report.bottleneck.kind, "stage");
  assert.equal(report.bottleneck.id, "outputs");
  assert.deepEqual(report.bottleneck.measure, { unit: "events", value: 0 });
  assert.match(report.bottleneck.detail, /Nothing was rebuilt/);
  assert.deepEqual(report.rebuild, []);
  assert.deepEqual(report.fix, []);
  assert.deepEqual(report.failures, []);
});
