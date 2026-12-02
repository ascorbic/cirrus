---
title: Enable spaces (beta)
description: Turn on atproto spaces — flag, bindings, R2 lifecycle rule, KEM key — and manage spaces from the CLI and dashboard.
---

Spaces are in **beta**. Read [the concepts page](/concepts/spaces/) first, especially the caveats: breaking upstream changes are absorbed by wiping space data, and nothing else.

## Prerequisites

- A deployed Cirrus PDS on `@getcirrus/pds` ≥ the first spaces release.
- Blob storage (the `BLOBS` R2 bucket) if you want blobs in spaces.

## 1. Add the Durable Object bindings

New projects scaffolded by `create-pds` already have these. Existing deployments need the two space classes in `wrangler.jsonc`:

```jsonc
"durable_objects": {
	"bindings": [
		{ "name": "ACCOUNT", "class_name": "AccountDurableObject" },
		{ "name": "SPACES", "class_name": "SpaceDurableObject" },
		{ "name": "SPACES_INDEX", "class_name": "SpaceIndexDurableObject" }
	]
},
"migrations": [
	{ "tag": "v1", "new_sqlite_classes": ["AccountDurableObject"] },
	{ "tag": "v2", "new_sqlite_classes": ["SpaceDurableObject", "SpaceIndexDurableObject"] }
]
```

If your worker entry re-exports from `@getcirrus/pds`, export the new classes too:

```ts
export {
	default,
	AccountDurableObject,
	SpaceDurableObject,
	SpaceIndexDurableObject,
} from "@getcirrus/pds";
```

The `v2` migration is additive and safe to deploy whether or not you enable the flag.

## 2. Add the R2 lifecycle rule

Blob uploads are staged under `<did>/staged/` until a record references them. Abandoned uploads should expire:

```bash
wrangler r2 bucket lifecycle add pds-blobs --prefix "<your-did>/staged/" --expire-days 7
```

Replace `pds-blobs` with your bucket name and `<your-did>` with your DID.

## 3. Turn on the flag

In `wrangler.jsonc`:

```jsonc
"vars": {
	// ...
	"SPACES_ENABLED": "true"
}
```

Deploy. The `com.atproto.space.*` and `com.atproto.memberspace.*` endpoints go live. With the flag off, none of those routes exist and the DID document says nothing about spaces.

## 4. Create and publish the KEM key

