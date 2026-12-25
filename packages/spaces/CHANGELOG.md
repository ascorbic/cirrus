# @getcirrus/spaces

## 0.3.1

### Patch Changes

- [#269](https://github.com/ascorbic/cirrus/pull/269) [`ae0e612`](https://github.com/ascorbic/cirrus/commit/ae0e6123985951189049e54eb6f831d1486f9325) Thanks [@Saeris](https://github.com/Saeris)! - Upgrade the `@atcute` protocol libraries to their current major versions (`@atcute/lexicons` 3, `@atcute/atproto` and `@atcute/bluesky` 5, `@atcute/client` 6, `@atcute/crypto`, `@atcute/identity`, `@atcute/identity-resolver` and `@atcute/repo` 3, `@atcute/lexicon-resolver` 2). No action is needed; stored records, commits and the firehose are unchanged. A project that also depends on `@atcute` packages directly installs a single copy of each when it uses these majors.
  
  Record validation now follows the current atproto and Bluesky lexicons, so a few writes are judged differently:
  
  - Fields Bluesky has added since are now checked instead of passed through: a profile's `links`, a chat declaration's `allowGroupInvites`, an external embed's `associatedRefs`, and gallery embeds (`app.bsky.embed.gallery`) in posts. A record with a malformed value in one of them is now refused with `InvalidRecord`.
  - Video embed alt text is no longer limited to 1,000 graphemes, as the lexicon no longer limits it.
  - A record that names `constructor`, `toString` or `__proto__` as a union member's `$type` is now accepted as an unknown type, as other unknown types are, instead of failing with a 500 error.
  - Datetimes with years 0001 to 0009 are accepted. A blob whose `ref` has keys besides `$link`, and the 8-character empty-digest CID, are refused.
  - Fields in the AT-URI format (the subject of a like or repost, a reply's root and parent, a quoted record, a list item's list, a pinned post, and the like) also accept `at:space/` URIs, as the reference PDS does. Malformed `at:space/` URIs are refused.
  
  A `did:web` document served as `application/did+json` now resolves. It was refused before, so a request proxied to a service that serves its document that way, such as `did:web:api.tangled.org`, failed with `DID not found`.
  
  DID documents that carry fields beyond the core set are now served from the DID cache instead of being resolved again on every request.
  
  Permission sets are only resolved from an account whose DID document lists its `#atproto` key with that DID as the `controller` and a signing key type (`Multikey`, `EcdsaSecp256k1VerificationKey2019` or `EcdsaSecp256r1VerificationKey2019`); a permission set published under any other DID document can no longer be resolved.

- [#269](https://github.com/ascorbic/cirrus/pull/269) [`ae0e612`](https://github.com/ascorbic/cirrus/commit/ae0e6123985951189049e54eb6f831d1486f9325) Thanks [@Saeris](https://github.com/Saeris)! - Update `hono` to 4.13.27 and `@simplewebauthn/server` to 13.3.3 for their security fixes. The one most relevant to Cirrus is in hono's CORS middleware, which every request passes through: a regular expression denial of service through a preflight's `Access-Control-Request-Headers` header ([GHSA-8j4g-w8fx-2239](https://github.com/advisories/GHSA-8j4g-w8fx-2239)). No action is needed.

## 0.3.0

### Minor Changes

- [#274](https://github.com/ascorbic/cirrus/pull/274) [`cf46385`](https://github.com/ascorbic/cirrus/commit/cf463857d24b0219856d7497fd4ee4673a5b89ad) Thanks [@ascorbic](https://github.com/ascorbic)! - Move spaces to the atproto spaces beta (`@atproto/space` 0.1.0, released as stable `@atproto` packages).
  
  The beta is wire-compatible with the 2026-11-24 alpha: space URIs, tokens, MACs, archives and the stored space data are unchanged. Upgrading needs no `pds spaces reset`. Your spaces, members and KEM key carry over, and you don't need to change any config.
  
  - `com.atproto.space.importRepo` no longer takes policy and member records (`com.atproto.space.policy`, `com.atproto.memberspace.member`) from the imported archive. When you import a space you own, they are published again from the space's configuration, as set by `importSpaceMeta`. This matches the reference PDS.
  - `@getcirrus/spaces` and `@getcirrus/space-conformance` now depend on `@atproto/space`, `@atproto/crypto` and the `@atproto/lex-*` packages as normal dependencies instead of bundling pinned alpha builds, and `@getcirrus/oauth-provider` uses `@atproto/oauth-scopes` 0.6.0. Projects that install with pnpm 11 may see these `@atproto` releases added to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` while they are less than a day old; that is expected.
  - `ALPHA_BUILD` in `@getcirrus/space-conformance` is now `"0.1.0"`, the `@atproto/space` release the suite is calibrated against.

### Patch Changes

- [#267](https://github.com/ascorbic/cirrus/pull/267) [`8e003a8`](https://github.com/ascorbic/cirrus/commit/8e003a8e3a9acec89bb8454b03468777e6f0730a) Thanks [@Saeris](https://github.com/Saeris)! - Space requests refused because an OAuth token lacks a `space:` scope now say which scope would allow them, as `repo:` and `blob:` refusals already do. The 403 `InsufficientScope` message changes from "Token does not cover this space operation" (and, for `getDelegationToken`, "Token does not cover reading this space") to, for example, `Missing required scope: space:com.example.room?authority=did:plc:…&skey=…&collection=com.example.message&action=create`.

## 0.2.0

### Minor Changes

- [#256](https://github.com/ascorbic/cirrus/pull/256) [`9ca9c2f`](https://github.com/ascorbic/cirrus/commit/9ca9c2f5824a19d31febf24d5f358dcddc88f224) Thanks [@ascorbic](https://github.com/ascorbic)! - Update atproto spaces to the 2026-11-05 alpha (`0.0.0-spaces-alpha-20261105160032`). This is a breaking alpha change: existing space data refuses to open until you run `pds spaces reset`, and apps built against the earlier alpha need updating.
  
  - Space credentials are bound to a P-256 key and presented with the `Atproto-Space-Credential` scheme and an HTTP message signature, replacing DPoP. `getSpaceCredential` takes the key, delegation token and client attestation in its body, and public-read spaces issue credentials without a delegation token.
  - Commits are no longer signed. Syncers verify space data with a MAC derived against a new `#atproto_kem` key. Run `pds spaces kem` to create it; on did:plc, `pds spaces kem --publish` adds it to your DID document. `pds spaces status` checks that it is published.
  - `com.atproto.simplespace` is replaced by the personalspace, memberspace and managedspace policies, managed with `com.atproto.space.{create,update,delete,get}Space` and `com.atproto.memberspace.*`. Members can be given read or write access separately, and a space can publish its policy and member list to readers.
  - `getRepo` serves a STAR archive, streamed rather than buffered.
  - Writes are sequenced by space revision, and notifications to a space hosted elsewhere are retried for up to 24 hours.
  - New: `clearRecords`, `removeWriter`, `importRepo`, `exportSpaceMeta` and `importSpaceMeta`. `pds spaces export` writes STAR archives that the new import endpoints accept.
  - The DID document no longer has an `#atproto_space_host` service entry.
  
  `@getcirrus/spaces` now bundles `@atproto/space` and its alpha dependencies, several of which have broken releases that package managers would otherwise install in their place.

- [#256](https://github.com/ascorbic/cirrus/pull/256) [`9ca9c2f`](https://github.com/ascorbic/cirrus/commit/9ca9c2f5824a19d31febf24d5f358dcddc88f224) Thanks [@ascorbic](https://github.com/ascorbic)! - Update atproto spaces to the 2026-11-17 alpha (`0.0.0-spaces-alpha-20261117141222`), which carries the 2026-11-12 protocol changes. This is a breaking alpha change: the space schema moves to version 3, so existing space data refuses to open until you run `pds spaces reset`, and apps and syncers built against the 2026-11-05 alpha need updating.
  
  To upgrade a PDS with spaces enabled:
  
  1. Deploy, then run `pds spaces reset`. Space endpoints answer 503 until you do.
  2. If you haven't already, create the `#atproto_kem` key with `pds spaces kem`. Without it, every credentialed read that needs a MAC (`getRecord`, `getLatestCommit`, `getRepo`, `listRepoOps`) fails with `503 KemKeyUnavailable`, so other apps and syncers can't read your spaces. The command stores the private key as the `SPACES_KEM_KEY` secret and the public key as `SPACES_KEM_KEY_PUBLIC`; then redeploy.
  3. On did:plc, publish the key in your DID document with `pds spaces kem --publish`. Your PDS signs the PLC operation, so its signing key must be one of your DID's rotation keys: if it isn't, run `pds rotation-keys` first. On did:web, the redeploy publishes it.
  4. Run `pds spaces status` to check that the key your PDS holds is the one your DID document publishes.
  5. A managed space's managing app must now be named as `did#service`.
  
  - Renamed methods: `getSpaceCredential` is now `authorizeSpaceSync` (taking `credentialKey`), `listRepos` is `listWriters`, `notifyWrite` is `notifyRepoUpdate`, `notifyCredentialRevoked` is `notifyCredentialsRevoked` and the managing app's `checkUserAccess` is `checkAccess`. `putMember` / `removeMember` are replaced by batched `putMembers` / `removeMembers` (up to 100 at a time, in one commit).
  - Syncers register for notifications by passing a webhook endpoint and token to `authorizeSpaceSync`, which the space host confirms with the syncer's `confirmRegistration` before issuing. Updates go to its `notifySpaceUpdate`; a lapsed registration gets one `registrationExpired` notice, and deleting a space tells every registered syncer, retried for up to 72 hours. `registerNotify`, `unregisterNotify` and `notifySpaceDeleted` are gone.
  - Removing a writer is sequenced and announced, and `listWriters` lists removals.
  - MACs are HTTP message signatures, requested with `Accept-Signature` and covering an `Atproto-Space-Commit` or `Atproto-Space-Record` header. STAR archives use the `application/vnd.dasl.star` media type.
  - A managed space's `managingApp` must name a service (`did#service`). If the app fails, the request fails with `UpstreamFailure` rather than being refused. Under `publicWrite`, a member denied write stays excluded.
  - `listRepoOps` returns the commit on every page; `listSpaces` returns each space's repo revision, digest and space revision.
  - Error codes renamed: `NotSpaceOwner` → `NotAuthorized`, `UserNotAuthorized` → `AccountNotAuthorized`, `BadSpaceMac` → `InvalidSpaceMac`, `MalformedCursor` → `InvalidCursor`.
  - oauth-provider: space permissions carry `spaceType` rather than `type`, space declarations use `title`, and a new `allowsSpace(permissions, check)` helper matches requests against granted scopes.

- [#261](https://github.com/ascorbic/cirrus/pull/261) [`dfc9fff`](https://github.com/ascorbic/cirrus/commit/dfc9fffb7f2712232419ddcb974244ca237d83f8) Thanks [@ascorbic](https://github.com/ascorbic)! - Update atproto spaces to the 2026-11-24 alpha (`0.0.0-spaces-alpha-20261124235736`). This is a breaking alpha change: the space schema moves to version 4, so run `pds spaces reset` after deploying and recreate your spaces.
  
  - Spaces are addressed as `at:space/{did}/{type}/{key}` (and records in them as `at:space/{did}/{type}/{key}/{author}/{collection}/{rkey}`) instead of `at://{did}/space/…`, in every request and response, token and archive. The old form is refused. Archives exported before this release no longer import, and apps, syncers and other hosts on earlier alphas can't interoperate with this one.
  - App-password sessions are refused on space methods with `400 InvalidToken`, as the reference PDS refuses them.
  - An invalid `space` parameter (the old form, a handle as authority, or anything else malformed) is refused with `400 InvalidRequest`, as the reference answers, instead of Cirrus's own `InvalidSpaceUri`.
  - `com.atproto.space.importRepo` through OAuth needs a `space:` grant covering every collection of the space (`collection=*`), not just the archive's.
  - The alpha `@atproto` packages now depend on each other at exact versions, so the workspace overrides for their broken releases are gone.

### Patch Changes

- [#255](https://github.com/ascorbic/cirrus/pull/255) [`de476f5`](https://github.com/ascorbic/cirrus/commit/de476f57ba1fb936c6480a8fc278b6c7fc250cab) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix fresh installs failing with `"@atproto/lex-data@workspace:*" is in the dependencies but no package named "@atproto/lex-data" is present in the workspace` (or `Unsupported URL Type "workspace:"` under npm). This affected new projects created with `create-pds`, as well as any project installing these packages without an existing lockfile.

- [#260](https://github.com/ascorbic/cirrus/pull/260) [`a8c4a9f`](https://github.com/ascorbic/cirrus/commit/a8c4a9f4bf22a86609b51d425cf19c056fb27d8a) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix client attestation verification on Workers. The client metadata and JWKS fetches used `redirect: "error"`, which workerd refuses, so every attestation failed and a memberspace with `allowedApps` refused every app. They now use `redirect: "manual"` and still reject redirects.

- [#260](https://github.com/ascorbic/cirrus/pull/260) [`a8c4a9f`](https://github.com/ascorbic/cirrus/commit/a8c4a9f4bf22a86609b51d425cf19c056fb27d8a) Thanks [@ascorbic](https://github.com/ascorbic)! - The managing app's `checkAccess` call and `notifyRepoUpdate` to a space hosted elsewhere no longer follow redirects, as registration confirmation and attestation fetches already didn't: a 3xx is a failure. A redirected `checkAccess` answers `UpstreamFailure`, and a redirected `notifyRepoUpdate` is dropped rather than re-sent with its service auth to another host.

## 0.1.0

### Minor Changes

- [#219](https://github.com/ascorbic/cirrus/pull/219) [`5762e22`](https://github.com/ascorbic/cirrus/commit/5762e22a9ece71a83eb4b3d67ae5a773c637ee7d) Thanks [@ascorbic](https://github.com/ascorbic)! - First release of `@getcirrus/spaces`: the atproto spaces engine (alpha) for Cloudflare Workers. Provides the per-space and index Durable Objects, permissioned repo storage with LtHash commits and oplog sync, space credential / delegation / DPoP / client-attestation verification, simplespace policies, and the Hono route factory for `com.atproto.space.*` and `com.atproto.simplespace.*`, all behind the host PDS's `SPACES_ENABLED` flag.
