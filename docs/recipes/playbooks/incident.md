---
version: 1
scope: incident
title: Handle an incident
---

# Handle an incident

## When to use

A published site is wrong or unavailable, a build is stuck, or a credential may have leaked. You want to contain the
damage, restore the last good state, and leave a record.

## Steps

1. Establish what is wrong, without changing anything.

```sh
mizzen doctor <site>
mizzen check <site>
mizzen stale <site>
```

2. Recover interrupted state. `reproduce` runs one recovery pass, writes a receipt when it moves anything, and
`--rollback` reverses exactly that receipt.

```sh
mizzen reproduce <report> --recover
mizzen reproduce --rollback <receipt>
```

3. Contain and restore: revert the suspect commit, rebuild, and prove the site again.

```sh
git revert <commit>
mizzen build <site> --out dist
mizzen diff <before> <after>
npm run test:coverage
```

4. Record it. Open one issue with the timeline, the receipt, and the diff that proves the restore.

```sh
gh issue create --title "incident: <symptom>" --body "<timeline, receipt, diff>"
```

A leaked credential is rotated before the issue is written; `mizzen doctor` names the finding without printing the
secret.

## Diagnostics

| Code | What it means |
| --- | --- |
| `recovery.build-in-progress` | A previous build died and left its state; `--recover` finishes or quarantines it. |
| `recovery.cache-lock-live` | Another process holds a cache lock; wait for it instead of deleting the lock. |
| `recovery.migration-active` | A migration is in flight; let it finish or restore its receipt. |
| `security-review.no-credential` | A public page renders a credential. Rotate it, then remove it. |

## Recovery

If `--recover` reports a hazard it cannot move, keep the receipt and the build folder: they are the evidence for the
issue. Restore the last published artifact before chasing the cause, so the site is correct while the fix is written.
