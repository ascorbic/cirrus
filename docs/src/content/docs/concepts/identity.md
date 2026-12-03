---
title: Identity and your signing key
description: How DIDs, signing keys, and handles fit together — and why the signing key is the one piece worth being paranoid about.
---

The signing key is the root of the account's identity on the AT Protocol. Every commit to the repository is signed with it. Every record's chain of provenance ends at it. The PDS is software; the signing key is the identity.

This page covers what the key does, how it relates to DIDs and handles, and what is at stake if it leaks or is lost.

## What the signing key signs

Every commit to the repository signs the new Merkle root. A relay (or any subscriber) verifies the signature against the public key in the DID document. A signature that does not verify is rejected by the network.

The signing key is also used to mint **service JWTs** for outbound calls to other AT Protocol services (such as the Bluesky AppView). These short-lived tokens assert "this request is from the account whose DID I sign for".

## Where the key lives

Cirrus stores the signing key as a Cloudflare Worker secret: `SIGNING_KEY` (for local dev, in `.dev.vars`). The Worker reads it on startup and passes it to the Durable Object for signing operations.

Cloudflare secrets are write-only: once set, they cannot be retrieved through the dashboard or the API. This is good for security and bad for recovery. **The wizard prints the key exactly once during `pds init`.** Save it then.

## DID methods supported

Cirrus supports two DID methods. The choice is made once and is hard to change later.

### did:web

A `did:web` DID is derived from a domain: `did:web:alice.example.com`. The DID document lives at `https://alice.example.com/.well-known/did.json`. The Cirrus Worker generates and serves that document itself from the configured `DID`, `HANDLE`, and `SIGNING_KEY_PUBLIC` — no separate hosting step. `pds init` provisions everything when did:web is selected.

**Properties:**
- The domain owner controls the DID.
- Losing the domain means losing the identity. There is no recovery.
- Rotating the signing key means publishing a new DID document. Old signatures become unverifiable to anyone who does not trust the new document.
- No third party is involved.

**Use `did:web` when:** the account is new, the domain is long-term, and external recovery isn't a goal.

### did:plc

A `did:plc` DID is a random identifier (`did:plc:abc123...`) whose DID document is stored in the [PLC directory](https://plc.directory), a public log operated by Bluesky. Changes to the document are signed by one of the DID's [rotation keys](#rotation-keys).

**Properties:**
- The DID is not tied to a domain. The handle can change without changing the DID.
- The signing key can be replaced while keeping the DID, by signing a change with a rotation key.
- PLC is a centralised log run by Bluesky. The log is publicly auditable but the operator is a single party.
- Migrated accounts almost always have `did:plc` because that is what Bluesky issued.

**Use `did:plc` when:** the account already exists on Bluesky, or recovery and handle portability matter more than independence from PLC.

For a new account, the `pds init` wizard defaults to `did:web:<hostname>`. A `did:plc` account comes from migrating an existing one.

## Rotation keys

A `did:plc` DID document lists up to five **rotation keys**, in priority order. Every change to the document (the PDS endpoint, the signing key, the handle, the rotation keys themselves) must be signed by one of them. Whoever holds a rotation key controls the identity.

After `pds identity`, the rotation keys are:

1. A **recovery key**, if you have one: a key you keep offline.
2. Cirrus's signing key.

With its own key listed, Cirrus can change the handle, rotate its signing key, or migrate the account to another PDS without involving the previous PDS. The signing key is therefore more than a commit-signing key: anyone holding it can also rewrite the DID document.

Priority matters. For 72 hours after a change, a higher-priority key can override it by signing a competing operation. The recovery key ranks above Cirrus's key, so if the deployment is compromised and the identity is changed, the recovery key can undo it within that window. After 72 hours the change is permanent. The recovery key can also update the DID at any time, including after the PDS is gone.

Run [`pds rotation-keys`](/reference/pds-cli/#rotation-keys) to see the current keys, add a recovery key, or fix an account migrated with an earlier version of `pds identity`, which left the previous PDS's key in place of Cirrus's. [`pds status`](/reference/pds-cli/#status) reports whether Cirrus is a rotation key, and warns when it is the only one.

The recovery key is a multibase private key in the format used by [goat](https://github.com/bluesky-social/goat), which can sign PLC operations with it in an emergency. Back it up the same way as the signing key: see [Back up your signing key](/guides/back-up-signing-key/).

`did:web` has no rotation keys. Whoever controls the domain controls the identity.

## How handles relate to DIDs

A handle is a separate concept from a DID. The handle is verified by either:

- **DNS TXT record.** `_atproto.alice.example.com` returns `did=did:plc:...`.
- **Same-host HTTPS.** `https://alice.example.com/.well-known/atproto-did` returns the DID as plain text.

Cirrus serves the same-host file automatically when the handle and the PDS hostname share a domain. For handles on other domains, see [Choose a handle](/guides/choose-a-handle/).

Handles can change. DIDs cannot. A handle change is recorded in the DID document (for `did:plc`) or in the served `did.json` (for `did:web`); existing references to the DID continue to work.

## What happens if the key leaks

Anyone holding the signing key can sign commits on behalf of the account. They can post, follow, delete records, and effectively impersonate the account from the perspective of the network. For `did:plc`, once `pds identity` or `pds rotation-keys` has made the signing key a rotation key, they can change the DID document too: point it at another PDS, replace the signing key, or remove other rotation keys.

If the key leaks:

- For `did:plc` with a recovery key: generate a new signing key, then use the recovery key to sign a PLC operation that replaces the signing key and swaps the leaked key for the new one in the rotation keys. The steps are in [Manage secrets and rotate keys](/operate/secrets/). The `pds` CLI can't sign this operation, so use a PLC tool such as [goat](https://github.com/bluesky-social/goat). If the attacker has already changed the DID document, the recovery key can override changes made in the last 72 hours.
- For `did:web`: update the DID document at `/.well-known/did.json` to a new key. Old signatures stop verifying. There is no recovery key — the domain itself is the recovery mechanism.
- For `did:plc` without a recovery key: the attacker holds a rotation key with the same standing as yours. The identity is compromised.

## What happens if the key is lost

A lost key is different from a leaked key. Nobody else has it; the holder just cannot use it.

- **For `did:web`:** generate a new key, publish a new DID document. The identity continues with a fresh signing key but cryptographic continuity is broken: old signed commits cannot be verified against the new key. Existing followers and content survive; relays and AppViews accept the new commits because the DID document advertises the new key.
- **For `did:plc` with a recovery key:** rotate to a new signing key using the recovery key. The DID is preserved and cryptographic continuity holds.
- **For `did:plc` without a recovery key:** while the deployed PDS still runs with the key and that key is a rotation key, it can update the identity, so run [`pds rotation-keys`](/reference/pds-cli/#rotation-keys) to add a recovery key. Once the deployment is gone too, starting a new identity is the only option.

This is why backup matters more than any other operational concern. See [Back up your signing key](/guides/back-up-signing-key/).

## Rotating the key as a routine operation

Rotation is a defined operation, not an emergency. Periodic key rotation is reasonable hygiene.

For `did:plc` with a recovery key, the migration CLI flow can rotate the signing key as part of a re-init. For `did:web`, replace the public key in the DID document, replace the secret in Cloudflare, and redeploy. See [Manage secrets and rotate keys](/operate/secrets/).
