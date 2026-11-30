---
"@getcirrus/pds": patch
---

`com.atproto.identity.resolveHandle` now resolves any handle itself, by DNS TXT record and then `/.well-known/atproto-did`, as the reference PDS can. Handles other than your own used to be forwarded to the Bluesky AppView, so an OAuth app could only resolve them through your PDS if it had asked for an `rpc:com.atproto.identity.resolveHandle?aud=did:web:api.bsky.app#bsky_appview` permission, which no other PDS requires. A handle that does not resolve now returns `400 InvalidRequest` from the PDS instead of the AppView's response.