Syncers verify space data with a MAC derived against your `#atproto_kem` key (see [the concepts page](/concepts/spaces/#proving-data-came-from-you)). Without it, your PDS can still store and serve your own space data to you, but refuses credentialed reads that need a MAC. Create the key:

```bash
pds spaces kem
```

This stores the private key as the `SPACES_KEM_KEY` secret and its public half as the `SPACES_KEM_KEY_PUBLIC` var in `wrangler.jsonc`. Then:

- **did:web**: redeploy. Your PDS serves your DID document, which now includes `#atproto_kem`.
- **did:plc**: redeploy, then run `pds spaces kem --publish`. It asks your PDS to sign a PLC operation adding the key, which works when the PDS's signing key is one of your DID's rotation keys. If it isn't, run `pds rotation-keys` first, or add the `atproto_kem` verification method with whoever holds your rotation key.

Until the key is configured, credentialed reads that need a MAC fail with `503 KemKeyUnavailable`, so other apps and syncers can't read your spaces.

`pds spaces status` checks that the key your PDS holds is the one your DID document publishes.

## Manage spaces from the CLI

```bash
pds spaces status                # flag, schema version, counts
pds spaces list                  # every space this PDS holds data in
pds spaces create --type app.bsky.group --policy member
pds spaces members add <space-uri> <did>              # read and write
pds spaces members add <space-uri> <did> --no-write   # read only
pds spaces members remove <space-uri> <did>
pds spaces members list <space-uri>
pds spaces delete <space-uri>
pds spaces export --out ./spaces-export   # STAR archives, for migration
pds spaces kem                   # create (and with --publish, publish) the KEM key
pds spaces reset                 # wipe ALL space data (and nothing else)
```

`create` accepts `--policy personal | member | managed`. A member space takes `--public-read`, `--public-write`, repeatable `--allow <client-id>` flags to restrict which apps may read it, and `--publish-policy` / `--publish-members` to publish its configuration to readers. A managed space takes `--managing-app <did#service>`.

The dashboard at `/status` gains a **Spaces** panel showing each space's role, policy, record and member counts, with delete and member management for spaces you host. It asks for your admin token (`AUTH_TOKEN`) on first use.

## Grant apps access

Apps request access with OAuth `space:` scopes, e.g. `space:my.app.bookmarks` for the app's own space type under your authority. The consent screen shows the space type's human name and warns loudly about wildcard grants. App passwords cannot access spaces.

## Upgrading from the 2026-11-24 alpha

The beta (`@atproto/space` 0.1.0) is wire-compatible with the 2026-11-24 alpha. Space URIs, tokens, MACs, archives and the space schema (version 4) are unchanged, so upgrading needs no `pds spaces reset` and your spaces, members and KEM key carry over. Hosts and apps on the 2026-11-24 alpha keep working with an upgraded PDS.

## Upgrading from the 2026-11-12 alpha

The 2026-11-24 alpha changes how spaces are addressed: `at://{did}/space/{type}/{key}` becomes `at:space/{did}/{type}/{key}`, in every request and response, token and archive. Cirrus accepts only the new form, as the reference PDS does. The space schema moves to version 4, so after upgrading:

1. Deploy. Your existing spaces are stored under their old URIs, so they stop being reachable: requests in the new form answer `SpaceNotFound`, and `pds spaces status` lists the old ones as outdated.
2. Run `pds spaces reset`, then recreate your spaces. The KEM key carries over.
3. Archives exported before this release carry old URIs and no longer import. Re-export from an upgraded PDS.

Apps, syncers and other hosts built against earlier alphas need updating too: tokens and credentials are compared exactly, so a host on the old form and one on the new can't talk to each other. App-password sessions are now refused with `InvalidToken`, as the reference refuses them, and `importRepo` through OAuth needs a `space:` grant covering every collection (`collection=*`).

## Upgrading from the 2026-11-05 alpha

The 2026-11-12 alpha renames most of the sync methods (`getSpaceCredential` is now `authorizeSpaceSync`, `listRepos` is `listWriters`, `notifyWrite` is `notifyRepoUpdate`), batches member changes (`putMembers` / `removeMembers`), replaces `registerNotify` with a webhook the syncer names in its credential request, and moves MACs onto standard HTTP message signature headers. The space schema moves to version 3, so after upgrading:

1. Deploy. Space endpoints answer 503 until you reset.
2. Run `pds spaces reset`, then recreate your spaces. The KEM key carries over.
3. A managed space's `--managing-app` must now name a service, as `did#service`.

Apps and syncers built against the 2026-11-05 alpha need updating too.

## Upgrading from the August alpha

The November 2026 alpha replaced simplespace with the baseline policies, credential DPoP with HTTP message signatures, and commit signatures with MACs. Space data from the earlier build can't be read by the new one. After upgrading:

1. Deploy. Space endpoints answer 503 until you reset.
2. Run `pds spaces kem` and publish the key (step 4 above).
3. Run `pds spaces reset`, then recreate your spaces.

Apps built against the earlier alpha (DPoP credentials, `com.atproto.simplespace.*`) need updating too.

## When an update breaks the schema

After upgrading across an incompatible build, space endpoints return a 503 pointing here, and `pds spaces status` shows which spaces are outdated. Your public repo, blobs, firehose and OAuth state are unaffected. Reset and start fresh:

```bash
pds spaces reset
```

It prints exactly what it will delete and asks for confirmation. `reset` and `status` work even while the flag is off.
