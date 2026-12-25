---
"@getcirrus/pds": patch
---

Caches space type declarations in the account's Durable Object the same way permission sets are cached. A declaration is fetched at most once a day, and while its lexicon host is unreachable a copy fetched in the last 90 days is used, so signing in to an app that asks for a space type keeps working through the outage. A space type that hasn't been fetched in 90 days still can't be granted while its host is down. Nothing needs to change in your project: the cache table is created when the account's Durable Object starts.

A permission set or space type whose lexicon is no longer a permission set or space declaration is now refused at the first sign-in after its cached copy is a day old, instead of being served from the cache for up to 90 days.
