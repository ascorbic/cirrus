---
"@getcirrus/pds": patch
"@getcirrus/spaces": patch
---

Update `hono` to 4.13.27 and `@simplewebauthn/server` to 13.3.3 for their security fixes. The one most relevant to Cirrus is in hono's CORS middleware, which every request passes through: a regular expression denial of service through a preflight's `Access-Control-Request-Headers` header ([GHSA-8j4g-w8fx-2239](https://github.com/advisories/GHSA-8j4g-w8fx-2239)). No action is needed.
