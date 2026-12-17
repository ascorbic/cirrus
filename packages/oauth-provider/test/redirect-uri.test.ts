import { describe, it, expect, beforeEach } from "vitest";
import { ClientResolver } from "../src/client-resolver.js";
import { ATProtoOAuthProvider } from "../src/provider.js";
import { isRegisteredRedirectUri } from "../src/redirect-uri.js";
import { InMemoryOAuthStorage, type ClientMetadata } from "../src/storage.js";
import {
	createDpopProof,
	generateCodeChallenge,
	generateCodeVerifier,
	generateDpopKeyPair,
} from "./helpers.js";

describe("isRegisteredRedirectUri", () => {
	it.each([
		["https://app.example.com/cb", "https://app.example.com/cb"],
		["com.example.app:/cb", "com.example.app:/cb"],
		["http://127.0.0.1/cb", "http://127.0.0.1/cb"],
		["http://127.0.0.1/cb", "http://127.0.0.1:49152/cb"],
		["http://[::1]/cb", "http://[::1]:49152/cb"],
		["http://127.0.0.1/cb?a=1", "http://127.0.0.1:49152/cb?a=1"],
		["http://127.0.0.1:3000/cb", "http://127.0.0.1:3000/cb"],
	])("registered %s allows %s", (registered, requested) => {
		expect(isRegisteredRedirectUri([registered], requested)).toBe(true);
	});

	it.each([
		// Only loopback hosts get a flexible port
		["https://app.example.com/cb", "https://app.example.com:8443/cb"],
		["http://127.0.0.1.example.com/cb", "http://127.0.0.1.example.com:81/cb"],
		// Everything but the port must still match
		["http://127.0.0.1/cb", "http://127.0.0.1:49152/other"],
		["http://127.0.0.1/cb", "http://127.0.0.1:49152/cb?a=1"],
		["http://127.0.0.1/cb", "http://127.0.0.1:49152/cb#a"],
		["http://127.0.0.1/cb", "https://127.0.0.1:49152/cb"],
		["http://127.0.0.1/cb", "http://[::1]:49152/cb"],
		["http://127.0.0.1/cb", "http://user@127.0.0.1:49152/cb"],
		["http://127.0.0.1/cb", "http://127.0.0.1:49152@evil.example/cb"],
		// A registered port is binding
		["http://127.0.0.1:3000/cb", "http://127.0.0.1:49152/cb"],
		// Malformed values never match
		["http://127.0.0.1/cb", "not a url"],
		["not a url", "http://127.0.0.1:49152/cb"],
	])("registered %s refuses %s", (registered, requested) => {
		expect(isRegisteredRedirectUri([registered], requested)).toBe(false);
	});

	it("checks every registered URI", () => {
		expect(
			isRegisteredRedirectUri(
				["https://app.example.com/cb", "http://127.0.0.1/cb"],
				"http://127.0.0.1:49152/cb",
			),
		).toBe(true);
	});
});

describe("native client with an ephemeral loopback port", () => {
	const issuer = "https://pds.example.com";
	const redirectUri = "http://127.0.0.1:49152/oauth/callback";
	const user = { sub: "did:web:user.example.com", handle: "user.example.com" };
	const client: ClientMetadata = {
		clientId: "https://cli.example.com/client-metadata.json",
		clientName: "Example CLI",
		redirectUris: ["http://127.0.0.1/oauth/callback"],
		tokenEndpointAuthMethod: "none",
		cachedAt: Date.now(),
	};

	let provider: ATProtoOAuthProvider;
	let verifier: string;
	let params: Record<string, string>;

	beforeEach(async () => {
		class StubResolver extends ClientResolver {
			override async resolveClient(): Promise<ClientMetadata> {
				return client;
			}
		}
		provider = new ATProtoOAuthProvider({
			storage: new InMemoryOAuthStorage(),
			issuer,
			clientResolver: new StubResolver(),
			getCurrentUser: async () => user,
			verifyPasskey: async () => user,
		});
		verifier = generateCodeVerifier();
		params = {
			client_id: client.clientId,
			redirect_uri: redirectUri,
			response_type: "code",
			code_challenge: await generateCodeChallenge(verifier),
			code_challenge_method: "S256",
			state: "test-state",
			scope: "atproto",
		};
	});

	async function exchangeCode(code: string, redirect: string) {
		const { privateKey, publicJwk } = await generateDpopKeyPair();
		return provider.handleToken(
			new Request(`${issuer}/oauth/token`, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					DPoP: await createDpopProof(privateKey, publicJwk, {
						htm: "POST",
						htu: `${issuer}/oauth/token`,
					}),
				},
				body: new URLSearchParams({
					grant_type: "authorization_code",
					code,
					client_id: client.clientId,
					redirect_uri: redirect,
					code_verifier: verifier,
				}).toString(),
			}),
		);
	}

	async function authorize(): Promise<URL> {
		const par = await provider.handlePAR(
			new Request(`${issuer}/oauth/par`, {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams(params).toString(),
			}),
		);
		expect(par.status).toBe(201);
		const { request_uri } = (await par.json()) as { request_uri: string };

		const form = new FormData();
		form.set("client_id", client.clientId);
		form.set("request_uri", request_uri);
		form.set("action", "allow");
		const response = await provider.handleAuthorize(
			new Request(`${issuer}/oauth/authorize`, { method: "POST", body: form }),
		);
		expect(response.status).toBe(302);
		return new URL(response.headers.get("Location")!);
	}

	it("completes the flow through PAR, consent and token exchange", async () => {
		const location = await authorize();
		expect(location.origin + location.pathname).toBe(redirectUri);

		const token = await exchangeCode(
			location.searchParams.get("code")!,
			redirectUri,
		);
		expect(token.status).toBe(200);
	});

	it("still binds the code to the port used at authorization", async () => {
		const location = await authorize();

		const token = await exchangeCode(
			location.searchParams.get("code")!,
			"http://127.0.0.1:49153/oauth/callback",
		);
		expect(token.status).toBe(400);
		expect(await token.json()).toMatchObject({ error: "invalid_grant" });
	});

	it("completes passkey authorization", async () => {
		const response = await provider.handlePasskeyAuth(
			new Request(`${issuer}/oauth/passkey-auth`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					response: {},
					challenge: "challenge",
					oauthParams: params,
				}),
			}),
		);
		expect(response.status).toBe(200);
		const { redirectUrl } = (await response.json()) as { redirectUrl: string };
		const location = new URL(redirectUrl);
		expect(location.origin + location.pathname).toBe(redirectUri);
	});
});
