---
"@getcirrus/oauth-provider": patch
---

Refuses an OAuth authorization with `invalid_scope` when an app asks to write to a space type without naming collections (for example `space:com.example.room?action=read&action=create`) and the type's space declaration can't be resolved. Such a scope takes its write collections from the declaration, so it used to be granted with none: the app signed in, then every write was refused. The error description names the space type and the reason it couldn't be resolved, as it does for a permission set that can't be resolved. Scopes that only read, or that name their collections, are granted as before.
