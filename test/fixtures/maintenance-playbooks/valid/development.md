---
version: 1
scope: development
title: Develop the engine
---

# Develop the engine

## When to use

You are changing the engine and want the checks CI runs.

## Steps

```sh
npm ci
npm run typecheck
mizzen check site
```

## Diagnostics

| Code | What it means |
| --- | --- |
| `test-suite.failed` | A test failed at its recorded file and line. |

## Recovery

Fix the first failure and rerun its tier.
