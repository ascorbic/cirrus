import { afterEach, describe, it, expect, vi } from "vitest";
import { env, runInDurableObject, worker } from "./helpers";
import type { AccountDurableObject } from "../src/account-do";
import { createCachedPermissionSetResolver } from "../src/oauth";
import { PLC_DIRECTORY } from "../src/plc";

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
				expect(cached!.set.title).toBe("Basic");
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

		it("caches permission sets separately for each PLC directory", async () => {
			const stub = env.ACCOUNT.get(env.ACCOUNT.newUniqueId());
			const nsid = "com.example.basic";
			const privateSet = { ...fakeSet, title: "Private" };
			const publicNetwork = { resolve: vi.fn(async () => fakeSet) };
			const privateNetwork = { resolve: vi.fn(async () => privateSet) };
			const fromPublic = createCachedPermissionSetResolver(
				stub,
				PLC_DIRECTORY,
				publicNetwork,
			);
			const fromPrivate = createCachedPermissionSetResolver(
				stub,
				"https://plc.test",
				privateNetwork,
			);

			expect((await fromPublic.resolve(nsid))?.title).toBe("Basic");
			expect((await fromPrivate.resolve(nsid))?.title).toBe("Private");

			// Both are now cached, so neither is fetched again
			expect((await fromPublic.resolve(nsid))?.title).toBe("Basic");
			expect((await fromPrivate.resolve(nsid))?.title).toBe("Private");
			expect(publicNetwork.resolve).toHaveBeenCalledTimes(1);
			expect(privateNetwork.resolve).toHaveBeenCalledTimes(1);

			// Entries cached before PLC_URL existed are keyed by NSID alone
			await runInDurableObject(stub, async (instance: AccountDurableObject) => {
				const cached = await (
					await instance.authStore()
				).getPermissionSet(nsid);
				expect(cached?.set.title).toBe("Basic");
			});
		});
	});
});
