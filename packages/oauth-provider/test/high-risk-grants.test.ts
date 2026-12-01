import { beforeEach, describe, expect, it } from "vitest";
import { ATProtoOAuthProvider } from "../src/provider.js";
import { InMemoryOAuthStorage, type ClientMetadata } from "../src/storage.js";
import { ClientResolver } from "../src/client-resolver.js";
import {
	findHighRiskGrants,
	hasAcknowledgedHighRiskGrants,
} from "../src/scopes.js";
import { renderConsentUI } from "../src/ui.js";
import { generateCodeChallenge, generateCodeVerifier } from "./helpers.js";

describe("findHighRiskGrants", () => {
	it("flags space scopes with authority=*", () => {
		expect(findHighRiskGrants("atproto space:*?authority=*")).toEqual([
			"member-spaces",
		]);
		expect(
			findHighRiskGrants(
				"atproto space:app.bsky.group?authority=*&action=read",
			),
		).toEqual(["member-spaces"]);
		expect(findHighRiskGrants("atproto space?spaceType=*&authority=*")).toEqual(
			["member-spaces"],
		);
	});

	it("does not flag spaces the user owns or a named authority", () => {
		expect(findHighRiskGrants("atproto space:*")).toEqual([]);
		expect(
			findHighRiskGrants("atproto space:app.bsky.group?authority=did:plc:abc"),
		).toEqual([]);
	});

	it("flags identity:* but not identity:handle", () => {
		expect(findHighRiskGrants("atproto identity:*")).toEqual(["identity"]);
		expect(findHighRiskGrants("atproto identity:handle")).toEqual([]);
	});

	it("returns each grant once, in display order", () => {
		expect(
			findHighRiskGrants(
				"identity:* space:*?authority=* space:app.bsky.group?authority=*",
			),
		).toEqual(["member-spaces", "identity"]);
	});

	it("ignores ordinary scopes", () => {
		expect(
			findHighRiskGrants("atproto transition:generic repo:app.bsky.feed.post"),
		).toEqual([]);
	});

	it("checks acknowledgements against every grant", () => {
		const scope = "atproto identity:* space:*?authority=*";
		expect(hasAcknowledgedHighRiskGrants(scope, [])).toBe(false);
		expect(hasAcknowledgedHighRiskGrants(scope, ["identity"])).toBe(false);
		expect(
			hasAcknowledgedHighRiskGrants(scope, ["identity", "member-spaces"]),
		).toBe(true);
		expect(hasAcknowledgedHighRiskGrants("atproto", [])).toBe(true);
	});
});

describe("renderConsentUI high-risk callouts", () => {
	const client: ClientMetadata = {
		clientId: "did:web:client.example.com",
		clientName: "Test Client",
		redirectUris: ["https://client.example.com/cb"],
	};
	const render = (
		scope: string,
		spaces?: Parameters<typeof renderConsentUI>[0]["spaces"],
	) =>
		renderConsentUI({
			client,
			scope,
			authorizeUrl: "/oauth/authorize",
			state: "s",
			oauthParams: {},
			spaces,
		});

	it("renders a required acknowledgement for every-space access", () => {
		const html = render("atproto space:*?authority=*");
		expect(html).toContain("This app wants every private space you&#039;re in");
		expect(html).toContain(
			'name="acknowledge_risk" value="member-spaces" required',
		);
	});

	it("names the space type when the grant is limited to one", () => {
		const html = render("atproto space:app.bsky.group?authority=*", [
			{ type: "app.bsky.group", authority: "*", name: "Group" },
		]);
		expect(html).toContain(
			"This app wants every private Group space you&#039;re in",
		);
	});

	it("renders a required acknowledgement for identity:*", () => {
		const html = render("atproto identity:*");
		expect(html).toContain("This app wants full control of your identity");
		expect(html).toContain('value="identity" required');
	});

	it("puts Deny in its own form so it skips the required checkbox", () => {
		const html = render("atproto identity:*");
		expect(html).toContain(
			'<button type="submit" form="deny-form" class="btn-deny">Deny</button>',
		);
		const denyForm = html.slice(html.indexOf('<form id="deny-form"'));
		const denyFormBody = denyForm.slice(0, denyForm.indexOf("</form>"));
		expect(denyFormBody).toContain('name="action" value="deny"');
		expect(denyFormBody).not.toContain("acknowledge_risk");
	});

	it("renders no callout for ordinary scopes", () => {
		expect(render("atproto transition:generic")).not.toContain(
			"acknowledge_risk",
		);
	});
});

