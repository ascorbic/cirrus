/**
 * PAR (Pushed Authorization Requests) handler
 * Implements RFC 9126
 */

import type { OAuthParResponse } from "@atproto/oauth-types";
import type { ClientResolver } from "./client-resolver.js";
import type { PermissionSetResolver } from "./permission-sets.js";
import type { OAuthStorage, PARData } from "./storage.js";
import { randomString } from "./encoding.js";
import { parseRequestBody } from "./provider.js";
import { isRegisteredRedirectUri } from "./redirect-uri.js";
import {
	ATPROTO_SCOPE,
	ScopeParseError,
	expandScope,
	parseScope,
} from "./scopes.js";

export type { OAuthParResponse };

/** PAR request URI prefix per RFC 9126 */
const REQUEST_URI_PREFIX = "urn:ietf:params:oauth:request_uri:";

/**
 * Default PAR expiration in seconds. Bumped to 5 minutes so the record
 * outlives a slow human consent click — we now keep PAR alive across the
 * consent UI render to defeat form-field tampering of the canonical scope.
 */
const DEFAULT_EXPIRES_IN = 5 * 60;

/**
 * OAuth error response
 */
export interface OAuthErrorResponse {
	error: string;
	error_description?: string;
}

/**
 * Generate a unique request URI
 */
function generateRequestUri(): string {
	return REQUEST_URI_PREFIX + randomString(32);
}

/**
 * Required OAuth parameters for authorization request
 */
const REQUIRED_PARAMS = [
	"client_id",
	"redirect_uri",
	"response_type",
	"code_challenge",
	"code_challenge_method",
	"state",
];

/**
 * Handler for Pushed Authorization Requests (PAR)
 */
export class PARHandler {
	private storage: OAuthStorage;
	private clientResolver: ClientResolver;
	private issuer: string;
	private expiresIn: number;
	private permissionSetResolver?: PermissionSetResolver;
	private allowSpaceScopes: boolean;

	/**
	 * Create a PAR handler
	 * @param storage OAuth storage implementation
	 * @param clientResolver Client metadata resolver. Used to validate
	 *   redirect_uri against the registered list at push time per
	 *   RFC 6749 §3.1.2.4.
	 * @param issuer The OAuth issuer URL
	 * @param expiresIn PAR expiration time in seconds (default: 90)
	 * @param permissionSetResolver Resolver for `include:<nsid>` permission
	 *   set scopes. When provided, PAR resolves every requested include
	 *   eagerly and rejects with `invalid_scope` on resolution failure,
	 *   matching the reference oauth-provider. When omitted, `include:`
	 *   scopes are rejected outright at the parse step.
	 */
	constructor(
		storage: OAuthStorage,
		clientResolver: ClientResolver,
		issuer: string,
		expiresIn: number = DEFAULT_EXPIRES_IN,
		permissionSetResolver?: PermissionSetResolver,
		options?: { allowSpaceScopes?: boolean },
	) {
		this.storage = storage;
		this.clientResolver = clientResolver;
		this.issuer = issuer;
		this.expiresIn = expiresIn;
		this.permissionSetResolver = permissionSetResolver;
		this.allowSpaceScopes = options?.allowSpaceScopes ?? false;
	}

	/**
	 * Handle a PAR push request
	 * POST /oauth/par
	 * @param request The HTTP request
	 * @returns Response with request_uri or error
	 */
	async handlePushRequest(request: Request): Promise<Response> {
		let params: Record<string, string>;
		try {
			params = await parseRequestBody(request);
		} catch (e) {
			return this.errorResponse(
				"invalid_request",
				e instanceof Error ? e.message : "Invalid request",
				400,
			);
		}

		const clientId = params.client_id;
		if (!clientId) {
			return this.errorResponse(
				"invalid_request",
				"Missing client_id parameter",
				400,
			);
		}

		for (const param of REQUIRED_PARAMS) {
			if (!params[param]) {
				return this.errorResponse(
					"invalid_request",
					`Missing required parameter: ${param}`,
					400,
				);
			}
		}

		if (params.response_type !== "code") {
			return this.errorResponse(
				"unsupported_response_type",
				"Only response_type=code is supported",
				400,
			);
		}

		if (params.code_challenge_method !== "S256") {
			return this.errorResponse(
				"invalid_request",
				"Only code_challenge_method=S256 is supported",
				400,
			);
		}

		const codeChallenge = params.code_challenge!;
		if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
			return this.errorResponse(
				"invalid_request",
				"Invalid code_challenge format",
				400,
			);
		}

