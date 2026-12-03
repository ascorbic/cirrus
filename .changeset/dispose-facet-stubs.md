---
"@getcirrus/pds": patch
---

Stops workerd logging "An RPC stub was not disposed properly" in `wrangler dev` and the Worker's logs. The Worker now releases each stub it gets from the account Durable Object as soon as it is done with it, instead of leaving it for the end of the request.
