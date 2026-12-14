---
"@getcirrus/pds": minor
---

The PLC directory is now configurable with an optional `PLC_URL` variable, for running the PDS against a private directory such as one in a test stack. The Worker and the `pds` CLI use it to resolve `did:plc` DIDs, including for OAuth permission sets, and to read and submit the account's PLC operations. It defaults to `https://plc.directory`, so existing projects need no changes.

Only if you run your own PLC directory, set its origin (no path) under `vars` in `wrangler.jsonc` and redeploy:

```jsonc
"vars": {
	"PLC_URL": "https://plc.example.com"
}
```

The `pds` CLI reads it from `wrangler.jsonc`. For the local dev server you can set it in `.dev.vars` instead, which the CLI uses only with `--dev`.
