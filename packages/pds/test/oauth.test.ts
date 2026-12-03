import { afterEach, describe, it, expect, vi } from "vitest";
import {
	ATProtoOAuthProvider,
	type ClientResolver,
	type LexiconSpace,
	type PermissionSetResolver,
} from "@getcirrus/oauth-provider";
import { env, runInDurableObject, worker } from "./helpers";
import type { AccountDurableObject } from "../src/account-do";
import { createCachedPermissionSetResolver } from "../src/oauth";

describe("OAuth 2.1 Endpoints", () => {
	describe("Server Metadata", () => {
		it("should return OAuth authorization server metadata", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/.well-known/oauth-authorization-server"),
				env,
			);
			expect(response.status).toBe(200);
			expect(response.headers.get("Content-Type")).toContain(
				"application/json",
			);

			const metadata = await response.json();
			expect(metadata).toMatchObject({
				issuer: `https://${env.PDS_HOSTNAME}`,
				authorization_endpoint: expect.stringContaining("/oauth/authorize"),
				token_endpoint: expect.stringContaining("/oauth/token"),
				response_types_supported: ["code"],
				grant_types_supported: expect.arrayContaining([
					"authorization_code",
					"refresh_token",
				]),
				code_challenge_methods_supported: ["S256"],
				scopes_supported: expect.arrayContaining(["atproto"]),
			});
		});

		it("should include PAR endpoint in metadata", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/.well-known/oauth-authorization-server"),
				env,
			);
			const metadata = await response.json();
			expect(metadata.pushed_authorization_request_endpoint).toContain(
				"/oauth/par",
			);
		});

		it("should advertise jwks_uri pointing at /oauth/jwks", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/.well-known/oauth-authorization-server"),
				env,
			);
			const metadata = await response.json();
			expect(metadata.jwks_uri).toBe(`https://${env.PDS_HOSTNAME}/oauth/jwks`);
		});

		it("should serve an empty JWKS at the advertised URL", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/jwks"),
				env,
			);
			expect(response.status).toBe(200);
			expect(response.headers.get("Content-Type")).toContain(
				"application/json",
			);

			const jwks = await response.json();
			expect(jwks).toEqual({ keys: [] });
		});

		it("should return protected resource metadata", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/.well-known/oauth-protected-resource"),
				env,
			);
			expect(response.status).toBe(200);

			const metadata = await response.json();
			expect(metadata).toMatchObject({
				resource: `https://${env.PDS_HOSTNAME}`,
				authorization_servers: [`https://${env.PDS_HOSTNAME}`],
				scopes_supported: expect.arrayContaining(["atproto"]),
			});
		});
	});

	describe("Authorization Endpoint", () => {
		it("should require client_id parameter", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/authorize?response_type=code"),
				env,
			);
			expect(response.status).toBe(400);
		});

		it("should require redirect_uri parameter", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/oauth/authorize?response_type=code&client_id=did:web:test.example",
				),
				env,
			);
			expect(response.status).toBe(400);
		});

		it("should require code_challenge for PKCE", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/oauth/authorize?response_type=code&client_id=did:web:test.example&redirect_uri=http://localhost/callback&state=test123",
				),
				env,
			);
			expect(response.status).toBe(400);
		});
	});

	describe("Token Endpoint", () => {
		it("should accept JSON body", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/token", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({ grant_type: "authorization_code" }),
				}),
				env,
			);
			// Should fail for missing params, not content type
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data.error).toBe("invalid_request");
			expect(data.error_description).toContain("code");
		});

		it("should reject unsupported grant types", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/token", {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: "grant_type=password",
				}),
				env,
			);
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data.error).toBe("unsupported_grant_type");
		});

		it("should require code for authorization_code grant", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/token", {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: "grant_type=authorization_code",
				}),
				env,
			);
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data.error).toBe("invalid_request");
			expect(data.error_description).toContain("code");
		});

		it("should require refresh_token for refresh grant", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/token", {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: "grant_type=refresh_token",
				}),
				env,
			);
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data.error).toBe("invalid_request");
			expect(data.error_description).toContain("refresh_token");
		});
	});

	describe("PAR Endpoint", () => {
		it("should accept JSON body", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/par", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({ client_id: "did:web:test" }),
				}),
				env,
			);
			// Should fail for missing params, not content type
			expect(response.status).toBe(400);
			const data = await response.json();
			expect(data.error).toBe("invalid_request");
			expect(data.error_description).toContain("redirect_uri");
		});

		it("should require client_id", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/par", {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: "response_type=code",
				}),
				env,
			);
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data.error).toBe("invalid_request");
		});
	});

	describe("Token Revocation", () => {
		it("should return success even for unknown tokens (RFC 7009)", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/revoke", {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: "token=nonexistent-token",
				}),
				env,
			);
			// RFC 7009 says to return 200 even if token doesn't exist
			expect(response.status).toBe(200);
		});

		it("should return success for empty token", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/oauth/revoke", {
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: "",
				}),
				env,
			);
			expect(response.status).toBe(200);
		});
	});

	describe("Permission Set Cache", () => {
		afterEach(() => {
			vi.useRealTimers();
		});

		const fakeSet = {
			type: "permission-set" as const,
			title: "Basic",
			permissions: [
				{
					type: "permission" as const,
					resource: "repo",
					collection: ["com.example.post"],
				},
			],
		};

		it("round-trips a saved permission set", async () => {
			const id = env.ACCOUNT.newUniqueId();
			const stub = env.ACCOUNT.get(id);
			await runInDurableObject(stub, async (instance: AccountDurableObject) => {
				await (
					await instance.authStore()
				).savePermissionSet("com.example.basic", fakeSet);
				const cached = await (
					await instance.authStore()
				).getPermissionSet("com.example.basic");
				expect(cached).not.toBeNull();
				expect(cached!.lexicon.title).toBe("Basic");
				expect(cached!.stale).toBe(false);
			});
		});

		it("marks the entry stale after the 24h soft-expiry", async () => {
			const id = env.ACCOUNT.newUniqueId();
			const stub = env.ACCOUNT.get(id);
			vi.useFakeTimers();
			vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
			await runInDurableObject(stub, async (instance: AccountDurableObject) => {
				await (
					await instance.authStore()
				).savePermissionSet("com.example.basic", fakeSet);
				vi.setSystemTime(new Date("2026-01-02T01:00:00Z"));
				const cached = await (
					await instance.authStore()
				).getPermissionSet("com.example.basic");
				expect(cached).not.toBeNull();
				expect(cached!.stale).toBe(true);
			});
		});

		it("drops the entry once past the 90-day hard-expiry", async () => {
			const id = env.ACCOUNT.newUniqueId();
			const stub = env.ACCOUNT.get(id);
			vi.useFakeTimers();
			vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
			await runInDurableObject(stub, async (instance: AccountDurableObject) => {
				await (
					await instance.authStore()
				).savePermissionSet("com.example.basic", fakeSet);
				vi.setSystemTime(new Date("2026-04-15T00:00:00Z"));
				const cached = await (
					await instance.authStore()
				).getPermissionSet("com.example.basic");
				expect(cached).toBeNull();
			});
		});
	});

	describe("Space Declaration Cache", () => {
		afterEach(() => {
			vi.useRealTimers();
		});

		const NSID = "com.example.box";
		const box: LexiconSpace = {
			type: "space",
			title: "Box",
			collections: ["com.example.box.item"],
		};

		/**
		 * Stands in for the lexicon host behind the network resolver. Tests
		 * swap `answer` to change the published declaration or take the host
		 * down; `lookups` records every lookup that reached it.
		 */
		function lexiconHost() {
			const host = {
				answer: async (): Promise<LexiconSpace | null> => box,
				lookups: [] as string[],
				resolver: {
					resolve: async () => null,
					resolveSpaceDeclaration: async (nsid: string) => {
						host.lookups.push(nsid);
						return await host.answer();
					},
				} as PermissionSetResolver,
			};
			return host;
		}

		const hostDown = async (): Promise<never> => {
			throw new Error("lexicon host unreachable");
		};

		function newAccount() {
			return env.ACCOUNT.get(env.ACCOUNT.newUniqueId());
		}

		it("does not fetch a declaration again inside the 24h fresh window", async () => {
			const host = lexiconHost();
			const resolver = createCachedPermissionSetResolver(
				newAccount(),
				host.resolver,
			);
			expect(await resolver.resolveSpaceDeclaration!(NSID)).toEqual(box);
			expect(await resolver.resolveSpaceDeclaration!(NSID)).toEqual(box);
			expect(host.lookups).toEqual([NSID]);
		});

		it("serves a stale declaration at once and revalidates it in the background", async () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
			const account = newAccount();
			const host = lexiconHost();
			const resolver = createCachedPermissionSetResolver(
				account,
				host.resolver,
			);
			await resolver.resolveSpaceDeclaration!(NSID);

			const renamed: LexiconSpace = { ...box, title: "Crate" };
			host.answer = async () => renamed;
			vi.setSystemTime(new Date("2026-01-02T01:00:00Z"));
			expect(await resolver.resolveSpaceDeclaration!(NSID)).toEqual(box);
			await vi.waitFor(async () => {
				const cached = await account.authStore().getSpaceDeclaration(NSID);
				expect(cached?.lexicon).toEqual(renamed);
			});
			expect(await resolver.resolveSpaceDeclaration!(NSID)).toEqual(renamed);
			expect(host.lookups).toHaveLength(2);
		});

		it("fetches a declaration again once past the 90-day hard expiry", async () => {
			// An outage only falls back to the cache within 90 days; after that
			// the type counts as unseen.
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
			const host = lexiconHost();
			const resolver = createCachedPermissionSetResolver(
				newAccount(),
				host.resolver,
			);
			await resolver.resolveSpaceDeclaration!(NSID);
			host.answer = hostDown;
			vi.setSystemTime(new Date("2026-04-15T00:00:00Z"));
			await expect(resolver.resolveSpaceDeclaration!(NSID)).rejects.toThrow(
				/unreachable/,
			);
		});

		describe("signing in", () => {
			const client = {
				clientId: "https://app.example/client-metadata.json",
				clientName: "Box App",
				redirectUris: ["https://app.example/callback"],
			};

			function oauthParams(type: string) {
				return {
					client_id: client.clientId,
					redirect_uri: client.redirectUris[0]!,
					response_type: "code",
					code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
					code_challenge_method: "S256",
					state: "state",
					scope: `atproto space:${type}?skey=self&action=read&action=create`,
				};
			}

			/** The fields the consent page's Allow form would submit. */
			function allowForm(page: string): FormData {
				const form = page.slice(
					page.indexOf('<form method="POST"'),
					page.indexOf("</form>"),
				);
				const unescape = (s: string) =>
					s
						.replace(/&quot;/g, '"')
						.replace(/&#039;/g, "'")
						.replace(/&lt;/g, "<")
						.replace(/&gt;/g, ">")
						.replace(/&amp;/g, "&");
				const data = new FormData();
				for (const [, name, value] of form.matchAll(
					/<input type="hidden" name="([^"]*)" value="([^"]*)"/g,
				)) {
					data.set(unescape(name!), unescape(value!));
				}
				data.set("action", "allow");
				return data;
			}

			/**
			 * The provider as the PDS builds it, over this account's cache and
			 * the stand-in lexicon host, with the account owner signed in.
			 */
			function signIn(
				account: DurableObjectStub<AccountDurableObject>,
				host: ReturnType<typeof lexiconHost>,
			) {
				const provider = new ATProtoOAuthProvider({
					storage: account.authStore(),
					issuer: `https://${env.PDS_HOSTNAME}`,
					enablePAR: true,
					clientResolver: {
						resolveClient: async () => client,
					} as unknown as ClientResolver,
					getCurrentUser: async () => ({ sub: env.DID, handle: "alice.test" }),
					permissionSetResolver: createCachedPermissionSetResolver(
						account,
						host.resolver,
					),
					spacesEnabled: true,
				});
				const url = `https://${env.PDS_HOSTNAME}/oauth/authorize`;
				return {
					/** Push the app's request, then render the consent page for it. */
					async consent(type = NSID): Promise<string> {
						const par = await provider.handlePAR(
							new Request(`https://${env.PDS_HOSTNAME}/oauth/par`, {
								method: "POST",
								headers: {
									"Content-Type": "application/x-www-form-urlencoded",
								},
								body: new URLSearchParams(oauthParams(type)),
							}),
						);
						const { request_uri } = (await par.json()) as {
							request_uri: string;
						};
						const query = new URLSearchParams({
							client_id: client.clientId,
							request_uri,
						});
						const res = await provider.handleAuthorize(
							new Request(`${url}?${query}`),
						);
						expect(res.status).toBe(200);
						return res.text();
					},
					allow(page: string): Promise<Response> {
						return provider.handleAuthorize(
							new Request(url, { method: "POST", body: allowForm(page) }),
						);
					},
				};
			}

			/** The scope stored for the code a successful sign-in redirected with. */
			async function grantedScope(
				account: DurableObjectStub<AccountDurableObject>,
				res: Response,
			): Promise<string> {
				expect(res.status).toBe(302);
				const location = new URL(res.headers.get("Location")!);
				expect(location.searchParams.get("error")).toBeNull();
				const code = location.searchParams.get("code")!;
				const data = await account.authStore().getAuthCode(code);
				return data!.scope;
			}

			function refusal(res: Response) {
				expect(res.status).toBe(302);
				const location = new URL(res.headers.get("Location")!);
				expect(location.searchParams.get("code")).toBeNull();
				return {
					error: location.searchParams.get("error"),
					description: location.searchParams.get("error_description"),
				};
			}

			it("grants a type seen before while its lexicon host is down, and refuses one never seen", async () => {
				vi.useFakeTimers({ toFake: ["Date"] });
				vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
				const account = newAccount();
				const host = lexiconHost();
				const flow = signIn(account, host);
				await grantedScope(account, await flow.allow(await flow.consent()));

				// Down for days: the cached declaration is stale but still
				// answers for both the consent page and the grant.
				host.answer = hostDown;
				vi.setSystemTime(new Date("2026-01-05T00:00:00Z"));
				const page = await flow.consent();
				expect(page).toContain("&quot;Box&quot; spaces");
				expect(page).not.toContain("could not resolve");
				expect(await grantedScope(account, await flow.allow(page))).toContain(
					"collection=com.example.box.item",
				);

				const unseen = refusal(
					await flow.allow(await flow.consent("com.example.crate")),
				);
				expect(unseen.error).toBe("invalid_scope");
				expect(unseen.description).toMatch(/com\.example\.crate.*unreachable/);
			});

			it("refuses a type whose lexicon is not a space declaration, and doesn't cache that", async () => {
				vi.useFakeTimers({ toFake: ["Date"] });
				vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
				const account = newAccount();
				const host = lexiconHost();
				const flow = signIn(account, host);
				host.answer = async () => null;
				expect(refusal(await flow.allow(await flow.consent())).error).toBe(
					"invalid_scope",
				);
				// The consent page and the grant each asked the host.
				expect(host.lookups).toHaveLength(2);

				// A type whose published lexicon stops being a space declaration
				// is refused once a revalidation sees that, not served from the
				// cache until it expires.
				host.answer = async () => box;
				await grantedScope(account, await flow.allow(await flow.consent()));
				host.answer = async () => null;
				vi.setSystemTime(new Date("2026-01-02T01:00:00Z"));
				const page = await flow.consent();
				await vi.waitFor(async () => {
					expect(
						await account.authStore().getSpaceDeclaration(NSID),
					).toBeNull();
				});
				expect(refusal(await flow.allow(page)).error).toBe("invalid_scope");
			});
		});
	});
});
