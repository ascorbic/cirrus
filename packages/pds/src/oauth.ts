/**
 * OAuth 2.1 integration for the PDS
 *
 * Connects the @getcirrus/oauth-provider package with the PDS
 * by providing storage through Durable Objects and user authentication
 * through the existing session system.
 */

import { Hono } from "hono";
import { waitUntil } from "cloudflare:workers";
import {
	ATProtoOAuthProvider,
	createAtcutePermissionSetResolver,
} from "@getcirrus/oauth-provider";
import type {
	OAuthStorage,
	LexiconPermissionSet,
	LexiconSpace,
	PermissionSetResolver,
} from "@getcirrus/oauth-provider";
import {
	CompositeDidDocumentResolver,
	PlcDidDocumentResolver,
	WebDidDocumentResolver,
} from "@atcute/identity-resolver";
import { compare } from "bcryptjs";
import type { PDSEnv } from "./types";
import type { AccountDurableObject } from "./account-do";
import type { CachedLexicon } from "./oauth-storage";
import { getHandle } from "./xrpc/identity";
import {
	getAuthenticationOptions,
	verifyPasskeyAuthentication,
	type AuthenticationResponseJSON,
} from "./passkey";

/**
 * Build a network-backed permission-set resolver. Constructed once per
 * isolate; `@atcute/lexicon-resolver` is stateless beyond the cache it
 * doesn't have, so it's safe to share.
 */
let networkPermissionSetResolver: PermissionSetResolver | undefined;
function getNetworkPermissionSetResolver(): PermissionSetResolver {
	if (!networkPermissionSetResolver) {
		networkPermissionSetResolver = createAtcutePermissionSetResolver({
			dohUrl: "https://mozilla.cloudflare-dns.com/dns-query",
			didDocumentResolver: new CompositeDidDocumentResolver({
				methods: {
					plc: new PlcDidDocumentResolver({
						apiUrl: "https://plc.directory",
					}),
					web: new WebDidDocumentResolver({}),
				},
			}),
		});
	}
	return networkPermissionSetResolver;
}

/**
 * In-flight network lookups, keyed by `${kind}:${nsid}`, so concurrent stale
 * hits coalesce into a single fetch.
 *
 * Note: cirrus PDS is single-tenant per Worker isolate (one account DID
 * per deployment), so a key without the DID is correct — every resolver
 * call within an isolate targets the same `accountDO` and the subsequent
 * save writes to the right cache. If cirrus ever becomes multi-tenant, this
 * map needs the DID in its key or each observer needs to fan out their own
 * save.
 */
const inflightRefresh = new Map<string, Promise<unknown>>();

/**
 * Look a lexicon up through the account's cache with stale-while-revalidate
 * semantics from the atproto permission spec (24h soft / 90d hard):
 *
 * - fresh: answered from the cache.
 * - stale: answered from the cache at once, and refreshed with the Workers
 *   global `waitUntil` so the refresh outlives the request. A failed
 *   refresh is dropped and the entry kept; the next lookup retries.
 * - missing or past the hard expiry: fetched, and a failure throws.
 *
 * Only lexicons of the kind asked for are stored. A fetch that resolves but
 * finds another kind (`null`) is an answer from the lexicon's publisher, not
 * an outage: it is not cached, and it evicts any entry cached before, so
 * the next lookup sees `null` too instead of a stale entry for 90 days.
 */
function cachedLookup<T>(
	key: string,
	cache: {
		get(): Promise<CachedLexicon<T> | null>;
		save(lexicon: T): Promise<void>;
		delete(): Promise<void>;
	},
	fetchLexicon: () => Promise<T | null>,
): Promise<T | null> {
	const fetchAndStore = (): Promise<T | null> => {
		const existing = inflightRefresh.get(key);
		if (existing) return existing as Promise<T | null>;
		const p = (async () => {
			try {
				const fresh = await fetchLexicon();
				if (fresh) await cache.save(fresh);
				else await cache.delete();
				return fresh;
			} finally {
				inflightRefresh.delete(key);
			}
		})();
		inflightRefresh.set(key, p);
		return p;
	};
	return (async () => {
		const cached = await cache.get();
		if (cached && !cached.stale) return cached.lexicon;
		if (cached?.stale) {
			waitUntil(
				fetchAndStore().catch(() => {
					// stale-while-revalidate: drop refresh errors silently;
					// next request will retry.
				}),
			);
			return cached.lexicon;
		}
		return fetchAndStore();
	})();
}

