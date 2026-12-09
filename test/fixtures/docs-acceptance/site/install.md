---
title: Install and quickstart
description: Install Mizzen, write a mizzen.yml, and build a site from a folder of Markdown.
---

# Install and quickstart

Mizzen turns a folder of Markdown into a static docs site. This guide marks two commands as acceptance blocks: the
first proves installation, the second proves the build.

## Install

```sh test
npm install --save-dev @velella/mizzen @velella/lateen
```
```output
added a package
```

## Build

```sh test
npx mizzen build . --out dist
```
```output
wrote dist
```

The two `output` fences above are examples of the text a reader sees; the acceptance report compares them like any other
example.
