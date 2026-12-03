---
"@getcirrus/pds": patch
"@getcirrus/oauth-provider": patch
"@getcirrus/spaces": patch
---

Upgrade the `@atcute` protocol libraries to their current major versions (`@atcute/lexicons` 2, `@atcute/atproto` and `@atcute/bluesky` 4, `@atcute/client`, `@atcute/identity` and `@atcute/identity-resolver` at their latest majors, `@atcute/lexicon-resolver` and `@atcute/repo` 1). No action is needed; stored records, commits and the firehose are unchanged.

Record validation now follows the current Bluesky lexicons, so a few writes are judged differently:

- Fields Bluesky has added since are now checked instead of passed through: a profile's `links`, a chat declaration's `allowGroupInvites`, an external embed's `associatedRefs`, and gallery embeds (`app.bsky.embed.gallery`) in posts. A record with a malformed value in one of them is now refused with `InvalidRecord`.
- Video embed alt text is no longer limited to 1,000 graphemes, as the lexicon no longer limits it.
- A record that names `constructor`, `toString` or `__proto__` as a union member's `$type` is now accepted as an unknown type, as other unknown types are, instead of failing with a 500 error.
- Datetimes with years 0001 to 0009 are accepted. A blob whose `ref` has keys besides `$link`, and the 8-character empty-digest CID, are refused.

DID documents that carry fields beyond the core set are now served from the DID cache instead of being resolved again on every request.
