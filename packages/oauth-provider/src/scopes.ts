/**
 * Scope parsing and matching, built on @atproto/oauth-scopes.
 *
 * Granular scopes (`repo:`, `rpc:`, `blob:`, `account:`, `identity:`) are
 * parsed structurally. Permission-set includes (`include:NSID?aud=...`) are
 * resolved at authorize-time via an injected {@link PermissionSetResolver}
 * and expanded into concrete granular scopes inline before the auth code is
 * stored — so resource-server checks never need network access.
 */

import type { Nsid as AtcuteNsid } from "@atcute/lexicons/syntax";
import {
	AccountPermission,
	BlobPermission,
	IdentityPermission,
	IncludeScope,
	RepoPermission,
	RpcPermission,
	ScopeMissingError,
	ScopePermissionsTransition,
	ScopesSet,
} from "@atproto/oauth-scopes";
import * as oauthScopes from "@atproto/oauth-scopes";
import type { PermissionSetResolver } from "./permission-sets.js";

export {
	IncludeScope,
	ScopeMissingError,
	ScopePermissionsTransition,
	ScopesSet,
};

/**
 * `SpacePermission` is only present in the `spaces-alpha` builds of
 * `@atproto/oauth-scopes`. Accessed via the namespace so a build without it
 * rejects `space:` scopes outright instead of accepting an approximation.
 */
const SpacePermission = (
	oauthScopes as {
		SpacePermission?: typeof import("@atproto/oauth-scopes").SpacePermission;
	}
).SpacePermission;

export type SpacePermissionType =
	import("@atproto/oauth-scopes").SpacePermission;

/**
 * Resources known to the spec. Used in OAuth metadata advertisement and to
 * decide whether a scope token is structurally a granular permission.
 */
export const GRANULAR_RESOURCES = [
	"repo",
	"rpc",
	"blob",
	"account",
	"identity",
	"space",
] as const;

/**
 * Legacy "transitional" scopes recognized for back-compat.
 *
 * `ScopePermissionsTransition` treats these as broad shims: `transition:generic`
 * covers everything except account perms, `transition:email` adds account:email,
 * `transition:chat.bsky` adds RPC for chat.bsky.
 */
export const TRANSITION_SCOPES = [
	"transition:generic",
	"transition:email",
	"transition:chat.bsky",
] as const;

/**
 * The base scope every atproto OAuth token must carry.
 */
export const ATPROTO_SCOPE = "atproto";

export class ScopeParseError extends Error {
	constructor(
		message: string,
		readonly scope: string,
	) {
		super(message);
		this.name = "ScopeParseError";
	}
}

const STRUCTURAL_PARSERS: Record<
	(typeof GRANULAR_RESOURCES)[number],
	(s: string) => unknown
> = {
	repo: (s) => RepoPermission.fromString(s),
	rpc: (s) => RpcPermission.fromString(s),
	blob: (s) => BlobPermission.fromString(s),
	account: (s) => AccountPermission.fromString(s),
	identity: (s) => IdentityPermission.fromString(s),
	space: (s) => (SpacePermission ? SpacePermission.fromString(s) : null),
};

export interface ParseScopeOptions {
	/**
	 * When true, `include:` scopes are accepted (and structurally validated)
	 * but not expanded — the returned ScopesSet may still contain them.
	 * Use this at authorize-time, then call {@link expandScope} to resolve
	 * the includes before storing.
	 *
	 * When false (default), `include:` scopes throw a ScopeParseError. Use
	 * this on already-expanded scope strings (e.g. when re-validating a
	 * stored token's scope).
	 */
	allowIncludes?: boolean;
	/**
	 * When true, `space:` scopes are accepted (structurally validated with
	 * `SpacePermission`). When false (default), any `space:` scope throws a
	 * ScopeParseError — the host has not enabled atproto spaces.
	 */
	allowSpaceScopes?: boolean;
}

/**
 * Validate a space-separated scope string. Returns the parsed ScopesSet on
 * success.
 */
