# Atmosphere Groups

- Status: Draft
- Date: 2026-12-05
- Spec: [Atmosphere Groups](https://atmospheregroups.org/spec/) (beta, read at commit `6bb0f3a`, 2026-12-01; source at `tangled.org/atmospheregroups.org/spec`)
- Reference host: [bluesky-social/group-host](https://github.com/bluesky-social/group-host) (Rust + SQLite + SvelteKit console, beta)
- Depends on: `@getcirrus/spaces` (beta 0.1.0), `@getcirrus/oauth-provider`, [plc-rotation-keys](../in-progress/plc-rotation-keys.md)
- Supersedes: the standalone space host plan (S9 in [spaces-spec](../in-progress/spaces-spec.md)), merged in here on 2026-12-05; see "What came from the standalone space host"

## Summary

An atmosphere group is an atproto account (a DID with a handle, a public repo and spaces) that no person owns. Members keep their own accounts on their own PDSes. Each member's power over the group comes from the roles the group grants them. The group's host acts as its PDS, as the authority for its spaces, and as its OAuth authorization server. Every write made as the group is checked against the current roles of the member who authorized the session.

Cirrus already has most of the protocol: a PDS with repo and firehose, a conformant spaces authority (memberspace / managedspace policies, credentials, delegation, `listWriters`, notifications, import/export), an OAuth 2.1 provider with granular permissions and permission sets, and PLC rotation-key handling. What's missing is the groups layer:

- the `org.atgrp.policy` space policy and role checks;
- an OAuth flow that authenticates the group's members, not an owner;
- join requests, invites and moderation;
- for real hosting, more than one account per deployment.

This plan has two parts. **Member support** (phase 0) makes a Cirrus account a full group member. **Group hosting** (phases 1–4) lets a Cirrus deployment host one group, then many.

## User stories

**Community operator**

- As a community operator, I want our spaces owned by a group identity on infrastructure we control, so that the community outlives any one member's account. _Test: fresh deploy; the reference host and a Bluesky-hosted account resolve the group's DID and complete a credential exchange._
- As a community operator, I want to manage members, roles and join requests from a web UI I sign into with my own PDS account, so that moderation needs a browser, not a terminal. _Test: an admin signs in through their PDS and admits, re-roles and ejects a member; a member without the roles sees no management actions and is refused if they call the methods directly._
- As a community operator, I want ejection to lock a member out within a bounded window, so that removal is a moderation tool and not a suggestion. _Test: eject; the next credential is refused, the member leaves the writer set, and the old credential fails at expiry (≤10 minutes)._
- As a community operator, I want to post announcements as the group itself, so that official content is attributable to the community. _Test: a member whose roles allow it writes as the group; credentialed readers see it._
- As a community operator, I want stewards to hold recovery keys, so that losing the deployment doesn't lose the group. _Test: add a recovery key; it ranks above the host key in the PLC document._
- As a community operator, I want to survive breaking changes in the beta specs with one reset command, so that pre-release protocol software doesn't need a migration plan. _Test: bump the schema constant; endpoints refuse clearly; reset; clean._

**App developer**

- As an app developer, I want my app to offer "create a group" backed by a host, so that groups exist without electing one member's PDS to host and rule them. _Test (phase 2): the app creates a group through OAuth `prompt=create` or provisioning and receives a group session._
- As an app developer, I want to act for the group with a session narrowed to the signed-in member's roles, so that my app can't do more than the member could. _Test: a session requesting `authManageAdmin` for a plain member gets only what `member` allows; a write outside it is refused._
- As an app developer, I want to decide access to a space programmatically per request, so that my app's social logic (mutuals, paid tiers) is the access policy. _Test: a managedspace under the group's authority; credentials granted and refused per the app's `checkAccess` verdicts._

**Member (on their own PDS)**

- As a member, I want to join and post with my existing account and apps, so that joining doesn't mean another account. _Test: members on Cirrus and on the reference PDS write into a group space; `listWriters` converges after each write._
- As a member, I want my posts stored in my own repo, exportable and deletable by me, so that leaving doesn't surrender my words.
- As a member, I want invites to reach me without the group reading my other invites. _Test: two groups invite the same account; each sees only its own._

**Syncer operator**

- As a syncer operator, I want to register once and be told about every write, so that I can index the space without polling every member's PDS. _Test: register via `authorizeSpaceSync`, then writes from two PDSes each produce a `notifySpaceUpdate`._
- As a syncer operator, I want to be told when a space is deleted, so that I drop data I have no right to hold.

**Hosting provider (phase 2)**

- As a hosting provider, I want one deployment to serve many groups, so that small communities get their own group without each running a Worker.

## How the spec splits the work

The spec doesn't use RFC 2119 keywords. Below are the obligations that read as normative, grouped by who carries them.

**Group host**

- Manages the group's DID, hosts and signs its public repo and space repos, and is the space authority for its spaces.
- Is the OAuth authorization server for the group account. Authenticates the person through their own PDS (as an OAuth client, authentication only), then asks them to consent to what their roles allow.
- Records which user authorized each session. On every write (record CRUD or method), checks the current roles of that user. For a shared session, that's the admin who authorized it.
- Maintains the `org.atgrp.space` index in the members space and refuses direct writes to it.
- Publishes each space's `org.atgrp.policy` as a `com.atproto.space.policy` record.
- Removes a member from a space's writer set when they lose write access (role change, ejection, leaving).
- Keeps moderation history (label writes, ejections).
- Should not let a group lose its last admin.
- After writing an invite, notifies the invitee's PDS with `com.atproto.space.notifyRepoUpdate`.
- Decides who may create groups (out of scope for the spec).
- Can receive a migrating group only if it implements `org.atgrp.policy`.

**Member's PDS**

- Supports standard atproto OAuth, because the group host uses it to authenticate members.
- Supports the baseline space policies. It hosts the member's `org.atgrp.inbox/self` space, created as a memberspace with `publicWrite` and no members, so any group can write and only the user reads.
- Forwards inbox updates to registered apps with `notifySpaceUpdate`.
- Stores the member's `org.atgrp.confirmation` (key `self`) in the group's members space, written from the member's own repo.
- Signs service auth for personal group calls: `requestJoin`, `cancelJoinRequest`, `leaveGroup`, `mod.submitReport`, `mod.submitAppeal`, `mod.querySelfHistory`.
- Is not expected to support `org.atgrp.policy`.

**Apps**: start OAuth for the group, choose per-user or shared sessions, and check a member's roles themselves before acting on a shared session. Not Cirrus's concern, except that the dashboard may become a groups app later.

## Data model (from spec.md, fields not yet read)

| Record / space                  | Lives in                                  | Author     | Key        |
| ------------------------------- | ----------------------------------------- | ---------- | ---------- |
| `org.atgrp.declaration`         | public repo                               | group      | `self`     |
| `org.atgrp.meta` space          | `at:space/<group>/org.atgrp.meta/self`    | —          | —          |
| `org.atgrp.about`               | meta                                      | group      | `self`     |
| `org.atgrp.config` (joinPolicy) | meta                                      | group      | `self`     |
| `org.atgrp.members` space       | `at:space/<group>/org.atgrp.members/self` | —          | —          |
| `org.atgrp.role`                | members                                   | group      | role id    |
| `org.atgrp.membership`          | members                                   | group      | member DID |
| `org.atgrp.confirmation`        | members                                   | **member** | `self`     |
| `org.atgrp.rule`                | members                                   | group      | TID        |
| `org.atgrp.labeler`             | members                                   | group      | `self`     |
| `org.atgrp.space` (index)       | members                                   | host       | TID        |
| `com.atproto.space.policy`      | every space                               | host       | `self`     |
| `com.atproto.label.record`      | the subject's space                       | group      | TID        |
| `org.atgrp.inbox` space         | `at:space/<user>/org.atgrp.inbox/self`    | —          | —          |
| `org.atgrp.invite`              | invitee's inbox                           | group      | TID        |

- Neither meta nor members can be deleted, and neither is indexed.
- Other ("modality") spaces are created with `com.atproto.space.createSpace` carrying an `org.atgrp.policy`. They get an index entry unless `unlisted`.
- `org.atgrp.policy` maps each role to read and write as self, plus the permissions for acting as the group in that space. It also sets `public` and `unlisted`.
- `org.atgrp.role` holds group-wide permissions (`space:*?manage=create`, `rpc:` grants, cross-space `space:*?collection=com.atproto.label.record`) and `canAssign` (`*` = every role, including future ones).
- Role ids are lowercase letters and `-`, 3–64 chars.
- A new group gets two roles. `admin` has every permission and `canAssign: ["*"]`. `member` is the default role: it can read meta and members and write members. The founder holds both.
- Permission sets: `org.atgrp.authManageBasic`, `authManageMembers`, `authModerate`, `authManageAdmin` (sessions acting as the group), and `authParticipate` (a person's own session).
- Group methods: `org.atgrp.listJoinRequests`, `denyJoinRequest`, `mod.querySubjects`, `mod.querySubjectHistory`, `mod.updateSubject`. Personal methods: `org.atgrp.requestJoin`, `cancelJoinRequest`, `leaveGroup`, `mod.submitReport`, `mod.submitAppeal`, `mod.querySelfHistory`.

**First task of phase 1: vendor the lexicons.** Neither research pass read the lexicon JSON, so fields, join-policy values (`open` / `approval` / `invite` per group-host), and error names are unconfirmed. The two group-host docs also disagree on whether some methods are `org.atgrp.*` or `org.atgrp.internal.*`. Vendor `lexicons/org/atgrp/**` the way `space-conformance` vendors the space lexicons, with a manifest naming the commit.

## Roles and authorization rules

From the spec, with group-host's error names where it gives them:

- Roles are additive. Authority is the union of a member's roles, with no deny rules and no hierarchy.
- A session's permission set is an upper bound. On every request the effective permissions are `session scope ∩ current roles of the authorizing member`. Losing a role narrows existing sessions immediately. Refusals:
  - `ScopeMissing`: the session's scope doesn't cover the write.
  - `Forbidden`: the member's roles don't allow it.
- Membership writes: every role added or removed, and every current role of a member being ejected, must be in the writer's `canAssign` union (`NotAssignable`).
- Role and policy writes (escalation guards):
  - The writer may only change grants for roles in their `canAssign` union.
  - An added permission must already be held by the writer, after expanding permission sets (`ScopeNotHeld`).
  - An added space read or write grant must already be the writer's for that space.
  - A role added to a `canAssign` list must be in the writer's own union. Only a writer whose union includes `*` may add `*`.
- At least one member must keep the configure permission (`LastConfigurer`), and a role still assigned can't be deleted (`RoleInUse`).
- Group-host serialises group writes and their checks under a per-group lock and checks a batch against its own earlier writes. In Cirrus that lock is the group's Durable Object: checks and commit run in one DO transaction.

## Architecture for Cirrus

### Where each check lives

Each space DO already runs its policy in-process. `org.atgrp.policy` becomes a fourth policy type beside personalspace, memberspace and managedspace, resolved from the members space's role and membership records:

- **Space read and write as self** (members' own repos writing into group spaces): checked when credentials and delegations are issued and when `notifyRepoUpdate` arrives, the same way the memberspace check works today. Losing write removes the member from the writer set (`removeWriter`, which we have).
- **Writes as the group** (records in the group's own repo for a space): checked in the space DO's write path, against the session's scope and the authorizing member's roles. That requires the authorizing member's DID on every group write, which sessions don't carry today.
- **Role and membership data** lives in the members space DO, which is the single source for role checks across the group's spaces. Another space DO asks it over DO RPC and caches the answer for at most one request: the spec requires current roles, so there's no TTL cache.
- **The `org.atgrp.space` index** is written by the host whenever a space is created or deleted, inside the creating transaction where possible. Direct writes are refused.
- **The published `com.atproto.space.policy`** is written atomically with the policy, as memberspace's published records are today.

### Authentication: members, not an owner

`@getcirrus/oauth-provider` authenticates one owner with a password or passkey. For a group it must authenticate _some member_ through that member's own PDS:

1. The app sends a PAR / authorize request for the group's DID.
2. The provider's authorize UI asks for the member's handle and runs an OAuth client flow against the member's PDS with scope `atproto` (authentication only). It checks that the issuer matches the member's DID document, then revokes the upstream session.
3. The provider looks up the member's roles and narrows each requested scope to them:
   - `atproto` is kept.
   - `repo:` and `space:` scopes are kept if the roles hold them.
   - `identity:` and `account:` scopes are dropped.
   - Permission sets are expanded at approval.
4. Consent screen. The issued grant records `sub = group DID` and `member = approver DID`. A refresh keeps the scope; roles are rechecked on every use, not at refresh.

This needs a pluggable "authenticate the user" step in the provider (owner password today, upstream PDS OAuth for groups) and a `member` claim carried through tokens. A shared application session is the same flow with an admin approving.

The OAuth client half (resolving the member's PDS, PAR, DPoP, client metadata for the host itself) is new code. Cirrus has the server half but has never been an OAuth client. `@atcute/oauth-browser-client` doesn't fit a Worker; check whether an atcute server-side client exists before writing one.

Personal methods (`requestJoin`, `leaveGroup`, reports, appeals) use inbound service auth (the member's PDS signs). The spaces host adapter already verifies foreign service JWTs; reuse that path with `lxm` checks and replay guarding.

### Identity

- **did:plc**, created by the host. The host's key is the only rotation key at genesis. Group-host's model: stewards can add up to 4 recovery `did:key`s ranked _above_ the host key, so they can undo host operations within PLC's 72-hour window. Holding a recovery key grants no role.
- Reuse the PLC client and `If-Match` handling from the rotation-keys work.
- The spec doesn't fix a DID method. did:web would be simpler for phase 1 but can't migrate, and migrating is a spec goal, so phase 1 uses did:plc.
- **Handle**: a domain the operator controls. With one group per deployment, that's the Worker's hostname. With many groups, a label under a wildcard `HANDLE_DOMAIN`, served by a Workers custom domain with a wildcard route.

### Private host state (doesn't migrate)

Join requests, the invite list, the moderation queue and history, OAuth grants and app passwords. These are SQLite tables in the group's DO, outside any repo. The spec says this state is lost when a group moves, and users re-authorize.

### Reset and lifecycle

The same schema-version refusal and `reset` semantics as the Cirrus spaces engine. A group deployment has no person's public repo to protect, but the group's own public repo (declaration, published policies) has to stay consistent with its spaces, so reset clears the space DOs and then re-runs the bootstrap writes rather than wiping the account. `status` and `reset` work while the engine is refusing.

### What came from the standalone space host

The standalone space host (draft, 2026-08-29) was "an org's space authority with no account attached": did:web, no repo or firehose, and an admin API whose only credential was a method-bound service JWT from an allow-listed DID (`SUPERADMIN_DIDS`). It is merged into this plan because a group does the same job, and the spec settles what that plan left open.

Kept:

- The design centre of app developers first, with the bundled UI as an ordinary client of public lexicons. Here that UI is the dashboard (phase 1, step 7).
- Its user stories, rewritten for groups above.
- `managedspace` as the path for dynamic, app-decided membership. A group's spaces can use it as well as `org.atgrp.policy`.
- Reset and lifecycle (above), the CLI mirroring `pds spaces` (phase 1, step 9), and multi-tenancy needing per-space authority and keypair in the engine (phase 2).

Dropped:

- **The admin API and its service-JWT allow-list.** Roles and member-authenticated OAuth replace it. Management actions are record writes into the members and meta spaces, checked against roles, so there is no admin NSID namespace to choose.
- **did:web.** It can't migrate, and moving hosts is a spec goal.
- **"No public repo, no firehose".** A group is an account: it publishes its declaration and policies.
- **The org posting through an admin call.** Members whose roles allow it post as the group through their own session.

## Phasing

### Phase 0 — Cirrus accounts as group members

The smallest step, and useful on its own: people on Cirrus can join group-host groups.

- Live test against a group-host instance (a local `just dev`, or a public one if one exists):
  - sign into the console with a Cirrus account;
  - request to join, be admitted, read and write in a modality space;
  - be invited, leave.
- Inbox space: create `at:space/<did>/org.atgrp.inbox/self` (memberspace, `publicWrite`, no members) on demand, or from `pds spaces` / the dashboard. Confirm foreign groups can write invites into it and that `notifyRepoUpdate` from the group host reaches registered apps as `notifySpaceUpdate`.
- `org.atgrp.confirmation`: a member writes it into the group's members space from their own repo. That's an ordinary foreign-space write, which Cirrus supports; verify it.
- Check that `getServiceAuth` mints service JWTs for `org.atgrp.*` `lxm` values for OAuth sessions holding `org.atgrp.authParticipate`, and that our permission-set resolution handles that set.
- Add any failures to the conformance suite as member-side checks.

_Exit: a Cirrus account goes through the whole join → post → leave cycle with a group on group-host, verified live, and the result is recorded here._

### Phase 1 — one group per deployment

A Cirrus deployment whose account is a group. The group is `env.DID`, so the single-account architecture stays and multi-tenancy is deferred.

1. Vendor the `org.atgrp` lexicons and add them to validation.
2. Group bootstrap (`pds init --group`, or a separate scaffold):
   - create the did:plc, with the deployment's key as rotation key and optional steward recovery keys;
   - create the meta and members spaces under `org.atgrp.policy`;
   - write `about`, `config` (joinPolicy `approval`), the `admin` and `member` roles, the labeler, and the founder's membership;
   - publish policies and the declaration.

   There's no password and no `PASSWORD_HASH`: the founder's DID is the only bootstrap credential.

3. `org.atgrp.policy` in the engine, with role resolution through the members space DO, the escalation guards, the last-configurer guard, writer-set removal on lost write, the host-maintained index and published policies. Tests:
   - every guard, both refusing and allowing;
   - a session that loses its role mid-life;
   - a batch checked against its own earlier writes.
4. Member-authenticated OAuth in `@getcirrus/oauth-provider`: the upstream-PDS authenticator, role-narrowed consent, the `member` claim, per-user and shared sessions. Group writes pass `member` to the space DO.
5. Membership methods: `requestJoin` (open / approval / invite), `listJoinRequests`, `denyJoinRequest`, `cancelJoinRequest`, `leaveGroup` (`LastConfigurer`; revoke credentials, grants and writer status _before_ deleting the membership). Invites:
   - writing an `org.atgrp.invite` into the invitee's inbox as a foreign-space write, then sending `notifyRepoUpdate`;
   - redeeming through `requestJoin`;
   - one invite per person at a time, with expiry.
6. Moderation, minimal: `submitReport`, `submitAppeal`, `querySelfHistory`, `querySubjects`, `querySubjectHistory`, `updateSubject`. The queue is a DO table, and label writes and ejections become queue events. Enforce `!takedown` only for labels in the group's own repo.
7. Dashboard: the existing dashboard signs in through the same member-authenticated flow. Members, roles, join requests, invites, spaces and the moderation queue are clients of the lexicons above, not of a private admin API.
8. Conformance: a groups section in `@getcirrus/space-conformance` (or a sibling package), run in-process against Cirrus and against group-host as the reference, matching the spaces matrix.

9. CLI: `pds group` (or the `pds spaces` commands extended) for create, status, members, roles, export and reset. It signs in as a member like any other client, so there is no separate operator credential.

_Exit:_

- _A group on Cirrus is joined and used by members on Cirrus, on Bluesky's PDS and on another group host's app._
- _It moves to group-host and back (phase 3 covers moving out; at this stage verify moving in)._
- _The conformance section passes against both hosts._

### Phase 2 — many groups per deployment

What group-host does: one deployment hosts many groups, and people create them.

- **Account DO per DID**, not `idFromName("account")`. This is the largest change in the plan: it removes the `env.DID` singleton assumption across the PDS. Route by `Host` header (`<label>.<HANDLE_DOMAIN>`) and by the `did`/`repo` param.
- Per-group signing keys generated at creation and stored in the group's DO. The deployment holds one rotation key for all its groups, as group-host does.
- Space DOs carry a per-space authority and keypair. `getHostConfig()` is per class today, which is enough for one group per deployment but not for many.
- Group creation via OAuth `prompt=create`, gated by founders: operator allow-list, invite codes, or admission tokens from trusted apps (group-host's `FOUNDER_ISSUERS`). Provisioning for listed apps.
- Wildcard handles plus custom-domain handles, relay `requestCrawl` for every group, per-group firehose.
- Rate limits per address, group and person. Workers' rate-limit binding fits group-host's table roughly.

Before starting, decide whether this belongs in `@getcirrus/pds` or a new `@getcirrus/group-host` package that shares the engine and oauth-provider. Cirrus is a self-hosted single-user PDS, and multi-tenancy changes what the PDS package is.

### Phase 3 — moving and recovery

- Moving out and in by the spec's account-migration flow, carrying repos, space repos and policies. Group-host splits this into `migratePrepare` / `migrateExport` / `migrateReceive` / `migrateComplete` / `migrateActivate`. Those methods are `org.atgrp.internal.*`, so match them only if we want to interoperate with group-host's mover rather than the spec's flow.
- Steward recovery keys: add, remove, list, with the host key ranked last. Built on the rotation-keys CLI work.
- Delete: tombstone the DID only when the host key is the only rotation key.

### Phase 4 — later

App passwords for groups, `atproto-proxy` signed as the group, custom label values, an MCP surface, and exporting moderation history.

## Open questions

- **Package boundary** (phase 2): a mode of `@getcirrus/pds`, or a separate `@getcirrus/group-host`?
- **Lexicon details**: join-policy values, error names, and the `org.atgrp.*` vs `org.atgrp.internal.*` split for join/leave methods. Settled by vendoring.
- **`authParticipate`**: it's in the lexicon directory but not in spec.md's permission-set table. Confirm its contents and who requests it.
- **The reference host's console**: is the console flow (`getAuthorization` / `approveAuthorization` / `getGroupAuth`) a de facto protocol apps depend on, or private to group-host? We treat it as private and build the consent UI into the OAuth provider.
- **OAuth client library**: is there an atcute (or other Worker-compatible) server-side OAuth client, or do we write the PAR/DPoP client half ourselves?
- **Upstream changes**: the spec and spaces are both beta. Re-vendor on each spec release and record the commit, as the spaces plan does for each alpha.

## Not read yet

The research for this draft read spec.md and group-host's README, design docs (groups, membership, signing-in, spaces, recovery, moving, moderation, limits), deploying and config docs, and API reference. It did **not** read the lexicon JSON (fields, errors), group-host's MCP and CLI docs, or the group-host source. Part of the API reference was only read as a summary, so its token lifetimes and some method names are unverified. Check these before implementing phase 1.