/**
 * Wrap the network-backed resolver in the account DO's SQLite cache (see
 * {@link cachedLookup}), for permission sets and space type declarations
 * alike. Caching declarations means a lexicon host outage only blocks
 * space types this account hasn't fetched in 90 days, and the consent page
 * and the grant read the same entry.
 */
export function createCachedPermissionSetResolver(
	accountDO: DurableObjectStub<AccountDurableObject>,
	network: PermissionSetResolver = getNetworkPermissionSetResolver(),
): PermissionSetResolver {
	const store = () => accountDO.authStore();
	const resolveSpaceDeclaration =
		network.resolveSpaceDeclaration?.bind(network);
	return {
		resolve: (nsid) =>
			cachedLookup<LexiconPermissionSet>(
				`permission-set:${nsid}`,
				{
					get: () => store().getPermissionSet(nsid),
					save: (set) => store().savePermissionSet(nsid, set),
					delete: () => store().deletePermissionSet(nsid),
				},
				() => network.resolve(nsid),
			),
		resolveSpaceDeclaration: resolveSpaceDeclaration
			? (nsid) =>
					cachedLookup<LexiconSpace>(
						`space:${nsid}`,
						{
							get: () => store().getSpaceDeclaration(nsid),
							save: (declaration) =>
								store().saveSpaceDeclaration(nsid, declaration),
							delete: () => store().deleteSpaceDeclaration(nsid),
						},
						() => resolveSpaceDeclaration(nsid),
					)
			: undefined,
	};
}

/**
 * Get the OAuth provider for the given environment
 * Exported for use in auth middleware for token verification
 */
export function getProvider(env: PDSEnv): ATProtoOAuthProvider {
	const accountDO = getAccountDO(env);
	// Pipelined stub: methods called on it are sent together with the
	// authStore() call, so handing it out synchronously costs no extra
	// round trip.
	const storage: OAuthStorage = accountDO.authStore();
	const issuer = `https://${env.PDS_HOSTNAME}`;

	return new ATProtoOAuthProvider({
		storage,
		issuer,
		dpopRequired: true,
		enablePAR: true,
		// Password verification for authorization
		verifyUser: async (password: string) => {
			const valid = await compare(password, env.PASSWORD_HASH);
			if (!valid) return null;
			return {
				sub: env.DID,
				handle: await getHandle(env, accountDO),
			};
		},
		// Passkey authentication options
		getPasskeyOptions: async (): Promise<Record<string, unknown> | null> => {
			const options = await getAuthenticationOptions(
				accountDO,
				env.PDS_HOSTNAME,
			);
			return options as Record<string, unknown> | null;
		},
		// Passkey verification
		verifyPasskey: async (response, challenge: string) => {
			const result = await verifyPasskeyAuthentication(
				accountDO,
				env.PDS_HOSTNAME,
				response as AuthenticationResponseJSON,
				challenge,
			);
			if (!result.success) return null;
			return {
				sub: env.DID,
				handle: await getHandle(env, accountDO),
			};
		},
		// DO-SQLite-cached resolver for `include:` permission sets and
		// `space:` type declarations.
		permissionSetResolver: createCachedPermissionSetResolver(accountDO),
		// space: scopes parse and grant only when the spaces alpha is on.
		spacesEnabled: env.SPACES_ENABLED === "true",
	});
}

// Module-level reference to getAccountDO for the exported getProvider function
let getAccountDO: (env: PDSEnv) => DurableObjectStub<AccountDurableObject>;

/**
 * Create OAuth routes for the PDS
 *
 * This creates a Hono sub-app with all OAuth endpoints:
 * - GET /.well-known/oauth-authorization-server - Server metadata
 * - GET /oauth/authorize - Authorization endpoint
 * - POST /oauth/authorize - Handle authorization consent
 * - POST /oauth/token - Token endpoint
 * - POST /oauth/par - Pushed Authorization Request
 *
 * @param accountDOGetter Function to get the account DO stub
 */
