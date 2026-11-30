import type { Context } from "hono";
import { hash as bcryptHash } from "bcryptjs";
import type { AccountDurableObject } from "../account-do";
import { disposable } from "../rpc";
import { getHandle } from "./identity";
import { createServiceJwt, getSigningKeypair } from "../service-auth";
import { getProvider } from "../oauth";
import {
	createAccessToken,
	createRefreshToken,
	verifyPassword,
	verifyAccessToken,
	verifyRefreshToken,
	TokenExpiredError,
} from "../session";
import type { AppEnv, AuthedAppEnv } from "../types";

/**
 * Generate an AT Protocol app password in the format xxxx-xxxx-xxxx-xxxx.
 * Uses crypto.getRandomValues for secure randomness.
 */
function generateAppPassword(): string {
	const chars = "abcdefghijklmnopqrstuvwxyz";
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	const groups: string[] = [];
	for (let g = 0; g < 4; g++) {
		let segment = "";
		for (let i = 0; i < 4; i++) {
			segment += chars[bytes[g * 4 + i]! % chars.length];
		}
		groups.push(segment);
	}
	return groups.join("-");
}

/** Check if a string looks like an app password (xxxx-xxxx-xxxx-xxxx). */
function isAppPassword(password: string): boolean {
	return /^[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}$/.test(password);
}

export async function describeServer(c: Context<AppEnv>): Promise<Response> {
	return c.json({
		did: c.env.DID,
		availableUserDomains: [],
		inviteCodeRequired: false,
	});
}

/**
 * Create a new session (login).
 * Accepts either the account password or an app password.
 */
export async function createSession(
	c: Context<AppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	const body = await c.req.json<{
		identifier: string;
		password: string;
	}>();

	const { identifier, password } = body;

	if (!identifier || !password) {
		return c.json(
			{
				error: "InvalidRequest",
				message: "Missing identifier or password",
			},
			400,
		);
	}

	// Check identifier matches handle or DID
	const handle = await getHandle(c.env, accountDO);
	if (identifier !== handle && identifier !== c.env.DID) {
		return c.json(
			{
				error: "AuthenticationRequired",
				message: "Invalid identifier or password",
			},
			401,
		);
	}

	// Try app password first if it matches the format
	let usedAppPassword = false;
	if (isAppPassword(password)) {
		using accountFacet = disposable(accountDO.account());
		const appPasswords = await accountFacet.getAppPasswordHashes();
		let matched = false;
		for (const ap of appPasswords) {
			const valid = await verifyPassword(password, ap.passwordHash);
			if (valid) {
				matched = true;
				break;
			}
		}
		if (!matched) {
			return c.json(
				{
					error: "AuthenticationRequired",
					message: "Invalid identifier or password",
				},
				401,
			);
		}
		usedAppPassword = true;
	} else {
		// Verify account password
		const passwordValid = await verifyPassword(password, c.env.PASSWORD_HASH);
		if (!passwordValid) {
			return c.json(
				{
					error: "AuthenticationRequired",
					message: "Invalid identifier or password",
				},
				401,
			);
		}
	}

	// Create tokens
	const serviceDid = `did:web:${c.env.PDS_HOSTNAME}`;
	const tokenOptions = { appPassword: usedAppPassword };
	const accessJwt = await createAccessToken(
		c.env.JWT_SECRET,
		c.env.DID,
		serviceDid,
		tokenOptions,
	);
	const refreshJwt = await createRefreshToken(
		c.env.JWT_SECRET,
		c.env.DID,
		serviceDid,
		tokenOptions,
	);

	using accountFacet = disposable(accountDO.account());
	const storedEmail = await accountFacet.getEmail();
	const email = storedEmail || c.env.EMAIL;

	return c.json({
		accessJwt,
		refreshJwt,
		handle,
		did: c.env.DID,
		...(email ? { email } : {}),
		emailConfirmed: true,
		active: true,
	});
}

