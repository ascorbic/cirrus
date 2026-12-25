# @getcirrus/oauth-provider

## 0.8.1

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

## 0.8.0

### Minor Changes

- [#273](https://github.com/ascorbic/cirrus/pull/273) [`7180315`](https://github.com/ascorbic/cirrus/commit/71803152785d3d467fc67a1a975878c5fbaedccd) Thanks [@ascorbic](https://github.com/ascorbic)! - The OAuth consent screen now makes you tick an "I understand" checkbox before allowing two especially broad permissions:
  
  - Access to every private space you're a member of (a `space:` scope with `authority=*`), including spaces other people own.
  - Full control of your identity (`identity:*`), which lets an app change your handle or move your account.
  
  Each gets a red warning explaining the risk, shown at the top of the page. Allow won't work until every box is ticked, and the server rejects approvals that skip it. Deny still works without ticking anything. Other permissions are unchanged.
  
  The consent page layout has also changed so that every action comes after the permissions it approves:
  
  - The page now reads top to bottom: any warnings, then "This app wants to:", then the buttons.
  - If you have a passkey, the main button is "Allow with passkey": using the passkey is the approval. It stays disabled, with a "Tick the box above to continue" hint, until any warning boxes are ticked. Signing in with a password is behind a "Use password instead" link, with a "Sign in and allow" button.
  - Without a passkey, the password field and "Sign in and allow" appear directly under the permissions.
  - Pressing Enter in the password field always allows, never denies. After a wrong password, the passkey option is still offered.
  - On narrow screens the buttons stack, with Allow on top.
  - The passkey button is also disabled when a requested permission set can't be resolved, matching Allow.
  
  Also fixes the consent page writing the password you entered back into the page's hidden form fields after a failed sign-in.
  
  No changes are needed in existing projects.

- [#274](https://github.com/ascorbic/cirrus/pull/274) [`cf46385`](https://github.com/ascorbic/cirrus/commit/cf463857d24b0219856d7497fd4ee4673a5b89ad) Thanks [@ascorbic](https://github.com/ascorbic)! - Move spaces to the atproto spaces beta (`@atproto/space` 0.1.0, released as stable `@atproto` packages).
  
  The beta is wire-compatible with the 2026-11-24 alpha: space URIs, tokens, MACs, archives and the stored space data are unchanged. Upgrading needs no `pds spaces reset`. Your spaces, members and KEM key carry over, and you don't need to change any config.
  
  - `com.atproto.space.importRepo` no longer takes policy and member records (`com.atproto.space.policy`, `com.atproto.memberspace.member`) from the imported archive. When you import a space you own, they are published again from the space's configuration, as set by `importSpaceMeta`. This matches the reference PDS.
  - `@getcirrus/spaces` and `@getcirrus/space-conformance` now depend on `@atproto/space`, `@atproto/crypto` and the `@atproto/lex-*` packages as normal dependencies instead of bundling pinned alpha builds, and `@getcirrus/oauth-provider` uses `@atproto/oauth-scopes` 0.6.0. Projects that install with pnpm 11 may see these `@atproto` releases added to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` while they are less than a day old; that is expected.
  - `ALPHA_BUILD` in `@getcirrus/space-conformance` is now `"0.1.0"`, the `@atproto/space` release the suite is calibrated against.

## 0.7.1

### Patch Changes

- [#242](https://github.com/ascorbic/cirrus/pull/242) [`d70f7c4`](https://github.com/ascorbic/cirrus/commit/d70f7c4e6ea944945d6985b4c0ce39915226e569) Thanks [@andrewsouthard](https://github.com/andrewsouthard)! - Fixes pressing Enter on the OAuth consent screen denying the request. Enter now allows it.

- [#263](https://github.com/ascorbic/cirrus/pull/263) [`bcb6808`](https://github.com/ascorbic/cirrus/commit/bcb6808ce0a192e6541052e38274bf76512b935b) Thanks [@ascorbic](https://github.com/ascorbic)! - The 0.19.0 release notes for atproto spaces now list what an existing project has to change: the R2 lifecycle rule for staged blob uploads, and the Durable Object bindings, migration, and worker exports needed to enable spaces. There is no code change in this release. It exists so that `upgrade-pds`, which reads each package's changelog at its release tag, shows those instructions.

## 0.7.0

### Minor Changes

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

### Patch Changes

- [#239](https://github.com/ascorbic/cirrus/pull/239) [`0adc5fb`](https://github.com/ascorbic/cirrus/commit/0adc5fbd6426b1c6500088ae5e20aa8b43346e34) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix `space:` scope resolution in the consent UI. `@atcute/lexicon-resolver` validates fetched lexicon documents against `@atcute/lexicon-doc`, whose def-type whitelist has no `type: "space"`, so a correctly published space type declaration failed with `InvalidLexiconSchemaError` and the consent screen showed "could not resolve space type declaration" for every space scope. `resolveSpaceDeclaration` now replicates the resolver's authenticated steps itself — resolve the DID document, fetch the record proof CAR, and verify the commit signature — then validates `defs.main` against the local space shape, keeping full proof verification while tolerating the unknown def type. The workaround can be removed once upstream `@atcute/lexicon-doc` gains the `space` def type.

- [#256](https://github.com/ascorbic/cirrus/pull/256) [`9ca9c2f`](https://github.com/ascorbic/cirrus/commit/9ca9c2f5824a19d31febf24d5f358dcddc88f224) Thanks [@ascorbic](https://github.com/ascorbic)! - Update atproto spaces to the 2026-11-05 alpha (`0.0.0-spaces-alpha-20261105160032`). This is a breaking alpha change: existing space data refuses to open until you run `pds spaces reset`, and apps built against the earlier alpha need updating.
  
  - Space credentials are bound to a P-256 key and presented with the `Atproto-Space-Credential` scheme and an HTTP message signature, replacing DPoP. `getSpaceCredential` takes the key, delegation token and client attestation in its body, and public-read spaces issue credentials without a delegation token.
  - Commits are no longer signed. Syncers verify space data with a MAC derived against a new `#atproto_kem` key. Run `pds spaces kem` to create it; on did:plc, `pds spaces kem --publish` adds it to your DID document. `pds spaces status` checks that it is published.
  - `com.atproto.simplespace` is replaced by the personalspace, memberspace and managedspace policies, managed with `com.atproto.space.{create,update,delete,get}Space` and `com.atproto.memberspace.*`. Members can be given read or write access separately, and a space can publish its policy and member list to readers.
  - `getRepo` serves a STAR archive, streamed rather than buffered.
  - Writes are sequenced by space revision, and notifications to a space hosted elsewhere are retried for up to 24 hours.
  - New: `clearRecords`, `removeWriter`, `importRepo`, `exportSpaceMeta` and `importSpaceMeta`. `pds spaces export` writes STAR archives that the new import endpoints accept.
  - The DID document no longer has an `#atproto_space_host` service entry.
  
  `@getcirrus/spaces` now bundles `@atproto/space` and its alpha dependencies, several of which have broken releases that package managers would otherwise install in their place.

## 0.6.0

### Minor Changes

- [#219](https://github.com/ascorbic/cirrus/pull/219) [`5762e22`](https://github.com/ascorbic/cirrus/commit/5762e22a9ece71a83eb4b3d67ae5a773c637ee7d) Thanks [@ascorbic](https://github.com/ascorbic)! - Atproto spaces (alpha), behind the `SPACES_ENABLED` flag: space and simplespace endpoints, space Durable Objects, delegation and credential issuance, `space:` OAuth scopes with consent-screen support, the `pds spaces` CLI, a dashboard panel, and blob upload staging (uploads land in `staged/` until a record references them — add the R2 lifecycle rule documented in the wrangler template).

  Existing projects with a `BLOBS` bucket: add a lifecycle rule so abandoned uploads expire, replacing the bucket name and DID with the project's own:

  ```sh
  wrangler r2 bucket lifecycle add pds-blobs --prefix "<did>/staged/" --expire-days 7
  ```

  Spaces stay off, and existing projects need no other change, unless `SPACES_ENABLED` is set. To enable spaces in an existing project:
  - Add Durable Object bindings `SPACES` (class `SpaceDurableObject`) and `SPACES_INDEX` (class `SpaceIndexDurableObject`) to `wrangler.jsonc`.
  - Append a migration with a new tag that lists both classes in `new_sqlite_classes`.
  - Export `SpaceDurableObject` and `SpaceIndexDurableObject` from the worker entry alongside `AccountDurableObject`.
  - Set the `SPACES_ENABLED` var to `"true"`, deploy, then run `pds spaces kem`.

  See [Enable spaces](https://cirrus.cloud/guides/enable-spaces/).

## 0.5.0

### Minor Changes

- [#177](https://github.com/ascorbic/cirrus/pull/177) [`ec284fd`](https://github.com/ascorbic/cirrus/commit/ec284fde3544e9ea4e2b6b085f718de449e4862e) Thanks [@ascorbic](https://github.com/ascorbic)! - Advertise a `jwks_uri` in OAuth authorization-server metadata and serve an empty JWKS at `/oauth/jwks`. OAuth clients that run JWKS discovery against the metadata endpoint no longer fail when talking to Cirrus. The key set is empty because Cirrus signs access tokens with HS256 (symmetric `JWT_SECRET`) — there are no public keys to publish.

### Patch Changes

- [#175](https://github.com/ascorbic/cirrus/pull/175) [`54ab459`](https://github.com/ascorbic/cirrus/commit/54ab459588393a58ea906977c1ffc8996d8d0700) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix `parseScope` rejecting valid granular scopes that use the query-only form (e.g. `repo?collection=a&collection=b`) with `Unknown scope resource`. The parser previously only looked for `:` as the prefix delimiter, but per `@atproto/oauth-scopes` syntax a scope can use `prefix:positional`, `prefix?query`, or both. This affected permission sets whose `repo` permission listed multiple collections, since those expand to a single query-form token.

- [#186](https://github.com/ascorbic/cirrus/pull/186) [`22f09de`](https://github.com/ascorbic/cirrus/commit/22f09def6b2ed644fb88b3f707fde4da35a6f04a) Thanks [@ascorbic](https://github.com/ascorbic)! - PAR (`/oauth/par`) now resolves every `include:<nsid>` permission-set scope eagerly and rejects with `invalid_scope` when an include points at a nonexistent or non-permission-set lexicon. Previously the resolver only ran at the authorize step, so clients with a typo in an include scope got a fresh `request_uri` from PAR and only learned about the bad scope at consent time. Matches reference oauth-provider behaviour (`request-manager.ts:297-313`).

- [#184](https://github.com/ascorbic/cirrus/pull/184) [`47c8c1e`](https://github.com/ascorbic/cirrus/commit/47c8c1e401dff16c3983a2151cffd20bc83551d6) Thanks [@ascorbic](https://github.com/ascorbic)! - PAR (`/oauth/par`) now validates `redirect_uri` against the client's registered redirect_uris at push time. Previously the check only ran at the authorize step, which let a malicious caller obtain a `request_uri` for an unregistered redirect even though the subsequent authorize would have rejected it. Reject early per RFC 6749 §3.1.2.4.

- [#185](https://github.com/ascorbic/cirrus/pull/185) [`aed8e1b`](https://github.com/ascorbic/cirrus/commit/aed8e1b629afe9d2eae6d2d5b9c5265d769b057b) Thanks [@ascorbic](https://github.com/ascorbic)! - `scopes_supported` in the authorization-server metadata now lists only the values the spec calls out: `atproto`, `transition:generic`, `transition:email`, `transition:chat.bsky`. Granular resource scopes (`repo:<nsid>`, `rpc:<lxm>`, `blob:<mime>`, `account:<…>`, `identity:<…>`) and permission-set scopes (`include:<nsid>`) are parameterised and aren't enumerable, so bare prefixes like `repo` or `include` are no longer advertised — clients discover support by attempting the scope and falling back on `invalid_scope`, matching the reference PDS.

## 0.4.0

### Minor Changes

- [#158](https://github.com/ascorbic/cirrus/pull/158) [`ec935b1`](https://github.com/ascorbic/cirrus/commit/ec935b16b7f44b22ff325781e0c88ccc3d07e599) Thanks [@ascorbic](https://github.com/ascorbic)! - Support granular OAuth permissions and permission sets per the atproto permission spec.
  - `repo:`, `rpc:`, `blob:`, `account:`, `identity:` scopes are parsed and enforced (via `@atproto/oauth-scopes`); `transition:generic` / `transition:email` / `transition:chat.bsky` keep working through the transitional shim.
  - `verifyAccessToken` now accepts a `(perms) => p.assertRepo({ collection, action })`-style check callback in addition to the legacy required-scope string.
  - PDS write endpoints (`createRecord`, `putRecord`, `deleteRecord`, `applyWrites`, `uploadBlob`) assert the matching scope before dispatching.
  - `include:NSID?aud=...` permission-set scopes are resolved via `@atcute/lexicon-resolver` and expanded inline at code-issuance time, so resource-server checks never need network access. The PDS caches resolved permission sets in DO SQLite with the spec's stale-while-revalidate semantics (24h soft / 90d hard).
  - The consent UI groups long granular-scope lists by NSID authority and collapses them behind a `<details>` disclosure, so a 30-scope client like tangled.org renders as a few audit-friendly lines instead of a wall of text. `include:` scopes render the resolved bundle's title/detail.

  **Note on legacy auth:** session JWTs (from `createSession` / app-password flow), service JWTs, and the static `AUTH_TOKEN` continue to bypass scope checks at resource handlers — they're treated as fully-trusted callers per their original semantics (app-password equivalents). The new `rpc:` proxy enforcement only applies to OAuth (`DPoP`) tokens; legacy clients can still call any AppView method via the proxy regardless of granular scopes.

### Patch Changes

- [#155](https://github.com/ascorbic/cirrus/pull/155) [`d1a7074`](https://github.com/ascorbic/cirrus/commit/d1a70748126870274980d76e230719e29f408290) Thanks [@a-lavis](https://github.com/a-lavis)! - Fix two OAuth token refresh bugs that prevented spec-compliant clients (e.g. tangled.org via indigo) from refreshing their session after the access token expired.
  - Track access and refresh expiry separately on `TokenData` (`accessExpiresAt` / `refreshExpiresAt`) instead of a single `expiresAt`. `cleanup()` now prunes by `refreshExpiresAt`, so a row isn't deleted while its refresh token is still valid. The PDS SQLite store migrates legacy `oauth_tokens` rows in place, deriving `refresh_expires_at` as `MAX(expires_at, issued_at + REFRESH_TOKEN_TTL)`.
  - The PDS auth middleware now sends `WWW-Authenticate: DPoP error="invalid_token"` on 401 responses for invalid/expired OAuth access tokens, as required by the atproto XRPC spec. Clients that gate refresh on this header (indigo, and others) will now refresh automatically instead of staying logged-in-but-broken until the user signs out.

## 0.3.2

### Patch Changes

- [#132](https://github.com/ascorbic/cirrus/pull/132) [`e76f1e4`](https://github.com/ascorbic/cirrus/commit/e76f1e40c3a251c778d257b1715b3d56a3ced5a4) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix OAuth client authentication failures for public clients and mixed JWKS
  - Fix `invalid_client` error for clients that omit `token_endpoint_auth_method` in their metadata (Zod default of `client_secret_basic` was passed through unsupported)
  - Fix `invalid usage "encrypt"` error when client JWKS contains both signing and encryption keys by using jose's `createLocalJWKSet` for proper key selection

- [#134](https://github.com/ascorbic/cirrus/pull/134) [`127f3db`](https://github.com/ascorbic/cirrus/commit/127f3db0f23e2d13ef71a23de6f85a26b1b83c94) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix OAuth authentication failure for confidential clients whose JWKS contains invalid key_ops

  Clients with ECDSA signing keys that incorrectly declare encryption operations (e.g. `"encrypt"`, `"wrapKey"`) in their JWKS `key_ops` field would fail with "invalid usage" during token exchange.

## 0.3.1

### Patch Changes

- [#114](https://github.com/ascorbic/cirrus/pull/114) [`982e067`](https://github.com/ascorbic/cirrus/commit/982e067aec5b7a3ec0f30bdf14146612fabca186) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix OAuth for localhost clients per AT Protocol spec

  Localhost clients (using `http://localhost` as client_id) are now accepted per the AT Protocol OAuth specification. This enables local development tools and CLI applications to authenticate without requiring a registered client.
  - Added `isLocalhostClientId()` helper to detect localhost client URIs
  - Updated `ClientResolver` to generate metadata for localhost clients dynamically
  - Localhost clients are treated as public clients with no client authentication
  - Redirect URIs must use `http://127.0.0.1` with any port (per spec requirement)

## 0.3.0

### Minor Changes

- [#88](https://github.com/ascorbic/cirrus/pull/88) [`356735e`](https://github.com/ascorbic/cirrus/commit/356735e92daff0354c8238728029c072a4b1952b) Thanks [@ascorbic](https://github.com/ascorbic)! - Add passkey (WebAuthn) support for passwordless authentication

  **PDS package:**
  - New CLI commands: `pds passkey add`, `pds passkey list`, `pds passkey remove`
  - QR code display in terminal for easy mobile registration
  - Passkey storage and management via Durable Object RPC

  **OAuth provider:**
  - Passkey login option on authorization page
  - Cross-device authentication support (scan QR code from phone)
  - Automatic passkey discovery for returning users

### Patch Changes

- [`7074a27`](https://github.com/ascorbic/cirrus/commit/7074a2707797c6e0d1aace48ab02ca783c43e85e) Thanks [@ascorbic](https://github.com/ascorbic)! - Require Pushed Authorization Requests (PAR) for OAuth authorization
  - Set `require_pushed_authorization_requests: true` in server metadata (per ATProto spec)
  - Reject direct authorization requests when PAR is enabled – clients must use `/oauth/par` first

  Fixes #80 (login with tangled.org)

## 0.2.1

### Patch Changes

- [#82](https://github.com/ascorbic/cirrus/pull/82) [`e5507d1`](https://github.com/ascorbic/cirrus/commit/e5507d1ced8ed70e2981b737978d97967e4e8cd8) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix support for confidential OAuth clients with remote JWKS (like leaflet.pub):
  - Accept issuer URL as valid JWT audience (not just token endpoint)
  - Invalidate stale cache entries missing tokenEndpointAuthMethod

## 0.2.0

### Minor Changes

- [#77](https://github.com/ascorbic/cirrus/pull/77) [`2ea70ce`](https://github.com/ascorbic/cirrus/commit/2ea70ceb8a52de50787d06e38e1ddb5b31a051d2) Thanks [@ascorbic](https://github.com/ascorbic)! - Add private_key_jwt client authentication and fix response_mode default
  - Implement RFC 7523 JWT Bearer client authentication for confidential OAuth clients
  - Add `private_key_jwt` to `token_endpoint_auth_methods_supported` in metadata
  - Support inline JWKS and remote JWKS URI for client public keys
  - Fix default `response_mode` from `fragment` to `query` for authorization code flow
  - Add `userinfo_endpoint` to OAuth server metadata

## 0.1.3

### Patch Changes

- [#63](https://github.com/ascorbic/cirrus/pull/63) [`95ffff6`](https://github.com/ascorbic/cirrus/commit/95ffff6766325822fe621ff82f1c3ab8850dcdea) Thanks [@ascorbic](https://github.com/ascorbic)! - Fix CSP blocking OAuth authorization flow in Chrome

  Remove `form-action` from CSP due to inconsistent browser behavior with redirects. Chrome blocks redirects after form submission if the redirect URL isn't in `form-action`, while Firefox does not. Since OAuth requires redirecting to the client's callback URL after consent, `form-action` cannot be used without breaking the flow in Chrome.

- [#65](https://github.com/ascorbic/cirrus/pull/65) [`30910f7`](https://github.com/ascorbic/cirrus/commit/30910f71596b04947a0c157acd4bf6edb3a3d298) Thanks [@ascorbic](https://github.com/ascorbic)! - Switch to atcute for most internal protocol handling

## 0.1.2

### Patch Changes

- [#47](https://github.com/ascorbic/cirrus/pull/47) [`b4de6fa`](https://github.com/ascorbic/cirrus/commit/b4de6fa1117d37a6df4fa271404544f883757e07) Thanks [@ascorbic](https://github.com/ascorbic)! - Rename to Cirrus

## 0.1.1

### Patch Changes

- [#48](https://github.com/ascorbic/cirrus/pull/48) [`8362bae`](https://github.com/ascorbic/cirrus/commit/8362bae095b37cdf4a4d9c5232fe3ed55d201531) Thanks [@ascorbic](https://github.com/ascorbic)! - Deprecate packages in favor of @getcirrus/pds and @getcirrus/oauth-provider

  These packages have been renamed and will no longer receive updates under the @ascorbic scope. Please migrate to the new package names:
  - `@ascorbic/pds` → `@getcirrus/pds`
  - `@ascorbic/atproto-oauth-provider` → `@getcirrus/oauth-provider`

## 0.1.0

### Minor Changes

- [#33](https://github.com/ascorbic/atproto-worker/pull/33) [`4f5b50c`](https://github.com/ascorbic/atproto-worker/commit/4f5b50c4911514f0f87dc3f3856a2b4e2ccb9b4d) Thanks [@ascorbic](https://github.com/ascorbic)! - Initial release of AT Protocol OAuth 2.1 Provider

  A complete OAuth 2.1 Authorization Server implementation for AT Protocol, enabling "Login with Bluesky" functionality.

  **Features:**
  - Full OAuth 2.1 Authorization Code flow with PKCE
  - DPoP (Demonstrating Proof of Possession) support for token binding
  - PAR (Pushed Authorization Requests) for secure request initiation
  - Client metadata discovery and validation
  - Token rotation and revocation
  - SQLite-based storage adapter for Durable Objects

  **Security:**
  - Cryptographically secure token generation
  - PKCE challenge verification (SHA-256)
  - DPoP proof validation with replay protection
  - Token binding to prevent token theft

  **Compatibility:**
  - Integrates with `@atproto/oauth-client` for client applications
  - Storage interface allows custom backends beyond SQLite
  - Built for Cloudflare Workers with Durable Objects

  This package enables AT Protocol PDSs to act as OAuth providers, allowing users to authenticate with third-party applications using their PDS identity.