		try {
			new URL(params.redirect_uri!);
		} catch {
			return this.errorResponse("invalid_request", "Invalid redirect_uri", 400);
		}

		// RFC 6749 §3.1.2.4: the AS MUST reject any redirect_uri that wasn't
		// registered in the client metadata. Authorize re-validates, but PAR
		// must also reject here — otherwise a request_uri gets issued for a
		// redirect the client never registered.
		let client;
		try {
			client = await this.clientResolver.resolveClient(clientId);
		} catch (e) {
			return this.errorResponse(
				"invalid_client",
				`Failed to resolve client: ${e instanceof Error ? e.message : String(e)}`,
				400,
			);
		}
		if (!isRegisteredRedirectUri(client.redirectUris, params.redirect_uri!)) {
			return this.errorResponse(
				"invalid_request",
				"redirect_uri is not registered for this client",
				400,
			);
		}

		const scope = params.scope ?? ATPROTO_SCOPE;
		params.scope = scope;
		const allowIncludes = !!this.permissionSetResolver;
		try {
			parseScope(scope, {
				allowIncludes,
				allowSpaceScopes: this.allowSpaceScopes,
			});
			// Eagerly resolve every `include:<nsid>` against the lexicon so a
			// nonexistent permission set fails fast with invalid_scope here
			// rather than dead-ending at the consent UI. Matches reference
			// oauth-provider behaviour (request-manager.ts:297).
			if (allowIncludes && scope.includes("include:")) {
				await expandScope(scope, this.permissionSetResolver);
			}
		} catch (e) {
			if (e instanceof ScopeParseError) {
				return this.errorResponse("invalid_scope", e.message, 400);
			}
			throw e;
		}

		const requestUri = generateRequestUri();
		const expiresAt = Date.now() + this.expiresIn * 1000;

		const parData: PARData = {
			clientId,
			params,
			expiresAt,
		};

		await this.storage.savePAR(requestUri, parData);

		const response: OAuthParResponse = {
			request_uri: requestUri,
			expires_in: this.expiresIn,
		};

		return new Response(JSON.stringify(response), {
			status: 201,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			},
		});
	}

	/**
	 * Retrieve PAR parameters. The default consumes the PAR record
	 * (one-time use); pass `{ consume: false }` to peek without deletion —
	 * useful when the consent UI is rendered first and the actual grant
	 * happens on a subsequent POST that needs the canonical scope.
	 *
	 * @param requestUri The request URI from the authorization request
	 * @param clientId The client_id (for verification)
	 * @param options.consume Whether to delete the PAR after reading (default true)
	 * @returns The stored parameters or null if not found/expired
	 */
	async retrieveParams(
		requestUri: string,
		clientId: string,
		options: { consume?: boolean } = {},
	): Promise<Record<string, string> | null> {
		if (!requestUri.startsWith(REQUEST_URI_PREFIX)) {
			return null;
		}

		const parData = await this.storage.getPAR(requestUri);
		if (!parData) {
			return null;
		}

		if (parData.clientId !== clientId) {
			return null;
		}

		if (options.consume !== false) {
			await this.storage.deletePAR(requestUri);
		}

		return parData.params;
	}

	/**
	 * Check if a request_uri is valid format
	 */
	static isRequestUri(value: string): boolean {
		return value.startsWith(REQUEST_URI_PREFIX);
	}

	/**
	 * Create an OAuth error response
	 */
	private errorResponse(
		error: string,
		description: string,
		status: number = 400,
	): Response {
		const body: OAuthErrorResponse = {
			error,
			error_description: description,
		};
		return new Response(JSON.stringify(body), {
			status,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			},
		});
	}
}
