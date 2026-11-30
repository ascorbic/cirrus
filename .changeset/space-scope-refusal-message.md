---
"@getcirrus/spaces": patch
"@getcirrus/pds": patch
---

Space requests refused because an OAuth token lacks a `space:` scope now say which scope would allow them, as `repo:` and `blob:` refusals already do. The 403 `InsufficientScope` message changes from "Token does not cover this space operation" (and, for `getDelegationToken`, "Token does not cover reading this space") to, for example, `Missing required scope: space:com.example.room?authority=did:plc:…&skey=…&collection=com.example.message&action=create`.
