---
title: pds CLI
description: Every subcommand the pds CLI exposes, with flags and behaviour.
---

The `pds` command is the operator interface for a Cirrus deployment. It is installed automatically into the scaffolded project — invoke it through the project's package manager:

```bash
pnpm pds <command>
```

Every command supports `--dev` to target a local dev server (`http://localhost:5173`) instead of production. Set the `PORT` env var to override the dev port.

## init

Run the interactive setup wizard.

```bash
pnpm pds init [--production]
```

**What it does:**

- Authenticates with Cloudflare if needed. If multiple accounts are linked, prompts to pick one and writes the `account_id` to `wrangler.jsonc`.
- Asks whether this is a migration or a fresh account.
- Prompts for the PDS hostname, account handle, DID (default `did:web:<hostname>` for new accounts; resolved from the source handle when migrating), Cloudflare Worker name (default derived from the handle), data placement, optional email address, and account password.
- Generates a signing key, JWT secret, and password hash.
- Writes public values to `wrangler.jsonc` (including the Worker name and the `pds.example.com` route as a `custom_domain`) and secrets to `.dev.vars`.
- On `--production`, uploads secrets to Cloudflare as Worker secrets. Otherwise, asks whether to push secrets after writing them locally and whether to deploy the Worker.

The wizard prints the signing key once during the run. **Back it up immediately.** See [Back up your signing key](/guides/back-up-signing-key/).

Re-running `init` against an existing deployment uses the existing key from `.dev.vars` and continues configuration. If no key is found, it exits with **Key Recovery Required**.

## migrate

Transfer an account from another PDS to the current Cirrus deployment.

```bash
pnpm pds migrate [--dev] [--clean]
```

**Prompts for:** source PDS hostname, current handle, current password.

**Behaviour:**

- Creates an inactive account on the target.
- Imports the repository.
- Imports all blobs.
- Resumes from a checkpoint if interrupted.

`--clean` discards the checkpoint and starts over. Without it, re-running picks up where the previous run stopped.

Full walkthrough: [Migrate from Bluesky](/guides/migrate-from-bluesky/).

## identity

Submit the PLC operation that rotates the DID to point at Cirrus.

```bash
pnpm pds identity [--dev] [--token <token>]
```

Applies only to `did:plc` accounts. `did:web` identities do not use PLC operations, so this command exits early on a `did:web` DID.

**Behaviour:**