class MockClientResolver extends ClientResolver {
	private clients = new Map<string, ClientMetadata>();
	registerClient(metadata: ClientMetadata) {
		this.clients.set(metadata.clientId, metadata);
	}
	override async resolveClient(clientId: string): Promise<ClientMetadata> {
		const client = this.clients.get(clientId);
		if (!client) throw new Error(`Client not found: ${clientId}`);
		return client;
	}
}

describe("provider enforcement of high-risk acknowledgements", () => {
	const testUser = {
		sub: "did:web:user.example.com",
		handle: "user.example.com",
	};
	const testClient: ClientMetadata = {
		clientId: "did:web:client.example.com",
		clientName: "Test Client",
		redirectUris: ["https://client.example.com/callback"],
	};
	const scope = "atproto identity:* space:*?authority=*";

	let provider: ATProtoOAuthProvider;
	let challenge: string;

	beforeEach(async () => {
		const clientResolver = new MockClientResolver({});
		clientResolver.registerClient(testClient);
		provider = new ATProtoOAuthProvider({
			storage: new InMemoryOAuthStorage(),
			issuer: "https://pds.example.com",
			dpopRequired: true,
			enablePAR: true,
			spacesEnabled: true,
			clientResolver,
			getCurrentUser: async () => testUser,
			verifyPasskey: async () => testUser,
		});
		challenge = await generateCodeChallenge(generateCodeVerifier());
	});

	async function pushPAR(): Promise<string> {
		const response = await provider.handlePAR(
			new Request("https://pds.example.com/oauth/par", {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					client_id: testClient.clientId,
					redirect_uri: testClient.redirectUris[0]!,
					response_type: "code",
					code_challenge: challenge,
					code_challenge_method: "S256",
					state: "test-state",
					scope,
				}).toString(),
			}),
		);
		expect(response.status).toBe(201);
		return ((await response.json()) as { request_uri: string }).request_uri;
	}

	async function submit(action: string, acks: string[]): Promise<Response> {
		const requestUri = await pushPAR();
		const formData = new FormData();
		formData.set("client_id", testClient.clientId);
		formData.set("request_uri", requestUri);
		formData.set("action", action);
		for (const a of acks) formData.append("acknowledge_risk", a);
		return provider.handleAuthorize(
			new Request("https://pds.example.com/oauth/authorize", {
				method: "POST",
				body: formData,
			}),
		);
	}

	it("refuses to allow without the acknowledgements", async () => {
		const response = await submit("allow", []);
		expect(response.status).toBe(400);
		expect(await response.text()).toContain(
			"Confirm you understand the highlighted permissions",
		);
	});

	it("refuses to allow with only some acknowledgements", async () => {
		const response = await submit("allow", ["identity"]);
		expect(response.status).toBe(400);
	});

	it("issues a code once every grant is acknowledged", async () => {
		const response = await submit("allow", ["identity", "member-spaces"]);
		expect(response.status).toBe(302);
		const location = new URL(response.headers.get("Location")!);
		expect(location.searchParams.has("code")).toBe(true);
	});

	it("lets the user deny without acknowledging", async () => {
		const response = await submit("deny", []);
		expect(response.status).toBe(302);
		const location = new URL(response.headers.get("Location")!);
		expect(location.searchParams.get("error")).toBe("access_denied");
	});

	it("requires the acknowledgements on passkey sign-in too", async () => {
		const passkey = (acknowledgedRisks?: string[]) =>
			provider.handlePasskeyAuth(
				new Request("https://pds.example.com/oauth/passkey-auth", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						response: { id: "x" },
						challenge: "c",
						oauthParams: {
							client_id: testClient.clientId,
							redirect_uri: testClient.redirectUris[0]!,
							state: "test-state",
							code_challenge: challenge,
							scope,
						},
						acknowledgedRisks,
					}),
				}),
			);

		expect((await passkey()).status).toBe(400);
		const ok = await passkey(["identity", "member-spaces"]);
		expect(ok.status).toBe(200);
		expect(
			((await ok.json()) as { redirectUrl?: string }).redirectUrl,
		).toBeDefined();
	});
});