/**
 * Refresh a session
 */
export async function refreshSession(
	c: Context<AppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	const authHeader = c.req.header("Authorization");

	if (!authHeader?.startsWith("Bearer ")) {
		return c.json(
			{
				error: "AuthenticationRequired",
				message: "Refresh token required",
			},
			401,
		);
	}

	const token = authHeader.slice(7);
	const serviceDid = `did:web:${c.env.PDS_HOSTNAME}`;

	try {
		const payload = await verifyRefreshToken(
			token,
			c.env.JWT_SECRET,
			serviceDid,
		);

		// Verify the subject matches our DID
		if (payload.sub !== c.env.DID) {
			return c.json(
				{
					error: "AuthenticationRequired",
					message: "Invalid refresh token",
				},
				401,
			);
		}

		// Create new tokens, preserving the app-password marker.
		const tokenOptions = { appPassword: payload.apf === true };
		const accessJwt = await createAccessToken(
			c.env.JWT_SECRET,
			c.env.DID,
			serviceDid,
			tokenOptions,
		);
		const refreshJwt = await createRefreshToken(
			c.env.JWT_SECRET,
			c.env.DID,
			serviceDid,
			tokenOptions,
		);

		using accountFacet = disposable(accountDO.account());
		const storedEmail = await accountFacet.getEmail();
		const email = storedEmail || c.env.EMAIL;

		return c.json({
			accessJwt,
			refreshJwt,
			handle: await getHandle(c.env, accountDO),
			did: c.env.DID,
			...(email ? { email } : {}),
			emailConfirmed: true,
			active: true,
		});
	} catch (err) {
		// Match official PDS: expired tokens return 'ExpiredToken', other errors return 'InvalidToken'
		if (err instanceof TokenExpiredError) {
			return c.json(
				{
					error: "ExpiredToken",
					message: err.message,
				},
				400,
			);
		}
		return c.json(
			{
				error: "InvalidToken",
				message: err instanceof Error ? err.message : "Invalid refresh token",
			},
			400,
		);
	}
}

/**
 * Get current session info
 */
export async function getSession(
	c: Context<AppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	const authHeader = c.req.header("Authorization");

	if (!authHeader) {
		return c.json(
			{
				error: "AuthenticationRequired",
				message: "Access token required",
			},
			401,
		);
	}

	const buildResponse = async () => {
		using accountFacet = disposable(accountDO.account());
		const storedEmail = await accountFacet.getEmail();
		const email = storedEmail || c.env.EMAIL;
		return c.json({
			handle: await getHandle(c.env, accountDO),
			did: c.env.DID,
			...(email ? { email } : {}),
			emailConfirmed: true,
			active: true,
		});
	};

	// OAuth DPoP-bound access tokens (RFC 9449)
	if (authHeader.startsWith("DPoP ")) {
		using provider = getProvider(c.env);
		const tokenData = await provider.verifyAccessToken(c.req.raw);
		if (!tokenData || tokenData.sub !== c.env.DID) {
			return c.json(
				{
					error: "InvalidToken",
					message: "Invalid access token",
				},
				401,
				{
					"WWW-Authenticate":
						'DPoP error="invalid_token", error_description="Invalid access token"',
				},
			);
		}
		return buildResponse();
	}

	if (!authHeader.startsWith("Bearer ")) {
		return c.json(
			{
				error: "AuthenticationRequired",
				message: "Access token required",
			},
			401,
		);
	}

	const token = authHeader.slice(7);
	const serviceDid = `did:web:${c.env.PDS_HOSTNAME}`;

	if (token === c.env.AUTH_TOKEN) {
		return buildResponse();
	}

	try {
		const payload = await verifyAccessToken(
			token,
			c.env.JWT_SECRET,
			serviceDid,
		);

		if (payload.sub !== c.env.DID) {
			return c.json(
				{
					error: "AuthenticationRequired",
					message: "Invalid access token",
				},
				401,
			);
		}

		return buildResponse();
	} catch (err) {
		// Match official PDS: expired tokens return 400 with 'ExpiredToken'
		// This is required for clients to trigger automatic token refresh
		if (err instanceof TokenExpiredError) {
			return c.json(
				{
					error: "ExpiredToken",
					message: err.message,
				},
				400,
			);
		}
		return c.json(
			{
				error: "InvalidToken",
				message: err instanceof Error ? err.message : "Invalid access token",
			},
			401,
		);
	}
}

