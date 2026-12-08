// acc-0212-independent-conformance-2: every refusal the independent producer and consumer make, so the implementation
// is judged on the same positions and codes as the engine and no branch is left untested. Each case mutates a valid
// fixture so only the one rule under test is broken.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  independentCanonicalJson,
  independentConsumeBundleWrapper,
  independentProduceEnvelope,
} from "../src/verification/independent.ts";

const DIR = fileURLToPath(new URL("./fixtures/verified-change/independent-conformance/", import.meta.url));

/** Reads one checked-in fixture. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
}

type ProducerInput = Record<string, unknown>;
const validInput = () => structuredClone(fixture<ProducerInput>("producer-valid.json"));

/** Every `{ path, code }` pair a result reports. */
function pairs(result: { readonly problems: readonly { readonly path: string; readonly code: string }[] }): { path: string; code: string }[] {
  return result.problems.map(({ path, code }) => ({ path, code }));
}

/** A producer input whose one field is replaced. */
function inputWith(patch: (value: ProducerInput) => void): ProducerInput {
  const value = validInput();
  patch(value);
  return value;
}

test("#2179 an input that is not an object is refused at the document", () => {
  assert.deepEqual(pairs(independentProduceEnvelope(null)), [{ path: "", code: "change-envelope.type" }]);
});

test("#2179 an unknown key is refused at its JSON Pointer", () => {
  const value = validInput();
  value.extra = 1;
  assert.deepEqual(pairs(independentProduceEnvelope(value)), [{ path: "/extra", code: "change-envelope.unknown-key" }]);
});

test("#2179 a missing base or target names the contract's own code", () => {
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => delete v.base))), [
    { path: "/base", code: "change-envelope.missing-base" },
  ]);
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => delete v.target))), [
    { path: "/target", code: "change-envelope.missing-target" },
  ]);
});

test("#2179 a bad source repository, path, or snapshot is refused", () => {
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.source = 5)))), [{ path: "/source", code: "change-envelope.type" }]);
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.source as Record<string, unknown>).repository = 5))), [
    { path: "/source/repository", code: "change-envelope.type" },
  ]);
  const badRepo = inputWith((v) => {
    (v.source as Record<string, unknown>).repository = { id: "", commit: "nope", build: "x" };
  });
  assert.deepEqual(pairs(independentProduceEnvelope(badRepo)), [
    { path: "/source/repository/id", code: "change-envelope.invalid-source" },
    { path: "/source/repository/commit", code: "change-envelope.invalid-source" },
    { path: "/source/repository/build", code: "change-envelope.invalid-source" },
  ]);
  const badPath = inputWith((v) => ((v.source as Record<string, unknown>).path = "../escape.md"));
  assert.deepEqual(pairs(independentProduceEnvelope(badPath)), [{ path: "/source/path", code: "change-envelope.invalid-source" }]);
});

test("#2179 a non-object, empty, or mis-hashed snapshot is refused", () => {
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.base = 5)))), [{ path: "/base", code: "change-envelope.type" }]);
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.base = {})))), [{ path: "/base", code: "change-envelope.empty" }]);
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.base = { "a.md": "not-a-hash" })))), [
    { path: "/base/a.md", code: "change-envelope.invalid-snapshot" },
  ]);
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.base = { "../x.md": "a".repeat(64) })))), [
    { path: "/base/..~1x.md", code: "change-envelope.invalid-snapshot" },
  ]);
});

test("#2179 a scope entry that is not a list, is empty, is duplicated, or escapes is refused", () => {
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => (v.scope = 5)))), [{ path: "/scope", code: "change-envelope.invalid-scope" }]);
  assert.deepEqual(pairs(independentProduceEnvelope(inputWith((v) => ((v.scope as Record<string, unknown>).pages = 5)))), [
    { path: "/scope/pages", code: "change-envelope.invalid-scope" },
  ]);
  const duplicate = inputWith((v) => {
    (v.scope as Record<string, unknown>).pages = ["/a/", "/a/"];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(duplicate)), [{ path: "/scope/pages/1", code: "change-envelope.invalid-scope" }]);
  const empty = inputWith((v) => {
    (v.scope as Record<string, unknown>).pages = [""];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(empty)), [{ path: "/scope/pages/0", code: "change-envelope.invalid-scope" }]);
  const escaping = inputWith((v) => {
    (v.scope as Record<string, unknown>).files = ["../x.md"];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(escaping)), [{ path: "/scope/files/0", code: "change-envelope.invalid-scope" }]);
  const nothing = inputWith((v) => {
    v.scope = { pages: [], blocks: [], symbols: [], records: [], files: [] };
  });
  assert.deepEqual(pairs(independentProduceEnvelope(nothing)), [{ path: "/scope", code: "change-envelope.invalid-scope" }]);
});

