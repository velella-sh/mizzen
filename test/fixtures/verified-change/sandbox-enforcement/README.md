# Sandbox enforcement fixture

A representative receipt for `acc-0210-sandbox-enforcement-1`: one version 1 run of the `triangle` example, recorded
under a `sandbox-exec` boundary, its version 1 profile, and one invalid receipt per refusal reason. `receipt.valid.json`
is the accepted case; the other three each change one thing and must produce exactly the `path` and `code` named in
`expected.json`.

`receipt.unconfined.json` is refused twice for the same reason: the reader will not return it (`sandbox.receipt-shape`),
and a verifier that is handed the value directly names `sandbox.unconfined`. The two codes are recorded together so a
reader and a verifier cannot disagree about a receipt that claims no boundary.

The `snapshot` digest is a fixed value: this fixture is about the enforcement record, not about a real source tree, so no
test ever recomputes it.
