# Group Host

- Status: Draft
- Date: 2026-12-01 (supersedes the 2026-08-29 "Standalone Space Host" draft)
- Depends on: `@getcirrus/spaces` (the engine), `@getcirrus/pds` (repo, sync, firehose, PLC), `@getcirrus/oauth-provider`
- Scope: a new deployable, `@getcirrus/group-host`, implementing the [Atmosphere Groups](https://www.atmospheregroups.org/spec/) spec (`org.atgrp.*`). Realises S9 from [the spaces spec](../in-progress/spaces-spec.md).

## Why this replaced the standalone space host

The August draft designed an org-owned space authority with its own admin API (service JWTs from an allow-list), native member lists and a bundled management app. Atmosphere Groups now standardises that use case: a group is an account with permissioned spaces under it, access is role-based, members sign in *as the group* over OAuth through their own PDS, and joining, invites and moderation have lexicons. Building to the spec means existing groups apps (grain.social, the reference console, the `atgrp` CLI) work against a Cirrus host with no client of our own, and groups can migrate to and from it: the spec allows migration only to hosts that implement `org.atgrp.policy`.

What survives from the draft: the engine as the space authority, the reset/lifecycle story, the member-side stories, and the syncer stories. What goes: the bespoke admin lexicons and allow-list auth, `memberspace`/`managedspace` as the group access model, and the bundled SPA as a phase-2 requirement.

## Sources and their standing

- **Spec** (atmospheregroups.org/spec, commit `0885261`, 27 Nov 2026, beta). Normative. May change incompatibly at the working group's discretion.
- **Lexicons** (`org.atgrp.*`, 32 of them). Normative; where the spec table and a lexicon disagree, the lexicon wins.
- **Reference host** ([bluesky-social/group-host](https://github.com/bluesky-social/group-host), Rust/SQLite). Interop target, not normative. It uses `fyi.opensocial.*` for host-specific methods (`getGroupAuth`, `getActorGroups`, `createGroup`, `provisionGroup`) and `org.atgrp.internal.*`; we implement the `org.atgrp.*` surface and copy reference-only behaviour only where apps depend on it.

Known spec/reference divergences to track (see Open questions): membership record key (lexicon `any`; spec table and reference: the member DID), role ID length (spec ≥3; reference 3–64), `mod.querySubjects` (reference requires a `group` param the lexicon lacks).

## What a group host is

From the spec: the host "functions like a PDS for group accounts". For each group it

1. **Is the group's PDS.** The group has a DID, handle and a public repo holding `org.atgrp.declaration` (discovery marker). The reference serves the standard `com.atproto.repo`/`com.atproto.sync` calls and a firehose that relays crawl. The reference mints a `did:plc` per group and holds its rotation key.
2. **Is the space host for the group's spaces**: `org.atgrp.meta/self`, `org.atgrp.members/self`, and one space per app or modality, all under the group DID, each governed by an `org.atgrp.policy` that the host publishes in the space as `com.atproto.space.policy`.
3. **Is the OAuth authorization server for the group account.** An app runs atproto OAuth against the host for the group; the host signs the member in by being an OAuth client of the member's own PDS (authentication only), checks their roles, shows consent, and issues a group session whose permissions are narrowed on every request to the authorising member's *current* roles.
4. **Serves the group methods**: join (`requestJoin`, `cancelJoinRequest`, `leaveGroup`) and moderation reporting (`mod.submitReport`, `mod.submitAppeal`, `mod.querySelfHistory`) by member service auth; join-request admin (`listJoinRequests`, `denyJoinRequest`) and the moderation queue (`mod.querySubjects`, `mod.querySubjectHistory`, `mod.updateSubject`) by group session with `rpc:` permission.
5. **Enforces the invariants** in [Invariants](#invariants).

Members' own records, including those they write into group spaces, stay on their own PDSes. Invites are written into the invitee's `org.atgrp.inbox/self` space on *their* PDS (a `memberspace` with `publicWrite`), which Cirrus as a PDS already supports.

## User stories

**App developer (primary)**

- As an app developer, I want "create a group" in my app to work against a Cirrus group host exactly as against the reference, so I don't special-case hosts. *Test: OAuth with `prompt=create` creates a group with meta/members spaces, default roles and the creator's membership; the app gets a group session.*
- As an app developer, I want a per-app space in a group with role-based access. *Test: `createSpace` with an `org.atgrp.policy`; a member whose role has `read` gets a credential, one without is refused; a role with `write` lands in `listWriters`.*
- As an app developer, I want a member's session to lose powers the moment their roles do. *Test: remove a role; the next write on the existing session is refused without re-auth.*

**Group admin (through any groups app)**

- As an admin, I want to approve, deny and invite. *Test: `approval` join policy queues a request; writing the membership admits it; `denyJoinRequest` deletes it; an invite written to a Cirrus user's inbox admits them under `invite` policy.*
- As an admin, I want assignment limited by `canAssign`. *Test: a moderator role with `canAssign: ["member"]` can admit members but not grant `admin`.*
- As an admin, I want the group to outlive any one account and never lose its last admin. *Test: the sole admin's `leaveGroup` is refused.*
- As an admin, I want to move the group to another host. *Test: standard account migration to the reference and back, with spaces and policies; private host state (join requests, mod queue, sessions) is documented as not moving.*

**Member (on their own PDS)**

- As a member, I want to join, post into group spaces from my own PDS, and leave. *Test: Cirrus and reference PDS members; `requestJoin` by service auth; writes converge in `listWriters`/`listRepos`; `leaveGroup` removes the membership and the writer entry.*
- As a member, I want to report content and appeal decisions about me, even after I leave. *Test: `submitReport`, `submitAppeal`, `querySelfHistory` as a former member.*

**Syncer / appview**

- As a syncer, I want to register once and be notified on every write, and to be told when a space is deleted. (Unchanged from the engine.)
- As an appview, I want to discover groups and read public meta. *Test: `org.atgrp.declaration` appears on the group's firehose; a `publicRead` meta space is readable without a credential.*

**Host operator**

- As an operator, I want to decide who may create groups. *Test: creation refused for clients/users outside the configured allow-list or without an invite code.*
- As an operator, I want one deployment to host many groups.
- As an operator, I want to survive spaces/groups beta breakage with one reset command.

## Architecture

### Multi-tenant from the start

`prompt=create` makes a group host inherently multi-tenant: groups are created at runtime, not deployment time. A single-group deployment (Cirrus-style, one Worker per DID) could not serve the create flow apps use, so the first cut is multi-tenant. This is the "Later" item from the August draft, pulled forward.

- **Per-group Durable Objects.** One account DO per group DID (public repo, firehose, OAuth sessions for that group, join requests, mod queue), plus the engine's space DOs and index DO keyed by space URI, as now.
- **Host registry.** A small DO (or D1) mapping handle → DID, DID → status, and holding creation allow-list state.
- **Engine change: per-space authority.** `SpaceHostConfig` today has one `operatorDid` and one `getKeypair()`. It becomes a resolver from the space's authority DID to that group's keypair/KEM key, with the authority taken from the space URI. Routes already parse the authority from `at:space/{did}/…`; the check becomes "is this DID a group we host" instead of "is this the operator".
- **PDS reuse.** The repo, sync, firehose and PLC code in `@getcirrus/pds` is written against one account bound by `env.DID` (≈100 references across `index.ts`, `xrpc/*`, `spaces.ts`, `oauth.ts`) and `idFromName("account")`. Extracting an account-scoped core (repo ops, sequencer, sync handlers, PLC ops) that takes the DID and keys as parameters is the largest preparatory refactor. Do it in `@getcirrus/pds` so Cirrus keeps one implementation; Cirrus itself stays single-tenant on top.

### Identity and keys

- **DID:** `did:plc` per group, like the reference; the host generates and holds each group's signing key, KEM key (`#atproto_kem`) and a PLC rotation key, and publishes `#atproto_pds` pointing at the host. Reuse the PLC operation code from [plc-rotation-keys](../in-progress/plc-rotation-keys.md) (including `If-Match` on updates; many groups share the Worker's egress IPs). Offer adding an admin-held recovery key later.
- **Key storage:** per-group secrets cannot be Worker secrets. Store them in the group's DO, encrypted under a host master key held as a Worker secret. Rotation of the master key is an operator CLI command.
- **Handles:** `{name}.{host domain}` by default, served via `/.well-known/atproto-did` on a wildcard route; custom domains later.
- **Host DID:** the host itself needs a service identity for service-auth `aud` (the reference uses `SERVICE_DID`); did:web on the host domain.

### OAuth: the host as authorization server

Reuse `@getcirrus/oauth-provider`, which today authenticates a single owner by password/passkey. Changes:

- **Authentication step becomes "sign in with your PDS".** The host is a confidential atproto OAuth client of the member's PDS (client metadata + jwks served by the host), requesting only `atproto` (authentication). The spec does not name the scope; confirm against the reference.
- **Subject vs actor.** The issued session's `sub` is the group DID; the token response also carries the approving member's DID (the reference returns it as `member`). Every session stores its authorising member.
- **Consent** lists the requested permissions intersected with what the member's roles grant; anything beyond is dropped or the request refused (match the reference's choice).
- **Per-request narrowing.** Resource access checks the requested scope **and** the authorising member's current roles on every call, not only at issue time. Implement as a role-grant lookup against the members space at request time (cached per request, invalidated on membership/role writes).
- **Session kinds.** Per-user sessions first. Shared application sessions (an admin authorises one session an app uses for many members) in a later phase; the app is responsible for per-member checks.
- **`prompt=create`.** Authenticate the creator, apply the creation gate, create the group (see below), and complete the flow with a session for it.
- **DPoP, PAR, refresh rotation** as the provider already does; match the reference's lifetimes where apps may depend on them (access 1 h, single-use refresh).

### Group creation

Atomically (or with a recoverable state machine, since it spans PLC, DOs and space creation):

1. Generate keys, submit the PLC genesis op, reserve the handle.
2. Create the public repo with `org.atgrp.declaration`.
3. Create `org.atgrp.meta/self` and `org.atgrp.members/self` spaces with policies.
4. Write `org.atgrp.about` and `org.atgrp.config` (meta), the `admin` role (`canAssign: ["*"]`, the admin permission bundle) and the `member` role (`default: true`; read meta and members, write members), and the creator's membership with `admin`.

### `org.atgrp.policy` in the engine

Add a fourth policy to `packages/spaces/src/policy.ts` (`normalizePolicy`) and a case in the access check in `routes.ts`:

- `publicRead`: anyone reads.
- Otherwise read/write by role: resolve the caller's membership in the group's members space, union the grants for their roles, check `read`/`write`.
- The group account itself is implicitly a member with every permission.
- `grants[].permissions` apply to acting *as the group* (group sessions), checked by the OAuth resource layer, not the credential path.
- `unlisted` controls whether the host writes an `org.atgrp.space` index entry.
- Always publish the policy as `com.atproto.space.policy`.

The engine must look up roles in another space of the same authority. That is a cross-DO read from a space DO into the members space DO on every credential mint and write check; cache it in the space DO and invalidate on membership/role writes (the members space DO notifies dependants).

**Writer set maintenance** is new: today writers join via `notifyRepoUpdate` and leave only explicitly. With roles, a membership, role or policy change must recompute which members hold `write` in each space and remove those who lost it (spec: on role change, ejection or leaving).

### Invariants

Enforced on writes into the members and meta spaces, whether by group session or the host's own methods:

- **Index records** (`org.atgrp.space`) are host-maintained; direct writes are refused.
- **canAssign**: on a membership write, every role added or removed, and every current role of a member being removed, must be in the union of the writer's roles' `canAssign`; `*` covers every role including future ones.
- **No escalation**: a role or policy edit may not grant more than the editor holds.
- **Last admin**: refuse any membership change, role edit or `leaveGroup` that leaves no member able to configure the group (the reference's `LastConfigurer`).
- **Roles are defined**: membership `roles` name only existing roles; a role in use cannot be deleted (reference `RoleInUse`).
- **Confirmation** (`org.atgrp.confirmation`, written by members on their own PDS into the members space) gates roster display only; the host does not enforce it.

### Group methods

Service auth for member methods uses the engine's existing inbound service-JWT verification (`aud` = host service DID, `lxm` = method, `jti` replay guard). Join requests and the moderation queue are private host state in the group's account DO.

- `requestJoin`: `open` admits (writes membership with the `default` roles), `approval` queues, `invite` refuses (`JoinClosed`) unless an invite is presented. An invite is verified by reading `org.atgrp.invite` from the caller's inbox space on their PDS (credential exchange as a reader of that space: the group wrote it, so it can read its own records there).
- Invites: an admin app writes `org.atgrp.invite` into the invitee's inbox through the group session; the host, as a writer to that space, calls `notifyRepoUpdate` on the invitee's PDS, which notifies their apps.
- Moderation: reports and appeals create events; labels are written as `com.atproto.label.record` into the subject's space; `org.atgrp.labeler` declares accepted label values and reason types (`InvalidRequest` otherwise). Rate-limit reports/appeals per caller (reference: 10 per 5 min, 100/day).

### Reset and lifecycle

Keep the schema-version refusal and `reset` semantics from Cirrus, scoped per group and host-wide. Group deactivation (`RepoDeactivated`) and deletion (tombstone the DID, delete spaces with `notifySpaceDeleted` fan-out).

## Package layout

- **`@getcirrus/group-host`**: the Worker. Host registry, group account DOs, OAuth AS, `org.atgrp.*` handlers, engine routes mounted multi-tenant, operator CLI (`group-host init|secrets|status|reset|groups list|deactivate`).
- **`@getcirrus/spaces`**: per-space authority, `org.atgrp.policy`, writer-set recomputation, cross-space role lookup hook.
- **`@getcirrus/pds`**: extract the account-scoped repo/sync/firehose/PLC core.
- **`@getcirrus/oauth-provider`**: pluggable authentication step (federated PDS login), subject/actor split, per-request permission narrowing.
- **`create-group-host`**: scaffold, once the shape settles.
- **`space-conformance`**: add `org.atgrp` checks and run the matrix against the reference group host.

## Phasing

**Phase 0: preparatory refactors (no new product).** Per-space authority in the engine; account-scoped core extracted from the PDS; federated authentication in the oauth-provider. Cirrus behaviour unchanged, existing tests green.

**Phase 1: groups exist.** Multi-tenant Worker, PLC creation, public repo + sync + firehose per group, `prompt=create`, meta/members spaces, `org.atgrp.policy`, default roles, per-user group sessions with per-request narrowing, invariants. Interop: the reference console and an example app create and administer a group on a Cirrus host; a Cirrus PDS member and a reference PDS member read and write group spaces.

**Phase 2: joining and app spaces.** `requestJoin`/`cancelJoinRequest`/`leaveGroup`, join requests, invites into inboxes, per-app `createSpace`/`updateSpace`/`deleteSpace` with index maintenance, writer-set recomputation. Interop with grain.social.

**Phase 3: moderation and migration.** `org.atgrp.mod.*`, labels, labeler declaration, rate limits; account migration in and out (to and from the reference).

**Later.** Shared application sessions, custom handle domains, admin-held recovery keys, a bundled web console (as an ordinary groups app), conformance suite for third-party group hosts.

## Open questions

- **Membership key.** Lexicon says `any`; spec table and reference key by member DID. Key by DID (reference behaviour) and raise the discrepancy with the working group.
- **Member PDS scope.** Which scope does the reference request from the member's PDS (`atproto` only?), and does it require anything of the member PDS beyond authentication?
- **Creation gating.** The spec leaves it to the host; the reference has `provisionGroup` gated by configured clients. Allow-list of creator DIDs, of client IDs, invite codes, or all three?
- **Reference-only methods apps rely on.** Do groups apps call `fyi.opensocial.getActorGroups` / `getGroupAuth` / `createGroup`? If so we either implement them under that namespace or push for `org.atgrp` equivalents.
- **Space-ref format.** `org.atgrp.space.space` uses format `space-ref`; confirm it is the `at:space/` URI form from the 1124 alpha / beta.
- **Spaces beta.** `@atproto/space@0.1.0` (30 Nov) is code-identical to the 1124 alpha; confirm the lexicons match before Phase 1 and move the engine to the beta.
- **Storage limits.** Many groups × many spaces × DO count and SQLite size per DO: fine on Workers, but check the cost model for a host with thousands of small groups.
- **Cirrus as a single-group host.** Worth supporting a Cirrus deployment whose own account is a group (no `prompt=create`)? Probably not: it would need federated login anyway, which is most of the work.
