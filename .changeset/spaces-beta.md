---
"@getcirrus/spaces": minor
"@getcirrus/space-conformance": minor
"@getcirrus/oauth-provider": minor
"@getcirrus/pds": patch
---

Move spaces to the atproto spaces beta (`@atproto/space` 0.1.0, released as stable `@atproto` packages).

The beta is wire-compatible with the 2026-11-24 alpha: space URIs, tokens, MACs, archives and the stored space data are unchanged. Upgrading needs no `pds spaces reset`. Your spaces, members and KEM key carry over, and you don't need to change any config.

- `com.atproto.space.importRepo` no longer takes policy and member records (`com.atproto.space.policy`, `com.atproto.memberspace.member`) from the imported archive. When you import a space you own, they are published again from the space's configuration, as set by `importSpaceMeta`. This matches the reference PDS.
- `@getcirrus/spaces` and `@getcirrus/space-conformance` now depend on `@atproto/space`, `@atproto/crypto` and the `@atproto/lex-*` packages as normal dependencies instead of bundling pinned alpha builds, and `@getcirrus/oauth-provider` uses `@atproto/oauth-scopes` 0.6.0. Projects that install with pnpm 11 may see these `@atproto` releases added to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` while they are less than a day old; that is expected.
- `ALPHA_BUILD` in `@getcirrus/space-conformance` is now `"0.1.0"`, the `@atproto/space` release the suite is calibrated against.
