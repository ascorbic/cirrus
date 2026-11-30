---
"@getcirrus/pds": patch
---

Validate `com.atproto.label.record` records, as the reference PDS does. The schema was not bundled, so a malformed label record was stored unvalidated, and a well-formed one written with `validate: true` was refused with `Unknown lexicon type: com.atproto.label.record`. Label records now need a TID record key, a `uri`, a `val` of at most 128 characters and a `cts` timestamp, and report `validationStatus: "valid"`.
