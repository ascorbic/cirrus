---
"@getcirrus/pds": patch
---

Validate `com.atproto.label.record` records, as the reference PDS does. The schema was not bundled, so a malformed label record was stored unvalidated, and a well-formed one written with `validate: true` was refused with `Unknown lexicon type: com.atproto.label.record`. Label records now need a TID record key, a `uri`, a `val` of at most 128 characters and a `cts` timestamp, and report `validationStatus: "valid"`.

The same applies to three Bluesky record types the reference PDS also validates, which are now checked against their lexicons and accepted under `validate: true`: `app.bsky.actor.link` (a TID record key, a `url` and a `createdAt`), `app.bsky.actor.contentVisibilityDeclaration` (the `self` record key and a `hideFromAlgorithmicRecommendations` boolean) and `app.bsky.graph.referencelistoptout` (a TID record key, an AT-URI `subject` and a `createdAt`).

It also applies to the two record types a space host publishes from a space's configuration, when they are written to an account's repo: `com.atproto.space.policy` (the `self` record key and a `policy` whose fields match the personal, member or managed space policy it names) and `com.atproto.memberspace.member` (boolean `read` and `write`).