/**
 * Delete current session (logout)
 */
export async function deleteSession(c: Context<AppEnv>): Promise<Response> {
	// For a single-user PDS with stateless JWTs, we don't need to do anything
	// The client just needs to delete its stored tokens
	// In a full implementation, we'd revoke the refresh token
	return c.json({});
}

/**
 * Get account status - used for migration checks and progress tracking
 */
export async function checkAccountStatus(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	try {
		// Check if repo exists and get activation state
		using repoFacet = disposable(accountDO.repo());
		const status = await repoFacet.getStatus();
		const active = await repoFacet.getActive();

		// Get counts for migration progress tracking
		const [repoBlocks, indexedRecords, expectedBlobs, importedBlobs] =
			await Promise.all([
				repoFacet.countBlocks(),
				repoFacet.countRecords(),
				repoFacet.countExpectedBlobs(),
				repoFacet.countImportedBlobs(),
			]);

		// Account is considered "activated" if it's currently active OR has content
		const activated = active || indexedRecords > 0;

		return c.json({
			activated,
			active,
			validDid: true,
			repoCommit: status.head,
			repoRev: status.rev,
			repoBlocks,
			indexedRecords,
			privateStateValues: 0,
			expectedBlobs,
			importedBlobs,
		});
	} catch (err) {
		// If repo doesn't exist yet, return empty status
		return c.json({
			activated: false,
			active: false,
			validDid: true,
			repoCommit: null,
			repoRev: null,
			repoBlocks: 0,
			indexedRecords: 0,
			privateStateValues: 0,
			expectedBlobs: 0,
			importedBlobs: 0,
		});
	}
}

/**
 * Get a service auth token for communicating with external services.
 * Used by clients to get JWTs for services like video.bsky.app.
 */
export async function getServiceAuth(
	c: Context<AuthedAppEnv>,
): Promise<Response> {
	const aud = c.req.query("aud");
	const lxm = c.req.query("lxm") || null;

	if (!aud) {
		return c.json(
			{
				error: "InvalidRequest",
				message: "Missing required parameter: aud",
			},
			400,
		);
	}

	// Create service JWT for the requested audience
	const keypair = await getSigningKeypair(c.env.SIGNING_KEY);
	const token = await createServiceJwt({
		iss: c.env.DID,
		aud,
		lxm,
		keypair,
	});

	return c.json({ token });
}

/**
 * Activate account - enables writes and firehose events
 */
export async function activateAccount(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	try {
		using repoFacet = disposable(accountDO.repo());
		await repoFacet.activateAccount();
		return c.json({ success: true });
	} catch (err) {
		return c.json(
			{
				error: "InternalServerError",
				message: err instanceof Error ? err.message : "Unknown error",
			},
			500,
		);
	}
}

/**
 * Deactivate account - disables writes while keeping reads available
 */
export async function deactivateAccount(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	try {
		using repoFacet = disposable(accountDO.repo());
		await repoFacet.deactivateAccount();
		return c.json({ success: true });
	} catch (err) {
		return c.json(
			{
				error: "InternalServerError",
				message: err instanceof Error ? err.message : "Unknown error",
			},
			500,
		);
	}
}

/**
 * Request a token to update the account email.
 * Single-user PDS: no token needed, always returns tokenRequired: false.
 */