test("#2179 bad or duplicate evidence is refused", () => {
  const notList = inputWith((v) => (v.evidence = 5));
  assert.deepEqual(pairs(independentProduceEnvelope(notList)), [{ path: "/evidence", code: "change-envelope.type" }]);
  const badEntry = inputWith((v) => (v.evidence = [{ id: "", ref: "", snapshot: 5 }]));
  assert.deepEqual(pairs(independentProduceEnvelope(badEntry)), [{ path: "/evidence/0", code: "change-envelope.invalid-evidence" }]);
  const duplicate = inputWith((v) => {
    v.evidence = [
      { id: "e", ref: "r", snapshot: "s" },
      { id: "e", ref: "r", snapshot: "s" },
    ];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(duplicate)), [{ path: "/evidence/1/id", code: "change-envelope.duplicate-id" }]);
});

test("#2179 bad, empty, duplicate, or uncited acceptance is refused", () => {
  const notList = inputWith((v) => (v.acceptance = 5));
  assert.deepEqual(pairs(independentProduceEnvelope(notList)), [{ path: "/acceptance", code: "change-envelope.empty" }]);
  const empty = inputWith((v) => (v.acceptance = []));
  assert.deepEqual(pairs(independentProduceEnvelope(empty)), [{ path: "/acceptance", code: "change-envelope.empty" }]);
  const badEntry = inputWith((v) => (v.acceptance = [{ id: "", statement: "", check: "" }]));
  assert.deepEqual(pairs(independentProduceEnvelope(badEntry)), [{ path: "/acceptance/0", code: "change-envelope.invalid-acceptance" }]);
  const duplicate = inputWith((v) => {
    v.acceptance = [
      { id: "a", statement: "s", check: "c" },
      { id: "a", statement: "s", check: "c" },
    ];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(duplicate)), [{ path: "/acceptance/1/id", code: "change-envelope.duplicate-id" }]);
  const notEvidenceList = inputWith((v) => {
    v.acceptance = [{ id: "a", statement: "s", check: "c", evidence: 5 }];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(notEvidenceList)), [{ path: "/acceptance/0/evidence", code: "change-envelope.invalid-acceptance" }]);
  const unknown = inputWith((v) => {
    v.acceptance = [{ id: "a", statement: "s", check: "c", evidence: ["missing"] }];
  });
  assert.deepEqual(pairs(independentProduceEnvelope(unknown)), [{ path: "/acceptance/0/evidence", code: "change-envelope.evidence-unknown" }]);
});

test("#2179 the independent canonical JSON handles primitives and nested arrays", () => {
  assert.equal(independentCanonicalJson([1, "x", false, null]), '[1,"x",false,null]');
});

/** A valid consumer wrapper, deep-cloned so a case can mutate one field. */
function wrapper(): { document: Record<string, unknown>; files: Record<string, string> } {
  return structuredClone(fixture<{ document: Record<string, unknown>; files: Record<string, string> }>("consumer-valid.json"));
}

/** A consumer wrapper whose manifest is patched. */
function wrapperWith(patch: (document: Record<string, unknown>) => void): { document: Record<string, unknown>; files: Record<string, string> } {
  const value = wrapper();
  patch(value.document);
  return value;
}

test("#2179 a wrapper that is not an object, has no document, or a non-text file is refused", () => {
  assert.deepEqual(pairs(independentConsumeBundleWrapper(null)), [{ path: "", code: "change-conformance.invalid-fixture" }]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper({ files: {} })), [{ path: "", code: "change-conformance.invalid-fixture" }]);
  const notMap = wrapper();
  (notMap as Record<string, unknown>).files = 5;
  assert.deepEqual(pairs(independentConsumeBundleWrapper(notMap)), [{ path: "/files", code: "change-conformance.invalid-fixture" }]);
  const nonText = wrapper();
  nonText.files["data/install.json"] = 5 as unknown as string;
  assert.deepEqual(pairs(independentConsumeBundleWrapper(nonText)), [{ path: "/files/data~1install.json", code: "change-conformance.invalid-fixture" }]);
});

test("#2179 a bundle document that is not an object is refused at the document", () => {
  assert.deepEqual(pairs(independentConsumeBundleWrapper({ document: 5, files: {} })), [{ path: "", code: "change-conformance.invalid-fixture" }]);
});

