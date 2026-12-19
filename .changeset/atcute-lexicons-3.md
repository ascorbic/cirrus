---
"@getcirrus/pds": patch
"@getcirrus/oauth-provider": patch
"@getcirrus/spaces": patch
---

Upgrade the `@atcute` protocol libraries to their current major versions (`@atcute/lexicons` 3, `@atcute/atproto` and `@atcute/bluesky` 5, `@atcute/client` 6, `@atcute/crypto`, `@atcute/identity`, `@atcute/identity-resolver` and `@atcute/repo` 3, `@atcute/lexicon-resolver` 2). No action is needed; stored records, commits and the firehose are unchanged. A project that also depends on `@atcute` packages directly installs a single copy of each when it uses these majors.

Record validation now follows the current atproto and Bluesky lexicons, so a few writes are judged differently:

- Fields Bluesky has added since are now checked instead of passed through: a profile's `links`, a chat declaration's `allowGroupInvites`, an external embed's `associatedRefs`, and gallery embeds (`app.bsky.embed.gallery`) in posts. A record with a malformed value in one of them is now refused with `InvalidRecord`.
- Video embed alt text is no longer limited to 1,000 graphemes, as the lexicon no longer limits it.
- A record that names `constructor`, `toString` or `__proto__` as a union member's `$type` is now accepted as an unknown type, as other unknown types are, instead of failing with a 500 error.
- Datetimes with years 0001 to 0009 are accepted. A blob whose `ref` has keys besides `$link`, and the 8-character empty-digest CID, are refused.
- Fields in the AT-URI format (the subject of a like or repost, a reply's root and parent, a quoted record, a list item's list, a pinned post, and the like) also accept `at:space/` URIs, as the reference PDS does. Malformed `at:space/` URIs are refused.

A `did:web` document served as `application/did+json` now resolves. It was refused before, so a request proxied to a service that serves its document that way, such as `did:web:api.tangled.org`, failed with `DID not found`.

DID documents that carry fields beyond the core set are now served from the DID cache instead of being resolved again on every request.

Permission sets are only resolved from an account whose DID document lists its `#atproto` key with that DID as the `controller` and a signing key type (`Multikey`, `EcdsaSecp256k1VerificationKey2019` or `EcdsaSecp256r1VerificationKey2019`); a permission set published under any other DID document can no longer be resolved.