export async function requestEmailUpdate(
	c: Context<AuthedAppEnv>,
): Promise<Response> {
	return c.json({ tokenRequired: false });
}

/**
 * Request email confirmation.
 * Single-user PDS: email is always confirmed, nothing to do.
 */
export async function requestEmailConfirmation(
	c: Context<AuthedAppEnv>,
): Promise<Response> {
	return c.json({});
}

/**
 * Update the account email address
 */
export async function updateEmail(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	const body = await c.req.json<{ email: string }>();

	if (!body.email) {
		return c.json(
			{
				error: "InvalidRequest",
				message: "Missing required field: email",
			},
			400,
		);
	}

	using accountFacet = disposable(accountDO.account());
	await accountFacet.setEmail(body.email);
	return c.json({});
}

/**
 * Reset migration state - clears imported repo and blob tracking.
 * Only works on deactivated accounts.
 */
export async function resetMigration(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	try {
		using repoFacet = disposable(accountDO.repo());
		const result = await repoFacet.resetMigration();
		return c.json(result);
	} catch (err) {
		const message = err instanceof Error ? err.message : "Unknown error";

		// Check for specific error types
		if (message.includes("AccountActive")) {
			return c.json(
				{
					error: "AccountActive",
					message:
						"Cannot reset migration on an active account. Deactivate first.",
				},
				400,
			);
		}

		return c.json(
			{
				error: "InternalServerError",
				message,
			},
			500,
		);
	}
}

/**
 * Create an app password.
 * com.atproto.server.createAppPassword
 */
export async function createAppPassword(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	const body = await c.req.json<{ name: string }>();

	if (!body.name || body.name.trim().length === 0) {
		return c.json(
			{
				error: "InvalidRequest",
				message: "Missing required field: name",
			},
			400,
		);
	}

	const name = body.name.trim();

	// Check for duplicate names
	using accountFacet = disposable(accountDO.account());
	const existing = await accountFacet.listAppPasswords();
	if (existing.some((p) => p.name === name)) {
		return c.json(
			{
				error: "DuplicateName",
				message: `App password with name "${name}" already exists`,
			},
			400,
		);
	}

	const password = generateAppPassword();
	const passwordHash = await bcryptHash(password, 10);

	await accountFacet.saveAppPassword(name, passwordHash);

	return c.json({
		name,
		password,
		createdAt: new Date().toISOString(),
	});
}

/**
 * List app passwords (names and dates, never the passwords themselves).
 * com.atproto.server.listAppPasswords
 */
export async function listAppPasswords(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	using accountFacet = disposable(accountDO.account());
	const passwords = await accountFacet.listAppPasswords();
	return c.json({
		passwords: passwords.map((p) => ({
			name: p.name,
			createdAt: p.createdAt,
		})),
	});
}

/**
 * List invite codes for the account.
 * com.atproto.server.getAccountInviteCodes
 *
 * Cirrus is single-user with `inviteCodeRequired: false` in describeServer,
 * so there are no invite codes to list.
 */
export async function getAccountInviteCodes(
	c: Context<AuthedAppEnv>,
): Promise<Response> {
	return c.json({ codes: [] });
}

/**
 * Revoke an app password by name.
 * com.atproto.server.revokeAppPassword
 */
export async function revokeAppPassword(
	c: Context<AuthedAppEnv>,
	accountDO: DurableObjectStub<AccountDurableObject>,
): Promise<Response> {
	const body = await c.req.json<{ name: string }>();

	if (!body.name) {
		return c.json(
			{
				error: "InvalidRequest",
				message: "Missing required field: name",
			},
			400,
		);
	}

	using accountFacet = disposable(accountDO.account());
	const deleted = await accountFacet.deleteAppPassword(body.name);
	if (!deleted) {
		return c.json(
			{
				error: "InvalidRequest",
				message: `App password "${body.name}" not found`,
			},
			400,
		);
	}

	return c.json({});
}