export function createOAuthApp(
	accountDOGetter: (env: PDSEnv) => DurableObjectStub<AccountDurableObject>,
) {
	// Store reference for the exported getProvider function
	getAccountDO = accountDOGetter;

	const oauth = new Hono<{ Bindings: PDSEnv }>();

	// OAuth server metadata
	oauth.get("/.well-known/oauth-authorization-server", (c) => {
		const provider = getProvider(c.env);
		return provider.handleMetadata();
	});

	// JWKS endpoint (empty — Cirrus signs tokens with HS256)
	oauth.get("/oauth/jwks", (c) => {
		const provider = getProvider(c.env);
		return provider.handleJwks();
	});

	// Protected resource metadata (for token introspection discovery)
	oauth.get("/.well-known/oauth-protected-resource", (c) => {
		const issuer = `https://${c.env.PDS_HOSTNAME}`;
		return c.json({
			resource: issuer,
			authorization_servers: [issuer],
			scopes_supported: [
				"atproto",
				"transition:generic",
				"transition:chat.bsky",
			],
		});
	});

	// Authorization endpoint
	oauth.get("/oauth/authorize", async (c) => {
		// Messaging platform link preview bots pre-fetch URLs shared in DMs and
		// channels, which consumes the one-time PAR request URI before the user
		// can open it. Return a minimal HTML page for known preview bots instead
		// of processing the OAuth request. Only specific messaging platforms are
		// matched — generic crawlers and spiders should consume the token since
		// an unknown bot hitting an OAuth URL is legitimately suspicious.
		const ua = c.req.header("User-Agent") ?? "";
		if (
			/TelegramBot|Slackbot|Discordbot|Twitterbot|facebookexternalhit|WhatsApp/i.test(
				ua,
			)
		) {
			return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Cirrus Authorization</title>
	<meta name="description" content="Cirrus PDS authorization page. Open this link in your browser to continue.">
	<meta property="og:title" content="Cirrus Authorization">
	<meta property="og:description" content="Open this link in your browser to continue.">
</head>
<body>
	<p>Open this link in your browser to continue.</p>
</body>
</html>`);
		}
		const provider = getProvider(c.env);
		return provider.handleAuthorize(c.req.raw);
	});

	oauth.post("/oauth/authorize", async (c) => {
		const provider = getProvider(c.env);
		return provider.handleAuthorize(c.req.raw);
	});

	// Passkey authentication endpoint
	oauth.post("/oauth/passkey-auth", async (c) => {
		const provider = getProvider(c.env);
		return provider.handlePasskeyAuth(c.req.raw);
	});

	// Token endpoint
	oauth.post("/oauth/token", async (c) => {
		const provider = getProvider(c.env);
		return provider.handleToken(c.req.raw);
	});

	// Pushed Authorization Request endpoint
	oauth.post("/oauth/par", async (c) => {
		const provider = getProvider(c.env);
		return provider.handlePAR(c.req.raw);
	});

	// UserInfo endpoint (OpenID Connect)
	// Returns user claims for the authenticated user
	oauth.get("/oauth/userinfo", async (c) => {
		const provider = getProvider(c.env);
		const tokenData = await provider.verifyAccessToken(c.req.raw);

		if (!tokenData) {
			return c.json(
				{
					error: "invalid_token",
					error_description: "Invalid or expired token",
				},
				401,
			);
		}

		// Return OpenID Connect userinfo response
		// sub is required, we also include preferred_username (handle)
		return c.json({
			sub: tokenData.sub,
			preferred_username: await getHandle(c.env, getAccountDO(c.env)),
		});
	});

	// Token revocation endpoint
	oauth.post("/oauth/revoke", async (c) => {
		// Parse the token from the request
		// RFC 7009 requires application/x-www-form-urlencoded, we also accept JSON
		const contentType = c.req.header("Content-Type") ?? "";
		let token: string | undefined;

		try {
			if (contentType.includes("application/json")) {
				const json = await c.req.json();
				token = json.token;
			} else if (contentType.includes("application/x-www-form-urlencoded")) {
				const body = await c.req.text();
				const params = Object.fromEntries(new URLSearchParams(body).entries());
				token = params.token;
			} else if (!contentType) {
				// No Content-Type: treat as empty body (no token)
				token = undefined;
			} else {
				return c.json(
					{
						error: "invalid_request",
						error_description:
							"Content-Type must be application/x-www-form-urlencoded (per RFC 7009) or application/json",
					},
					400,
				);
			}
		} catch {
			return c.json(
				{
					error: "invalid_request",
					error_description: "Failed to parse request body",
				},
				400,
			);
		}

		if (!token) {
			// Per RFC 7009, return 200 even if no token provided
			return c.json({});
		}

		// Try to revoke the token (RFC 7009 accepts both access and refresh tokens)
		const accountDO = getAccountDO(c.env);

		// First try as access token
		await accountDO.authStore().revokeToken(token);

		// Also check if it's a refresh token and revoke the associated access token
		const tokenData = await accountDO.authStore().getTokenByRefresh(token);
		if (tokenData) {
			await accountDO.authStore().revokeToken(tokenData.accessToken);
		}

		// Always return success (per RFC 7009)
		return c.json({});
	});

	return oauth;
}
