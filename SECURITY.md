# Security policy

## Support matrix

The version 1 [support and backport policy](docs/support-policy.md) fixes which releases are supported, the Node.js
range they run on, and how long fixes and security backports last. The machine-readable matrix is
[`support/matrix.json`](support/matrix.json); `node scripts/support-policy.ts` checks that this document and the matrix
agree.

<!-- support-policy:start -->
| Version | Released | Supported until | Security backports until |
| --- | --- | --- | --- |
| `0.2.15` | 2026-12-29 | 2027-06-29 | 2027-12-29 |
| `0.2.14` | 2026-12-27 | 2027-06-27 | 2027-12-27 |
| `0.2.13` | 2026-12-13 | 2027-06-13 | 2027-12-13 |

Node.js: `>=24`. Support period: `6` months. Security backports: `12` months.
<!-- support-policy:end -->

Supported releases receive fixes during the support period. A release with a date in the security backports column
receives security fixes through that date; a release whose column says `none` receives no backports.

## Reporting a vulnerability

Report a suspected vulnerability in the engine, CLI, or release process through
[GitHub private vulnerability reporting](https://github.com/velella-sh/mizzen/security/advisories/new).

Include the affected Mizzen and Node.js versions, the impact, and enough detail for
a maintainer to investigate. Remove credentials and private site content from attachments.

Maintainers will coordinate disclosure with the reporter and publish a security
advisory when a fix is available. Allow up to 90 days for coordinated disclosure.