describe("consent re-render after a failed POST", () => {
	it("does not echo the submitted password into the page", async () => {
		const clientResolver = new MockClientResolver({});
		const client: ClientMetadata = {
			clientId: "did:web:client.example.com",
			clientName: "Test Client",
			redirectUris: ["https://client.example.com/callback"],
		};
		clientResolver.registerClient(client);
		const provider = new ATProtoOAuthProvider({
			storage: new InMemoryOAuthStorage(),
			issuer: "https://pds.example.com",
			enablePAR: true,
			clientResolver,
			verifyUser: async () => null,
		});
		const par = await provider.handlePAR(
			new Request("https://pds.example.com/oauth/par", {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					client_id: client.clientId,
					redirect_uri: client.redirectUris[0]!,
					response_type: "code",
					code_challenge: await generateCodeChallenge(generateCodeVerifier()),
					code_challenge_method: "S256",
					state: "s",
				}).toString(),
			}),
		);
		const { request_uri } = (await par.json()) as { request_uri: string };
		const formData = new FormData();
		formData.set("client_id", client.clientId);
		formData.set("request_uri", request_uri);
		formData.set("action", "allow");
		formData.set("password", "hunter2-secret");
		const response = await provider.handleAuthorize(
			new Request("https://pds.example.com/oauth/authorize", {
				method: "POST",
				body: formData,
			}),
		);
		expect(response.status).toBe(401);
		const html = await response.text();
		expect(html).toContain("Invalid password");
		expect(html).not.toContain("hunter2-secret");
		expect(html).not.toContain('type="hidden" name="action" value="allow"');
	});
});

describe("renderConsentUI sign-in layout", () => {
	const client: ClientMetadata = {
		clientId: "did:web:client.example.com",
		clientName: "Test Client",
		redirectUris: ["https://client.example.com/cb"],
	};
	const render = (
		scope: string,
		extra: Partial<Parameters<typeof renderConsentUI>[0]> = {},
	) =>
		renderConsentUI({
			client,
			scope,
			authorizeUrl: "/oauth/authorize",
			state: "s",
			oauthParams: {},
			showLogin: true,
			passkeyAvailable: true,
			passkeyOptions: { challenge: "c" },
			...extra,
		});
	const passkeyButton = (html: string) =>
		html.match(
			/<button type="button" class="btn-allow" id="passkey-btn"[^>]*>/,
		)![0];

	it("orders warnings, then permissions, then actions", () => {
		const html = render("atproto identity:*");
		const warn = html.indexOf('<div class="high-risk"');
		const perms = html.indexOf('<div class="permissions"');
		const passkey = html.indexOf('id="passkey-btn"');
		const password = html.indexOf('name="password"');
		expect(warn).toBeGreaterThan(-1);
		expect(warn).toBeLessThan(perms);
		expect(perms).toBeLessThan(passkey);
		expect(passkey).toBeLessThan(password);
	});

	it("tucks the password behind a disclosure when a passkey is available", () => {
		const html = render("atproto");
		expect(html).toMatch(
			/<details class="password-option">\s*<summary>Use password instead<\/summary>[\s\S]*name="password"[\s\S]*<\/details>/,
		);
	});

	it("shows the password field directly when there is no passkey", () => {
		const html = render("atproto", { passkeyAvailable: false });
		expect(html).not.toContain('<details class="password-option"');
		expect(html).not.toContain("passkey-btn");
		expect(html).toContain('name="password"');
	});

	it("makes password Allow the main form's default button", () => {
		// Enter in the password field clicks the first submit button owned by
		// the main form. Deny is owned by deny-form, so it never qualifies.
		for (const html of [
			render("atproto"),
			render("atproto", { passkeyAvailable: false }),
		]) {
			const main = html.slice(
				html.indexOf('<form method="POST"'),
				html.indexOf("</form>"),
			);
			const owned = [
				...main.matchAll(/<button type="submit"(?![^>]*\bform=)[^>]*>/g),
			];
			expect(owned[0]![0]).toContain('value="allow"');
		}
	});

	it("disables the passkey button and shows a hint until boxes are ticked", () => {
		const html = render("atproto identity:*");
		expect(passkeyButton(html)).toContain(" disabled");
		expect(html).toContain("Tick the box above to continue");
		expect(render("atproto identity:* space:*?authority=*")).toContain(
			"Tick the boxes above to continue",
		);
	});

	it("leaves the passkey button enabled for ordinary scopes", () => {
		const html = render("atproto transition:generic");
		expect(passkeyButton(html)).not.toContain("disabled");
		expect(html).not.toContain("passkey-status hint");
	});

	it("blocks the passkey button when a permission set failed to resolve", () => {
		const html = render("atproto include:com.example.perms", {
			bundles: [{ nsid: "com.example.perms", error: "not found" }],
		});
		expect(passkeyButton(html)).toContain("data-blocked");
	});

	it("labels both sign-in buttons as granting access", () => {
		const html = render("atproto");
		expect(html).toContain(">Allow with passkey<");
		expect(html).toMatch(/value="allow"[^>]*>Sign in and allow</);
		const signedIn = render("atproto", { showLogin: false });
		expect(signedIn).toMatch(/value="allow"[^>]*>Allow</);
	});
});