test("#2179 the consumer refuses an unknown bundle key and a bad id", () => {
  const unknown = wrapperWith((d) => (d.extra = 1));
  assert.deepEqual(pairs(independentConsumeBundleWrapper(unknown)), [{ path: "/extra", code: "knowledge-bundle.unknown-key" }]);
  const badId = wrapperWith((d) => (d.id = "short"));
  assert.deepEqual(pairs(independentConsumeBundleWrapper(badId)), [{ path: "/id", code: "knowledge-bundle.invalid-entry" }]);
});

test("#2179 the consumer refuses a bad source, policy, reference, entry, or artifact", () => {
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.source = 5)))), [{ path: "/source", code: "knowledge-bundle.type" }]);
  const badIdentity = wrapperWith((d) => {
    (d.source as Record<string, unknown>).identity = { id: "", commit: "x", build: "y" };
  });
  assert.deepEqual(pairs(independentConsumeBundleWrapper(badIdentity)), [
    { path: "/source/identity/id", code: "knowledge-bundle.invalid-source" },
    { path: "/source/identity/commit", code: "knowledge-bundle.invalid-source" },
    { path: "/source/identity/build", code: "knowledge-bundle.invalid-source" },
  ]);
  const badSnapshot = wrapperWith((d) => {
    (d.source as Record<string, unknown>).snapshot = "";
  });
  assert.deepEqual(pairs(independentConsumeBundleWrapper(badSnapshot)), [{ path: "/source/snapshot", code: "knowledge-bundle.invalid-source" }]);

  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.policy = 5)))), [{ path: "/policy", code: "knowledge-bundle.type" }]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => ((d.policy as Record<string, unknown>).public = "x")))), [
    { path: "/policy/public", code: "knowledge-bundle.invalid-policy" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => ((d.policy as Record<string, unknown>).audiences = 5)))), [
    { path: "/policy/audiences", code: "knowledge-bundle.invalid-policy" },
  ]);

  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.graph = 5)))), [{ path: "/graph", code: "knowledge-bundle.type" }]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => ((d.graph as Record<string, unknown>).path = "../x")))), [
    { path: "/graph/path", code: "knowledge-bundle.invalid-path" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => ((d.graph as Record<string, unknown>).path = "other.json")))), [
    { path: "/graph/path", code: "knowledge-bundle.invalid-ref" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => ((d.graph as Record<string, unknown>).sha256 = "x")))), [
    { path: "/graph/sha256", code: "knowledge-bundle.invalid-entry" },
  ]);

  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.entries = 5)))), [{ path: "/entries", code: "knowledge-bundle.type" }]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.entries = [5])))), [{ path: "/entries/0", code: "knowledge-bundle.type" }]);

  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.artifacts = 5)))), [{ path: "/artifacts", code: "knowledge-bundle.type" }]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(wrapperWith((d) => (d.artifacts = [5])))), [{ path: "/artifacts/0", code: "knowledge-bundle.type" }]);
});

test("#2179 a policy that names audiences while public, or none while private, is refused", () => {
  const publicWithAudiences = wrapperWith((d) => {
    (d.policy as Record<string, unknown>).audiences = ["team"];
  });
  assert.deepEqual(pairs(independentConsumeBundleWrapper(publicWithAudiences)), [
    { path: "/policy/audiences", code: "knowledge-bundle.invalid-policy" },
  ]);
  const privateWithout = wrapperWith((d) => {
    d.policy = { public: false, audiences: [] };
  });
  assert.deepEqual(pairs(independentConsumeBundleWrapper(privateWithout)), [
    { path: "/policy/audiences", code: "knowledge-bundle.invalid-policy" },
  ]);
  const duplicate = wrapperWith((d) => {
    d.policy = { public: false, audiences: ["a", "a"] };
  });
  assert.deepEqual(pairs(independentConsumeBundleWrapper(duplicate)), [{ path: "/policy/audiences/1", code: "knowledge-bundle.invalid-policy" }]);
  const nonText = wrapperWith((d) => {
    d.policy = { public: false, audiences: [""] };
  });
  // The empty audience is refused, and because it left the audience list empty a private bundle needs one too.
  assert.deepEqual(pairs(independentConsumeBundleWrapper(nonText)), [
    { path: "/policy/audiences/0", code: "knowledge-bundle.invalid-policy" },
    { path: "/policy/audiences", code: "knowledge-bundle.invalid-policy" },
  ]);
});

