---
"@getcirrus/pds": patch
---

`com.atproto.repo.putRecord` from an OAuth app now needs both the `create` and `update` actions on the collection, as on the reference PDS. It used to check only `update`, so an app granted `repo:<collection>?action=update` could create new records by putting to a new record key. An app that asked only for `update` and relied on `putRecord` to create records is now refused with `InsufficientScope` and must ask for `create` as well. Apps using `transition:generic`, app passwords and the Bluesky app are not affected.