export function parseScope(
	input: string | undefined | null,
	{ allowIncludes = false, allowSpaceScopes = false }: ParseScopeOptions = {},
): ScopesSet {
	const set = ScopesSet.fromString(input ?? "");

	if (!set.has(ATPROTO_SCOPE)) {
		throw new ScopeParseError(
			`Scope must include "${ATPROTO_SCOPE}"`,
			input ?? "",
		);
	}

	for (const scope of set) {
		if (scope === ATPROTO_SCOPE) continue;
		if ((TRANSITION_SCOPES as readonly string[]).includes(scope)) continue;

		if (scope.startsWith("include:")) {
			if (!IncludeScope.fromString(scope)) {
				throw new ScopeParseError(`Malformed include scope: ${scope}`, scope);
			}
			if (!allowIncludes) {
				throw new ScopeParseError(
					`Permission sets cannot be requested in this context: ${scope}`,
					scope,
				);
			}
			continue;
		}

		const colon = scope.indexOf(":");
		const question = scope.indexOf("?");
		const end =
			colon === -1
				? question
				: question === -1
					? colon
					: Math.min(colon, question);
		const resource = end === -1 ? scope : scope.slice(0, end);
		if (resource === "space" && !allowSpaceScopes) {
			throw new ScopeParseError(
				`Space scopes are not enabled on this server: ${scope}`,
				scope,
			);
		}
		const parser =
			STRUCTURAL_PARSERS[resource as (typeof GRANULAR_RESOURCES)[number]];
		if (!parser) {
			throw new ScopeParseError(`Unknown scope resource: ${scope}`, scope);
		}
		if (!parser(scope)) {
			throw new ScopeParseError(`Malformed scope: ${scope}`, scope);
		}
	}

	return set;
}

/**
 * Expand any `include:` scopes in the input by resolving each NSID against
 * the supplied {@link PermissionSetResolver} and replacing the include with
 * the bundle's concrete granular scopes (per the spec — only `repo:` / `rpc:`
 * inside the include's namespace authority are kept).
 *
 * Returns the rewritten space-separated scope string. Throws a
 * {@link ScopeParseError} when an include cannot be resolved.
 */
export async function expandScope(
	scope: string,
	resolver: PermissionSetResolver | undefined,
): Promise<string> {
	const tokens = scope.split(" ").filter(Boolean);
	const out = new Set<string>();

	for (const token of tokens) {
		if (!token.startsWith("include:")) {
			out.add(token);
			continue;
		}

		if (!resolver) {
			throw new ScopeParseError(
				`Permission sets are not supported: no resolver configured`,
				token,
			);
		}

		const include = IncludeScope.fromString(token);
		if (!include) {
			throw new ScopeParseError(`Malformed include scope: ${token}`, token);
		}

		let permissionSet;
		try {
			permissionSet = await resolver.resolve(
				include.nsid as unknown as AtcuteNsid,
			);
		} catch (err) {
			throw new ScopeParseError(
				`Failed to resolve permission set ${include.nsid}: ${
					err instanceof Error ? err.message : String(err)
				}`,
				token,
			);
		}

		if (!permissionSet) {
			throw new ScopeParseError(
				`Permission set ${include.nsid} is not a permission-set lexicon`,
				token,
			);
		}

		for (const expanded of include.toScopes(permissionSet)) {
			out.add(expanded);
		}
	}

	return Array.from(out).join(" ");
}

/**
 * Parse a scope token as a space permission. Returns null for non-space
 * tokens, malformed space scopes, or builds of `@atproto/oauth-scopes`
 * without `SpacePermission`.
 */
export function parseSpaceScope(token: string): SpacePermissionType | null {
	if (
		token !== "space" &&
		!token.startsWith("space:") &&
		!token.startsWith("space?")
	) {
		return null;
	}
	return SpacePermission ? SpacePermission.fromString(token) : null;
}

export interface FinalizeSpaceScopesOptions {
	/** The authenticated user's DID; replaces `authority=self`. */
	userDid: string;
	/**
	 * Resolve a space type NSID to its lexicon space declaration's
	 * `collections` list, used as the default write collections when the
	 * grant names none. Return null when the NSID is not a space declaration.
	 * When it is absent, the scope is left without default collections. When
	 * it throws or returns null for a grant that names no collections but asks
	 * for writes, {@link finalizeSpaceScopes} throws a ScopeParseError.
	 */
	resolveSpaceCollections?: (nsid: string) => Promise<readonly string[] | null>;
}

/**
 * Rewrite the `space:` tokens of an expanded scope string into their stored
 * form, per the proposal's grant-time requirements:
 *
 * - `authority=self` is resolved to the authenticated user's DID, so a
 *   stored grant never contains `self`.
 * - A grant with no explicit collections inherits the space type
 *   declaration's `collections` as its default write set. If it asks for
 *   writes and the declaration can't be resolved, this throws a
 *   ScopeParseError rather than grant a scope with nothing writable.
 *
 * Call at code-issuance time, after `include:` expansion and before the
 * scope is stored.
 */