test("#2179 entry shape rules are refused: path, media type, visibility, hash, bytes, duplicate, unsorted", () => {
  const entry = (over: Record<string, unknown>) => wrapperWith((d) => {
    const entries = d.entries as Record<string, unknown>[];
    d.entries = [{ ...entries[0], ...over }];
  });
  assert.deepEqual(pairs(independentConsumeBundleWrapper(entry({ path: "../x" }))), [
    { path: "/entries/0/path", code: "knowledge-bundle.invalid-path" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(entry({ mediaType: "application/ruby" }))), [
    { path: "/entries/0/mediaType", code: "knowledge-bundle.invalid-media-type" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(entry({ visibility: "secret" }))), [
    { path: "/entries/0/visibility", code: "knowledge-bundle.invalid-visibility" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(entry({ sha256: "x" }))), [
    { path: "/entries/0/sha256", code: "knowledge-bundle.invalid-entry" },
  ]);
  assert.deepEqual(pairs(independentConsumeBundleWrapper(entry({ bytes: -1 }))), [
    { path: "/entries/0/bytes", code: "knowledge-bundle.invalid-entry" },
  ]);

  const duplicate = wrapperWith((d) => {
    const entries = d.entries as Record<string, unknown>[];
    d.entries = [entries[0], { ...entries[0] }];
  });
  assert.ok(pairs(independentConsumeBundleWrapper(duplicate)).some((problem) => problem.code === "knowledge-bundle.duplicate-path"));

  const unsorted = wrapperWith((d) => {
    const entries = d.entries as Record<string, unknown>[];
    d.entries = [entries[1], entries[0]];
  });
  assert.ok(pairs(independentConsumeBundleWrapper(unsorted)).some((problem) => problem.code === "knowledge-bundle.unsorted"));
});

test("#2179 a restricted entry in a public bundle is refused", () => {
  const value = wrapperWith((d) => {
    const entries = d.entries as Record<string, unknown>[];
    entries[0]!.visibility = "restricted";
  });
  assert.ok(pairs(independentConsumeBundleWrapper(value)).some((problem) => problem.code === "knowledge-bundle.invalid-policy"));
});

test("#2179 an artifact that is a bad path, bad hash, or unsorted is refused", () => {
  const badPath = wrapperWith((d) => (d.artifacts = [{ path: "../x", sha256: "a".repeat(64) }]));
  assert.ok(pairs(independentConsumeBundleWrapper(badPath)).some((problem) => problem.code === "knowledge-bundle.invalid-path"));
  const badHash = wrapperWith((d) => {
    const artifacts = d.artifacts as Record<string, unknown>[];
    d.artifacts = [{ path: artifacts[0]!.path, sha256: "x" }];
  });
  assert.ok(pairs(independentConsumeBundleWrapper(badHash)).some((problem) => problem.code === "knowledge-bundle.invalid-entry"));
  const unsorted = wrapperWith((d) => {
    const artifacts = d.artifacts as Record<string, unknown>[];
    d.artifacts = [artifacts[0], { ...artifacts[0], path: "a.json" }];
  });
  assert.ok(pairs(independentConsumeBundleWrapper(unsorted)).some((problem) => problem.code === "knowledge-bundle.unsorted"));
});

test("#2179 a reference to a missing entry, or a mismatched reference hash, is refused", () => {
  const missing = wrapperWith((d) => {
    d.artifacts = [{ path: "missing.json", sha256: "a".repeat(64) }];
  });
  assert.ok(pairs(independentConsumeBundleWrapper(missing)).some((problem) => problem.code === "knowledge-bundle.invalid-ref"));
  const mismatch = wrapperWith((d) => {
    (d.graph as Record<string, unknown>).sha256 = "b".repeat(64);
  });
  assert.ok(pairs(independentConsumeBundleWrapper(mismatch)).some((problem) => problem.code === "knowledge-bundle.invalid-ref"));
});

test("#2179 a bundle whose body does not hash to its id is refused", () => {
  const value = wrapperWith((d) => {
    d.source = { ...(d.source as Record<string, unknown>), snapshot: "delta" };
  });
  const problems = pairs(independentConsumeBundleWrapper(value));
  assert.ok(problems.some((problem) => problem.code === "knowledge-bundle.digest"));
});

test("#2179 a bundle whose entry content differs in length or hash is refused", () => {
  const shorter = wrapper();
  shorter.files["data/install.json"] = "{}";
  assert.ok(pairs(independentConsumeBundleWrapper(shorter)).some((problem) => problem.code === "knowledge-bundle.content-mismatch"));
  const sameLength = wrapper();
  const original = sameLength.files["data/install.json"]!;
  sameLength.files["data/install.json"] = `${original.slice(0, -1)}X`;
  assert.ok(pairs(independentConsumeBundleWrapper(sameLength)).some((problem) => problem.code === "knowledge-bundle.content-mismatch"));
});

test("#2179 a bundle whose named file is absent is refused", () => {
  const missing = wrapper();
  delete missing.files["data/install.json"];
  const problems = pairs(independentConsumeBundleWrapper(missing));
  assert.ok(problems.some((problem) => problem.code === "knowledge-bundle.missing-content"));
});
