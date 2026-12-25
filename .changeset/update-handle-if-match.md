---
"@getcirrus/pds": patch
---

Changing the handle of a `did:plc` account with `com.atproto.identity.updateHandle` now submits the PLC operation with `If-Match: *`, as the PDS's other PLC updates already do. plc.directory then rate-limits the change per DID rather than per IP. Workers share their egress IPs with other sites, so a handle change could be refused because of someone else's traffic.