export async function finalizeSpaceScopes(
	scope: string,
	{ userDid, resolveSpaceCollections }: FinalizeSpaceScopesOptions,
): Promise<string> {
	const tokens = scope.split(" ").filter(Boolean);
	const out: string[] = [];

	for (const token of tokens) {
		let perm = parseSpaceScope(token);
		if (!perm) {
			out.push(token);
			continue;
		}

		if (perm.isSelfAuthority) {
			perm = perm.withResolvedAuthority(userDid as `did:${string}:${string}`);
		}

		if (
			!perm.hasCollections &&
			perm.spaceType !== "*" &&
			resolveSpaceCollections
		) {
			let collections: readonly string[] | null = null;
			let failure = "not a space type declaration";
			try {
				collections = await resolveSpaceCollections(perm.spaceType);
			} catch (err) {
				failure = err instanceof Error ? err.message : String(err);
			}
			if (collections && collections.length > 0) {
				perm = perm.withDefaultCollections(
					collections as readonly ("*" | `${string}.${string}.${string}`)[],
				);
			} else if (
				!collections &&
				perm.action.some((a) => a !== "read" && a !== "read_self")
			) {
				// Without the declaration's collections the grant would allow no
				// writes at all, which is less than the user consented to and
				// leaves the app signed in but unable to write. A scope asking
				// only to read doesn't need them.
				throw new ScopeParseError(
					`Failed to resolve space type ${perm.spaceType} for its default collections: ${failure}`,
					token,
				);
			}
		}

		out.push(perm.toString());
	}

	return out.join(" ");
}

/**
 * Build a ScopePermissionsTransition for a token's stored scope string.
 *
 * The transitional flavor is the only one we hand out — it inherits all the
 * granular `allows*`/`assert*` methods from ScopePermissions and adds shims
 * so `transition:generic` etc. continue to work for legacy clients.
 */
export function permissionsFor(scope: string): ScopePermissionsTransition {
	return new ScopePermissionsTransition(scope);
}

/**
 * A space operation checked against `space:` grants, in one flat object:
 * the space (`type`, `authority`, `skey`) and either an `action` (with a
 * `collection` for writes) or a `manage` op.
 */
export type SpaceScopeCheck = {
	type: string;
	authority: string;
	skey: string;
} & (
	| { action: "read" | "read_self"; collection?: never; manage?: never }
	| {
			action: "create" | "update" | "delete";
			collection: string;
			manage?: never;
	  }
	| {
			action?: never;
			collection?: never;
			manage: "create" | "update" | "delete";
	  }
);

/**
 * Whether granted permissions allow a space operation. Since the
 * 2026-11-12 alpha, `@atproto/oauth-scopes` takes the space and the
 * operation as separate arguments; this keeps Cirrus's callers on one
 * shape across alpha builds.
 */
export function allowsSpace(
	permissions: ScopePermissionsTransition,
	check: SpaceScopeCheck,
): boolean {
	const { type, authority, skey, ...operation } = check;
	return permissions.allowsSpace(
		{ spaceType: type, authority, skey } as never,
		operation as never,
	);
}

/**
 * A grant broad enough that the consent UI makes the user tick an explicit
 * acknowledgement before Allow works, and the provider refuses to issue a
 * code without it.
 *
 * - `member-spaces`: a `space:` scope with `authority=*`, which reaches
 *   every space the user is a member of, not just the ones they own.
 * - `identity`: `identity:*`, which lets the app sign PLC operations and
 *   change the handle, i.e. take over the account.
 */
export type HighRiskGrant = "member-spaces" | "identity";

/**
 * List the high-risk grants in a requested scope string, in display order.
 * `include:` scopes are not inspected: permission sets only expand to
 * `repo:` and `rpc:` scopes, so they cannot carry either grant.
 */
export function findHighRiskGrants(scope: string): HighRiskGrant[] {
	const found = new Set<HighRiskGrant>();
	for (const token of scope.split(" ")) {
		if (!token) continue;
		const space = parseSpaceScope(token);
		if (space) {
			if (space.authority === "*") found.add("member-spaces");
			continue;
		}
		if (token.startsWith("identity:")) {
			if (IdentityPermission.fromString(token)?.attr === "*") {
				found.add("identity");
			}
		}
	}
	return (["member-spaces", "identity"] as const).filter((g) => found.has(g));
}

/**
 * True when every high-risk grant in `scope` appears in `acknowledged`
 * (the `acknowledge_risk` values the consent form submitted).
 */
export function hasAcknowledgedHighRiskGrants(
	scope: string,
	acknowledged: readonly string[],
): boolean {
	return findHighRiskGrants(scope).every((g) => acknowledged.includes(g));
}