- Resolves the DID to find the source PDS. Exits early if the DID already points at Cirrus, and warns if Cirrus's key isn't one of the DID's rotation keys.
- If the handle is changing, checks that the new handle already resolves to the DID. If it doesn't, shows the DNS record or file to add and asks before continuing.
- Prompts for the source PDS password and logs in. This happens even with `--token`, because signing needs a session.
- Fetches the key the deployed PDS signs with. Exits if `.dev.vars` holds a different `SIGNING_KEY`.
- Chooses the [rotation keys](/concepts/identity/#rotation-keys): keys you already hold first, then Cirrus's signing key. The source PDS's key is removed. Every other key is kept unless you answer no when asked about it. If the source PDS doesn't say which keys it holds, its key is asked about too. If you keep none, offers to create a recovery key and walks through backing it up.
- Shows the change (endpoint, handle, rotation keys) and asks for confirmation.
- Requests an email confirmation token from the source PDS and prompts for it. `--token` skips this step.
- Asks the source PDS to sign the PLC operation with the Cirrus endpoint, the Cirrus signing key, the chosen rotation keys and the handle.
- Refuses to submit if the signed operation doesn't carry the requested rotation keys and handle. Otherwise submits it to `plc.directory` and checks the result.

Used during migration after the repository transfer completes.

## rotation-keys

Show the DID's rotation keys and make sure Cirrus is one of them.

```bash
pnpm pds rotation-keys [--dev]
```

Applies only to `did:plc` accounts. On a `did:web` DID it prints a note and exits, since whoever controls the domain controls the identity. The DID must already point at this deployment; if it doesn't, run [`identity`](#identity) first.

Accounts migrated with an earlier version of `pds identity` still list the source PDS's key and not Cirrus's. Cirrus can't change the handle, rotate its signing key or migrate the account until that is fixed. This command fixes it, and can add a recovery key.

**Behaviour:**

- Fetches the key the deployed PDS signs with. Exits if `.dev.vars` holds a different `SIGNING_KEY`.
- Lists the current rotation keys, highest priority first, and whether Cirrus can update the identity.
- If Cirrus's key is already listed, Cirrus signs the change. Otherwise, prompts for who signs it:
  - **The previous PDS.** Prompts for its URL (defaulting to the most recent other endpoint in the PLC audit log, or `https://bsky.social`), the password there, and an email confirmation code. Works only while the old account still exists. Accounts on a `*.host.bsky.network` host are signed through `bsky.social`.
  - **A rotation key you hold**, such as a recovery key. Prompts for the private key (multibase, or hex for a secp256k1 key) and signs locally. The key is never sent anywhere. Exits if the key isn't one of the current rotation keys.
- Chooses the new rotation keys: keys you hold first, then Cirrus's key. A key you pasted is kept. When the previous PDS signs, its keys are removed. Every other key is kept unless you answer no when asked about it. When Cirrus or your own key signs, the command can't tell which key was the previous PDS's, so answer no for that one to remove it. If you keep none, offers to create a recovery key.
- Exits without changes if the list is already correct. Otherwise shows the new list and any removed keys, and asks for confirmation.
- Submits the signed operation to `plc.directory`, then reads it back to check the rotation keys.

The endpoint, signing key and handle in the DID document are left unchanged, and Cirrus's key is always kept as the last rotation key. To replace the signing key or remove Cirrus's key, sign a PLC operation with your recovery key using [goat](https://github.com/bluesky-social/goat).

Background: [Rotation keys](/concepts/identity/#rotation-keys).

## activate

Activate the account on the current PDS.

```bash
pnpm pds activate [--dev] [-y|--yes]
```

Sets the account status to active. The PDS accepts write operations and serves the firehose.

Runs pre-activation checks (handle resolution, DID document, repo completeness) and prompts before activating. `-y`/`--yes` skips the confirmation prompts.

Used after migration to mark the target PDS authoritative.

## deactivate

Deactivate the account on the current PDS.

```bash
pnpm pds deactivate [--dev] [-y|--yes]
```

Sets the account status to inactive. Write operations are rejected. The PDS still responds to identity probes and `describeServer`.

Prompts before deactivating. `-y`/`--yes` skips the confirmation.

Used after migrating away to mark the source as no longer authoritative.

## migrate-token

Generate a short-lived token authorising migration to another PDS.

```bash
pnpm pds migrate-token [--dev]
```

Prints a token valid for 15 minutes. The token is consumed by the target PDS's import flow.

Full walkthrough: [Migrate to another PDS](/guides/migrate-to-another-pds/).

## emit-identity

Emit an identity event to the firehose to prompt relays to refresh.

```bash
pnpm pds emit-identity [--dev]
```

Used after a handle change or PLC rotation to accelerate the network's view of the change.

## status

Health check.

```bash
pnpm pds status [--dev]
```

Reports:

- Connectivity to the PDS.
- Handle resolution.
- DID document contents.
- For `did:plc`, whether Cirrus's key is a rotation key (✗ if not) and whether there is a recovery key (a warning if Cirrus is the only rotation key). Both point to [`rotation-keys`](#rotation-keys).
- Repository revision and integrity.
- Blob count.
- AppView indexing state.

Each check prints a green ✓ or a red ✗. Failed checks include a hint.

## dashboard

Open a live terminal dashboard.

```bash
pnpm pds dashboard [--dev]
```

Shows:

- Account status (active/inactive), handle, DID, hostname, and Cirrus version.
- Per-collection record counts (posts, likes, follows, lists, and others) with friendly names.
- Network checks: handle resolution method (`dns`/`https`) and DID document fetch.
- Per-relay connection status (`active`/`idle`/`offline`/`throttled`/`banned`).
- Firehose subscriber count, latest sequence number, and recent subscriber connections (relative time, cursor, IP).
- Recent firehose events streamed over WebSocket (timestamp, sequence, action, path).
- Recent notifications (likes, reposts, follows, mentions, replies, quotes).

Footer keybindings depend on account state: `[a]` activate when inactive; `[r]` request crawl and `[e]` emit identity when active. `[q]` exits.

## passkey

Manage WebAuthn passkeys.

### passkey add

```bash
pnpm pds passkey add [--dev] [-n|--name <name>]
```

Starts a registration flow. Prints a one-time URL (and QR code) valid for ten minutes. Open the URL on a passkey-capable device and complete registration. `-n`/`--name` labels the passkey (for example `iPhone`, `MacBook`); without it, the command prompts for a name.

### passkey list

```bash
pnpm pds passkey list [--dev]
```

Lists all registered passkeys with their names and last-used timestamps.

### passkey remove

```bash
pnpm pds passkey remove [--dev] [--id <credentialId>] [-y|--yes]
```

Prompts to select a passkey from the list and removes it. `--id` skips the selection prompt and targets a specific credential. `-y`/`--yes` skips the confirmation prompt.

Full walkthrough: [Set up passkey login](/guides/passkey-login/).

## app-password

Manage app passwords for third-party clients.

### app-password create

```bash
pnpm pds app-password create [--dev] [-n|--name <name>]
```

Prompts for a name, then prints a freshly generated app password (format `xxxx-xxxx-xxxx-xxxx`). The password is shown once. `-n`/`--name` skips the name prompt.

### app-password list

```bash
pnpm pds app-password list [--dev]
```

Lists the names of all created app passwords. Does not show the passwords themselves.

### app-password revoke

```bash
pnpm pds app-password revoke [--dev] [-n|--name <name>] [-y|--yes]
```

Prompts to select an app password to revoke. `-n`/`--name` targets a specific app password by name. `-y`/`--yes` skips the confirmation prompt.

Full walkthrough: [Create an app password](/guides/app-password/).

## secret

Generate and store credentials. Each `secret` subcommand writes the value through `wrangler secret put` to Cloudflare by default — no prompt, no local copy. Pass `--local` to write to `.dev.vars` instead.

### secret key

```bash
pnpm pds secret key [--local]
```

Generates a fresh secp256k1 signing keypair. Writes `SIGNING_KEY` (private) and `SIGNING_KEY_PUBLIC` (public, multibase-encoded).

Rotating the signing key has follow-up steps. See [Manage secrets and rotate keys](/operate/secrets/).

### secret jwt

```bash
pnpm pds secret jwt [--local]
```

Generates a fresh random `JWT_SECRET`. Rotating invalidates all existing session JWTs.

### secret password

```bash
pnpm pds secret password [--local]
```

Prompts for a new account password, bcrypts it, and writes `PASSWORD_HASH`.

## Global flags

| Flag | Effect |
|---|---|
| `--dev` | Target `http://localhost:5173` instead of production. Set `PORT` to override the dev port. |
| `--local` | (secret only) Write to `.dev.vars` instead of pushing to Cloudflare. |
