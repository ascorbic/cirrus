---
"@getcirrus/pds": patch
---

Conditional edits with `putRecord` now return `InvalidSwap` if the record or repository has changed. A client can send `swapRecord: null` to create a record only when the key is unused. Unconditional writes continue to work without configuration changes.
