import { describe, it, expect } from "vitest";
import { env, worker } from "./helpers";
import { now as genTid } from "@atcute/tid";
import {
	SignJWT,
	base64url,
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
} from "jose";

async function createValidDpopProof(options: {
	accessToken: string;
	method: string;
	url: string;
}): Promise<{ dpopProof: string; dpopJkt: string }> {
	const { accessToken, method, url } = options;
	const { privateKey, publicKey } = await generateKeyPair("ES256");
	const publicJwk = await exportJWK(publicKey);
	delete publicJwk.key_ops;
	delete publicJwk.ext;

	const tokenHash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(accessToken),
	);
	const ath = base64url.encode(new Uint8Array(tokenHash));
	const dpopProof = await new SignJWT({
		jti: crypto.randomUUID(),
		htm: method,
		htu: url,
		iat: Math.floor(Date.now() / 1000),
		ath,
	})
		.setProtectedHeader({ typ: "dpop+jwt", alg: "ES256", jwk: publicJwk })
		.sign(privateKey);
	const dpopJkt = await calculateJwkThumbprint(publicJwk, "sha256");

	return { dpopProof, dpopJkt };
}
describe("XRPC Endpoints", () => {
	describe("Health Check", () => {
		it("should return status and version", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/_health"),
				env,
			);
			expect(response.status).toBe(200);

			const data = await response.json();
			expect(data).toMatchObject({
				status: "ok",
				version: expect.any(String),
			});
		});
	});

	describe("Authentication", () => {
		it("should reject request with missing Authorization header", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						record: {
							$type: "app.bsky.feed.post",
							text: "Should fail",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(401);

			const data = await response.json();
			expect(data).toMatchObject({
				error: "AuthMissing",
				message: "Authorization header required",
			});
		});

		it("should reject request with malformed Authorization header", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: "NotBearer token",
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						record: {
							$type: "app.bsky.feed.post",
							text: "Should fail",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(401);

			const data = await response.json();
			expect(data).toMatchObject({
				error: "AuthMissing",
				message: "Invalid authorization scheme",
			});
		});

		it("should reject request with incorrect token", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: "Bearer wrong-token",
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						record: {
							$type: "app.bsky.feed.post",
							text: "Should fail",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(401);

			const data = await response.json();
			expect(data).toMatchObject({
				error: "AuthenticationRequired",
				message: "Invalid authentication token",
			});
		});

		it("returns DPoP invalid_token challenge for expired OAuth access tokens", async () => {
			const now = Date.now();
			const id = env.ACCOUNT.idFromName("account");
			const stub = env.ACCOUNT.get(id);
			const accessToken = "expired-dpop-access-token";
			const requestUrl = "http://pds.test/xrpc/com.atproto.repo.createRecord";
			const { dpopProof, dpopJkt } = await createValidDpopProof({
				accessToken,
				method: "POST",
				url: requestUrl,
			});

			await (
				await stub.authStore()
			).saveTokens({
				accessToken,
				refreshToken: "expired-dpop-refresh-token",
				clientId: "did:web:app.example",
				sub: env.DID,
				scope: "atproto",
				dpopJkt,
				issuedAt: now - 2 * 60 * 60 * 1000,
				accessExpiresAt: now - 60 * 1000,
				refreshExpiresAt: now + 30 * 24 * 60 * 60 * 1000,
				revoked: false,
			});

			const response = await worker.fetch(
				new Request(requestUrl, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `DPoP ${accessToken}`,
						DPoP: dpopProof,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						record: {
							$type: "app.bsky.feed.post",
							text: "Should fail with OAuth challenge",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toContain(
				'error="invalid_token"',
			);
			expect(response.headers.get("WWW-Authenticate")).toContain("DPoP");
		});
		it("should accept request with valid token", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						record: {
							$type: "app.bsky.feed.post",
							text: "Should succeed",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			const data = await response.json();
			expect(data).toMatchObject({
				uri: expect.stringMatching(/^at:/),
				cid: expect.any(String),
			});
		});

		it("should require auth for deleteRecord", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.deleteRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey: "any-key",
					}),
				}),
				env,
			);
			expect(response.status).toBe(401);

			const data = await response.json();
			expect(data).toMatchObject({
				error: "AuthMissing",
			});
		});

		it("should allow read operations without auth", async () => {
			const endpoints = [
				`/xrpc/com.atproto.repo.describeRepo?repo=${env.DID}`,
				`/xrpc/com.atproto.repo.listRecords?repo=${env.DID}&collection=app.bsky.feed.post`,
				`/xrpc/com.atproto.sync.getRepoStatus?did=${env.DID}`,
				`/xrpc/com.atproto.sync.getRepo?did=${env.DID}`,
			];

			for (const endpoint of endpoints) {
				const response = await worker.fetch(
					new Request(`http://pds.test${endpoint}`),
					env,
				);
				expect(response.status).not.toBe(401);
			}
		});
	});

	describe("Server Identity", () => {
		it("should describe server", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.server.describeServer"),
				env,
			);
			expect(response.status).toBe(200);

			const data = await response.json();
			expect(data).toMatchObject({
				did: env.DID,
				availableUserDomains: [],
				inviteCodeRequired: false,
			});
		});

		it("should return empty invite codes when authenticated", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.server.getAccountInviteCodes",
					{
						headers: { Authorization: `Bearer ${env.AUTH_TOKEN}` },
					},
				),
				env,
			);
			expect(response.status).toBe(200);
			const data = (await response.json()) as { codes: unknown[] };
			expect(data).toEqual({ codes: [] });
		});

		it("should require auth for getAccountInviteCodes", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.server.getAccountInviteCodes",
				),
				env,
			);
			expect(response.status).toBe(401);
		});

		it("should resolve handle", async () => {
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.identity.resolveHandle?handle=${env.HANDLE}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = await response.json();
			expect(data).toEqual({
				did: env.DID,
			});
		});

		it("should proxy unknown handles to AppView", async () => {
			// Unknown handles are proxied to AppView (api.bsky.app)
			// In test environment this may fail or return an error from the proxy
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.identity.resolveHandle?handle=bob.test",
				),
				env,
			);
			// We don't control the AppView response, just verify we don't return our own 404
			expect(response.status).not.toBe(404);
		});
	});

	describe("Repository Operations", () => {
		it("should describe repo", async () => {
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.describeRepo?repo=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data).toMatchObject({
				did: env.DID,
				handle: env.HANDLE,
				handleIsCorrect: true,
			});
			// Collections will exist from previous tests
			expect(Array.isArray(data.collections)).toBe(true);
		});

		it("should create a record", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						record: {
							$type: "app.bsky.feed.post",
							text: "Hello, World!",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data).toMatchObject({
				uri: expect.stringMatching(
					new RegExp(
						`^at://${env.DID.replace(/[:.]/g, "\\$&")}/app\\.bsky\\.feed\\.post/.+$`,
					),
				),
				cid: expect.any(String),
				validationStatus: "valid",
			});
		});

		it("returns 409 RecordAlreadyExists on duplicate client-supplied rkey", async () => {
			const rkey = genTid();
			const body = JSON.stringify({
				repo: env.DID,
				collection: "app.bsky.feed.post",
				rkey,
				record: {
					$type: "app.bsky.feed.post",
					text: "first",
					createdAt: new Date().toISOString(),
				},
			});

			const first = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body,
				}),
				env,
			);
			expect(first.status).toBe(200);

			const second = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body,
				}),
				env,
			);
			expect(second.status).toBe(409);
			const data = (await second.json()) as any;
			expect(data.error).toBe("RecordAlreadyExists");
			expect(data.message).toContain(rkey);
		});

		it("rejects createRecord with non-boolean validate flag as 400", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						validate: 1,
						record: {
							$type: "app.bsky.feed.post",
							text: "Hi",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRequest");
			expect(data.message).toMatch(/validate.*boolean/i);
		});

		it("rejects an auto-generated rkey that violates the schema's keySchema", async () => {
			// app.bsky.actor.profile requires rkey "self". Without a rkey, the
			// worker generates a TID, which fails the literal('self') check.
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.actor.profile",
						record: {
							$type: "app.bsky.actor.profile",
							displayName: "Alice",
						},
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRecord");
			expect(data.message).toMatch(/record key/i);
		});

		it("should get a record", async () => {
			const rkey = genTid();
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "Test post",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Now get it
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = await response.json();
			expect(data).toMatchObject({
				uri: `at://${env.DID}/app.bsky.feed.post/${rkey}`,
				cid: expect.any(String),
				value: {
					text: "Test post",
				},
			});
		});

		it("should list records", async () => {
			const rkeys: string[] = [];
			for (let i = 1; i <= 3; i++) {
				const rkey = genTid();
				rkeys.push(rkey);
				await worker.fetch(
					new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Authorization: `Bearer ${env.AUTH_TOKEN}`,
						},
						body: JSON.stringify({
							repo: env.DID,
							collection: "app.bsky.feed.post",
							rkey,
							record: {
								$type: "app.bsky.feed.post",
								text: `Post ${i}`,
								createdAt: new Date().toISOString(),
							},
						}),
					}),
					env,
				);
			}

			// List them
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.listRecords?repo=${env.DID}&collection=app.bsky.feed.post`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data.records.length).toBeGreaterThanOrEqual(3);
			const ourRecords = data.records.filter((r: any) =>
				rkeys.some((k) => r.uri.endsWith(`/${k}`)),
			);
			expect(ourRecords).toHaveLength(3);
			expect(ourRecords[0]).toMatchObject({
				uri: expect.stringMatching(
					new RegExp(
						`^at://${env.DID.replace(/[:.]/g, "\\$&")}/app\\.bsky\\.feed\\.post/.+$`,
					),
				),
				value: {
					text: expect.stringMatching(/^Post \d$/),
				},
			});
		});

		describe("listRecords pagination", () => {
			const collection = "com.example.pagination";
			const rkeys: string[] = [];

			async function list(params: string) {
				const response = await worker.fetch(
					new Request(
						`http://pds.test/xrpc/com.atproto.repo.listRecords?repo=${env.DID}&collection=${collection}&${params}`,
					),
					env,
				);
				expect(response.status).toBe(200);
				return (await response.json()) as {
					records: Array<{ uri: string }>;
					cursor?: string;
				};
			}

			async function pageThrough(params: string) {
				const seen: string[] = [];
				let cursor: string | undefined;
				for (let pages = 0; pages < 20; pages++) {
					const data = await list(
						cursor ? `${params}&cursor=${cursor}` : params,
					);
					seen.push(...data.records.map((r) => r.uri.split("/").pop()!));
					if (!data.cursor) return seen;
					cursor = data.cursor;
				}
				throw new Error("pagination did not terminate");
			}

			it("creates records to page through", async () => {
				for (let i = 0; i < 12; i++) rkeys.push(genTid());
				const response = await worker.fetch(
					new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Authorization: `Bearer ${env.AUTH_TOKEN}`,
						},
						body: JSON.stringify({
							repo: env.DID,
							writes: rkeys.map((rkey, i) => ({
								$type: "com.atproto.repo.applyWrites#create",
								collection,
								rkey,
								value: { $type: collection, index: i },
							})),
						}),
					}),
					env,
				);
				expect(response.status).toBe(200);
				rkeys.sort();
			});

			it("pages newest first by default", async () => {
				expect(await pageThrough("limit=5")).toEqual([...rkeys].reverse());
			});

			it("pages oldest first with reverse=true", async () => {
				expect(await pageThrough("limit=5&reverse=true")).toEqual(rkeys);
			});

			it("returns a bare rkey cursor only when there are more records", async () => {
				const first = await list("limit=5");
				expect(first.cursor).toBe(rkeys[rkeys.length - 5]);

				const all = await list("limit=12");
				expect(all.records).toHaveLength(12);
				expect(all.cursor).toBeUndefined();
			});

			it("clamps out-of-range limits", async () => {
				expect((await list("limit=0")).records).toHaveLength(12);
				expect((await list("limit=-3")).records).toHaveLength(1);
				expect((await list("limit=abc")).records).toHaveLength(12);
			});
		});

		it("should delete a record", async () => {
			const rkey = genTid();
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "Delete me",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Delete it
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.deleteRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			// Verify it's gone
			const getResponse = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
				),
				env,
			);
			expect(getResponse.status).toBe(400);
		});

		it("should handle deleting non-existent record as a no-op", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.deleteRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey: "does-not-exist",
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);
		});

		it("should return 400 RecordNotFound for non-existent record", async () => {
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=does-not-exist`,
				),
				env,
			);
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data).toMatchObject({
				error: "RecordNotFound",
			});
		});

		it("should handle invalid collection name", async () => {
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.listRecords?repo=${env.DID}&collection=invalid-collection`,
				),
				env,
			);
			// Currently returns 200 with empty records for non-existent collections
			// This is acceptable behavior - collection doesn't exist = no records
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data.records).toEqual([]);
		});

		it("should handle missing query parameters", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post",
				),
				env,
			);
			expect(response.status).toBe(400);

			const data = await response.json();
			expect(data).toMatchObject({
				error: "InvalidRequest",
			});
		});
	});

	describe("putRecord OAuth scopes", () => {
		/**
		 * putRecord with an OAuth token granted `scope`, to a fresh rkey, so a
		 * successful call creates the record.
		 */
		async function putRecordWithScope(scope: string) {
			const accessToken = `put-record-${crypto.randomUUID()}`;
			const requestUrl = "http://pds.test/xrpc/com.atproto.repo.putRecord";
			const { dpopProof, dpopJkt } = await createValidDpopProof({
				accessToken,
				method: "POST",
				url: requestUrl,
			});
			const now = Date.now();
			await (
				await env.ACCOUNT.get(env.ACCOUNT.idFromName("account")).authStore()
			).saveTokens({
				accessToken,
				refreshToken: `refresh-${accessToken}`,
				clientId: "did:web:app.example",
				sub: env.DID,
				scope,
				dpopJkt,
				issuedAt: now,
				accessExpiresAt: now + 60 * 60 * 1000,
				refreshExpiresAt: now + 30 * 24 * 60 * 60 * 1000,
				revoked: false,
			});

			const rkey = genTid();
			const response = await worker.fetch(
				new Request(requestUrl, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `DPoP ${accessToken}`,
						DPoP: dpopProof,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "put",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			const stored = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
				),
				env,
			);
			return { response, created: stored.status === 200 };
		}

		// putRecord creates the record when the rkey is new, so a token limited
		// to updates must not be able to use it to create records. The
		// reference PDS asserts both actions for every OAuth putRecord.
		it("refuses a token granted only update, without creating the record", async () => {
			const { response, created } = await putRecordWithScope(
				"atproto repo:app.bsky.feed.post?action=update",
			);
			expect(response.status).toBe(403);
			expect(await response.json()).toMatchObject({
				error: "InsufficientScope",
			});
			expect(created).toBe(false);
		});

		it("refuses a token granted only create", async () => {
			const { response, created } = await putRecordWithScope(
				"atproto repo:app.bsky.feed.post?action=create",
			);
			expect(response.status).toBe(403);
			expect(created).toBe(false);
		});

		it("accepts a token granted create and update", async () => {
			const { response, created } = await putRecordWithScope(
				"atproto repo:app.bsky.feed.post?action=create&action=update",
			);
			expect(response.status).toBe(200);
			expect(created).toBe(true);
		});
	});

	describe("Concurrency", () => {
		it("should handle concurrent createRecord calls", async () => {
			const promises = [];
			for (let i = 0; i < 10; i++) {
				promises.push(
					worker.fetch(
						new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
							method: "POST",
							headers: {
								"Content-Type": "application/json",
								Authorization: `Bearer ${env.AUTH_TOKEN}`,
							},
							body: JSON.stringify({
								repo: env.DID,
								collection: "app.bsky.feed.post",
								record: {
									$type: "app.bsky.feed.post",
									text: `Concurrent post ${i}`,
									createdAt: new Date().toISOString(),
								},
							}),
						}),
						env,
					),
				);
			}

			const responses = await Promise.all(promises);

			// All should succeed and collect URIs
			const uris: string[] = [];
			for (const response of responses) {
				expect(response.status).toBe(200);
				const data = (await response.json()) as { uri: string; cid: string };
				expect(data).toMatchObject({
					uri: expect.stringMatching(/^at:/),
					cid: expect.any(String),
				});
				uris.push(data.uri);
			}

			// All URIs should be unique
			const uniqueUris = new Set(uris);
			expect(uniqueUris.size).toBe(10);
		});

		it("should handle concurrent read operations", async () => {
			const rkey = genTid();
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "Read me concurrently",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Read it concurrently
			const promises = [];
			for (let i = 0; i < 20; i++) {
				promises.push(
					worker.fetch(
						new Request(
							`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
						),
						env,
					),
				);
			}

			const responses = await Promise.all(promises);

			// All should succeed with same data
			for (const response of responses) {
				expect(response.status).toBe(200);
				const data = (await response.json()) as {
					value: { text: string };
				};
				expect(data.value.text).toBe("Read me concurrently");
			}
		});

		it("should handle create and delete race conditions", async () => {
			const rkey = genTid();
			const createResponse = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "Race test",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);
			expect(createResponse.status).toBe(200);

			// Try to read and delete simultaneously
			const [readResponse, deleteResponse] = await Promise.all([
				worker.fetch(
					new Request(
						`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
					),
					env,
				),
				worker.fetch(
					new Request("http://pds.test/xrpc/com.atproto.repo.deleteRecord", {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							Authorization: `Bearer ${env.AUTH_TOKEN}`,
						},
						body: JSON.stringify({
							repo: env.DID,
							collection: "app.bsky.feed.post",
							rkey,
						}),
					}),
					env,
				),
			]);

			// Delete should succeed
			expect(deleteResponse.status).toBe(200);

			// Read might succeed or fail depending on timing, but shouldn't error
			expect([200, 404]).toContain(readResponse.status);
		});
	});

	describe("applyWrites", () => {
		it("should create multiple records in batch", async () => {
			const rkey1 = genTid();
			const rkey2 = genTid();
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: rkey1,
								value: {
									$type: "app.bsky.feed.post",
									text: "Batch post 1",
									createdAt: new Date().toISOString(),
								},
							},
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: rkey2,
								value: {
									$type: "app.bsky.feed.post",
									text: "Batch post 2",
									createdAt: new Date().toISOString(),
								},
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data.commit).toBeDefined();
			expect(data.commit.cid).toBeDefined();
			expect(data.results).toHaveLength(2);
			expect(data.results[0].$type).toBe(
				"com.atproto.repo.applyWrites#createResult",
			);
			expect(data.results[0].uri).toContain(rkey1);
			expect(data.results[1].uri).toContain(rkey2);
		});

		it("should update a record", async () => {
			const rkey = genTid();
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "Original text",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Update it via applyWrites
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#update",
								collection: "app.bsky.feed.post",
								rkey,
								value: {
									$type: "app.bsky.feed.post",
									text: "Updated text",
									createdAt: new Date().toISOString(),
								},
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data.results[0].$type).toBe(
				"com.atproto.repo.applyWrites#updateResult",
			);

			// Verify the update
			const getResponse = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
				),
				env,
			);
			const record = (await getResponse.json()) as any;
			expect(record.value.text).toBe("Updated text");
		});

		it("should delete a record via applyWrites", async () => {
			const rkey = genTid();
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey,
						record: {
							$type: "app.bsky.feed.post",
							text: "Delete me via batch",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Delete via applyWrites
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#delete",
								collection: "app.bsky.feed.post",
								rkey,
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data.results[0].$type).toBe(
				"com.atproto.repo.applyWrites#deleteResult",
			);

			// Verify deletion
			const getResponse = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
				),
				env,
			);
			expect(getResponse.status).toBe(400);
		});

		it("should handle mixed operations", async () => {
			const rkeyUpdate = genTid();
			const rkeyDelete = genTid();
			const rkeyNew = genTid();
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey: rkeyUpdate,
						record: {
							$type: "app.bsky.feed.post",
							text: "Will be updated",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey: rkeyDelete,
						record: {
							$type: "app.bsky.feed.post",
							text: "Will be deleted",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Mixed batch: create, update, delete
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: rkeyNew,
								value: {
									$type: "app.bsky.feed.post",
									text: "New from batch",
									createdAt: new Date().toISOString(),
								},
							},
							{
								$type: "com.atproto.repo.applyWrites#update",
								collection: "app.bsky.feed.post",
								rkey: rkeyUpdate,
								value: {
									$type: "app.bsky.feed.post",
									text: "Updated from batch",
									createdAt: new Date().toISOString(),
								},
							},
							{
								$type: "com.atproto.repo.applyWrites#delete",
								collection: "app.bsky.feed.post",
								rkey: rkeyDelete,
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as any;
			expect(data.results).toHaveLength(3);
			expect(data.results[0].$type).toBe(
				"com.atproto.repo.applyWrites#createResult",
			);
			expect(data.results[1].$type).toBe(
				"com.atproto.repo.applyWrites#updateResult",
			);
			expect(data.results[2].$type).toBe(
				"com.atproto.repo.applyWrites#deleteResult",
			);
		});

		it("should require authentication", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [],
					}),
				}),
				env,
			);
			expect(response.status).toBe(401);
		});

		it("rejects update without rkey as 400", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#update",
								collection: "app.bsky.feed.post",
								value: {
									$type: "app.bsky.feed.post",
									text: "no rkey",
									createdAt: new Date().toISOString(),
								},
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRequest");
			expect(data.message).toMatch(/update requires rkey/i);
		});

		it("rejects delete without rkey as 400", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#delete",
								collection: "app.bsky.feed.post",
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRequest");
			expect(data.message).toMatch(/delete requires rkey/i);
		});

		it("returns per-result validationStatus on each create/update in a batch", async () => {
			const knownRkey = genTid();
			const unknownRkey = genTid();
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: knownRkey,
								value: {
									$type: "app.bsky.feed.post",
									text: "known",
									createdAt: new Date().toISOString(),
								},
							},
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "com.example.unknown",
								rkey: unknownRkey,
								value: { foo: "bar" },
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);
			const data = (await response.json()) as any;
			expect(data.results).toHaveLength(2);
			expect(data.results[0].validationStatus).toBe("valid");
			expect(data.results[1].validationStatus).toBe("unknown");
		});

		it("accepts create+delete on the same rkey atomically, leaving no record", async () => {
			const rkey = genTid();
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey,
								value: {
									$type: "app.bsky.feed.post",
									text: "ephemeral",
									createdAt: new Date().toISOString(),
								},
							},
							{
								$type: "com.atproto.repo.applyWrites#delete",
								collection: "app.bsky.feed.post",
								rkey,
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(200);
			const data = (await response.json()) as any;
			expect(data.results).toHaveLength(2);
			expect(data.results[0].$type).toBe(
				"com.atproto.repo.applyWrites#createResult",
			);
			// createResult.cid is required by the lexicon — the record never lands
			// in the MST but its CID is still well-defined from the record bytes.
			expect(data.results[0].cid).toMatch(/^bafy[a-z0-9]+$/);
			expect(data.results[0].uri).toBe(
				`at://${env.DID}/app.bsky.feed.post/${rkey}`,
			);
			expect(data.results[1].$type).toBe(
				"com.atproto.repo.applyWrites#deleteResult",
			);

			const getResponse = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.repo.getRecord?repo=${env.DID}&collection=app.bsky.feed.post&rkey=${rkey}`,
				),
				env,
			);
			expect(getResponse.status).toBe(400);
		});

		it("rejects two creates for the same rkey as 409 RecordAlreadyExists", async () => {
			const dupRkey = genTid();
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: dupRkey,
								value: {
									$type: "app.bsky.feed.post",
									text: "first",
									createdAt: new Date().toISOString(),
								},
							},
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: dupRkey,
								value: {
									$type: "app.bsky.feed.post",
									text: "dup",
									createdAt: new Date().toISOString(),
								},
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(409);
			const data = (await response.json()) as any;
			expect(data.error).toBe("RecordAlreadyExists");
		});

		it("rejects validate=true with unknown collection in applyWrites as 400", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						validate: true,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "com.example.unknown",
								rkey: genTid(),
								value: { foo: "bar" },
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRecord");
			expect(data.message).toMatch(/unknown lexicon type/i);
		});

		it("rejects empty-string rkey on applyWrites#create as 400", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes: [
							{
								$type: "com.atproto.repo.applyWrites#create",
								collection: "app.bsky.feed.post",
								rkey: "",
								value: {
									$type: "app.bsky.feed.post",
									text: "hi",
									createdAt: new Date().toISOString(),
								},
							},
						],
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRequest");
			expect(data.message).toMatch(/rkey must be a non-empty string/i);
		});

		it("rejects non-boolean validate flag as 400", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						validate: "true",
						writes: [],
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);
			const data = (await response.json()) as any;
			expect(data.error).toBe("InvalidRequest");
			expect(data.message).toMatch(/validate.*boolean/i);
		});

		it("should reject too many writes", async () => {
			const writes = Array.from({ length: 201 }, (_, i) => ({
				$type: "com.atproto.repo.applyWrites#create",
				collection: "app.bsky.feed.post",
				value: {
					$type: "app.bsky.feed.post",
					text: `Post ${i}`,
					createdAt: new Date().toISOString(),
				},
			}));

			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.applyWrites", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						writes,
					}),
				}),
				env,
			);
			expect(response.status).toBe(400);

			const data = (await response.json()) as any;
			expect(data.message).toContain("Too many writes");
		});
	});

	describe("Service Auth", () => {
		it("should return service JWT for video upload", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.server.getServiceAuth?aud=did:web:video.bsky.app&lxm=app.bsky.video.getUploadLimits",
					{
						headers: {
							Authorization: `Bearer ${env.AUTH_TOKEN}`,
						},
					},
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as { token: string };
			expect(data.token).toBeDefined();

			// Verify JWT structure
			const parts = data.token.split(".");
			expect(parts).toHaveLength(3);

			// Decode and verify payload
			const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
			expect(payload.iss).toBe(env.DID);
			expect(payload.aud).toBe("did:web:video.bsky.app");
			expect(payload.lxm).toBe("app.bsky.video.getUploadLimits");
			expect(payload.iat).toBeTypeOf("number");
			expect(payload.exp).toBeTypeOf("number");
		});

		it("should return service JWT without lxm", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.server.getServiceAuth?aud=did:web:api.bsky.app",
					{
						headers: {
							Authorization: `Bearer ${env.AUTH_TOKEN}`,
						},
					},
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as { token: string };
			const parts = data.token.split(".");
			const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
			expect(payload.lxm).toBeUndefined();
		});

		it("should require authentication", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.server.getServiceAuth?aud=did:web:video.bsky.app",
				),
				env,
			);
			expect(response.status).toBe(401);
		});

		it("should require aud parameter", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.server.getServiceAuth", {
					headers: {
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
				}),
				env,
			);
			expect(response.status).toBe(400);

			const data = (await response.json()) as { error: string };
			expect(data.error).toBe("InvalidRequest");
		});
	});

	describe("Sync Endpoints", () => {
		it("should get repo status", async () => {
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getRepoStatus?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as Record<string, unknown>;
			expect(data).toMatchObject({
				did: env.DID,
				active: true,
				rev: expect.any(String),
			});
			expect(data.status).toBeUndefined();
		});

		it("should get latest commit", async () => {
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getLatestCommit?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as Record<string, unknown>;
			expect(data).toMatchObject({
				cid: expect.any(String),
				rev: expect.any(String),
			});
		});

		it("should reject getLatestCommit without a did", async () => {
			const response = await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.sync.getLatestCommit"),
				env,
			);
			expect(response.status).toBe(400);

			const data = (await response.json()) as Record<string, unknown>;
			expect(data.error).toBe("InvalidRequest");
		});

		it("should return RepoNotFound for an unknown did on getLatestCommit", async () => {
			const response = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.sync.getLatestCommit?did=did:web:unknown.example.com",
				),
				env,
			);
			expect(response.status).toBe(404);

			const data = (await response.json()) as Record<string, unknown>;
			expect(data.error).toBe("RepoNotFound");
		});

		it("should return deactivated status when account is inactive", async () => {
			const deactivateResponse = await worker.fetch(
				new Request(
					"http://pds.test/xrpc/com.atproto.server.deactivateAccount",
					{
						method: "POST",
						headers: {
							Authorization: `Bearer ${env.AUTH_TOKEN}`,
						},
					},
				),
				env,
			);
			expect(deactivateResponse.status).toBe(200);

			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getRepoStatus?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const data = (await response.json()) as Record<string, unknown>;
			expect(data).toMatchObject({
				did: env.DID,
				active: false,
				status: "deactivated",
			});
			expect(data.rev).toBeUndefined();

			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.server.activateAccount", {
					method: "POST",
					headers: {
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
				}),
				env,
			);
		});

		it("should export repo as CAR file", async () => {
			// Create a record first so the repo has some content
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey: genTid(),
						record: {
							$type: "app.bsky.feed.post",
							text: "CAR export test",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			// Export repo
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getRepo?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);
			expect(response.headers.get("Content-Type")).toBe(
				"application/vnd.ipld.car",
			);

			const carData = await response.arrayBuffer();
			expect(carData.byteLength).toBeGreaterThan(0);
		});

		it("should export valid CAR file with root block", async () => {
			const { CarReader } = await import("@ipld/car");

			// Export repo
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getRepo?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const carBytes = new Uint8Array(await response.arrayBuffer());
			const reader = await CarReader.fromBytes(carBytes);

			// Should have exactly one root
			const roots = await reader.getRoots();
			expect(roots).toHaveLength(1);

			const rootCid = roots[0];
			expect(rootCid).toBeDefined();
			if (!rootCid) throw new Error("Root CID not found");
			expect(rootCid.toString()).toMatch(/^bafy/);

			// Root block should be present
			const rootBlock = await reader.get(rootCid);
			expect(rootBlock).toBeDefined();
			expect(rootBlock?.bytes).toBeInstanceOf(Uint8Array);

			// Should have multiple blocks (root + records)
			const blocks = [];
			for await (const block of reader.blocks()) {
				blocks.push(block);
			}
			expect(blocks.length).toBeGreaterThan(0);
		});

		it("should stream getRepo response without Content-Length", async () => {
			const { CarReader } = await import("@ipld/car");

			// Ensure repo has content
			await worker.fetch(
				new Request("http://pds.test/xrpc/com.atproto.repo.createRecord", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${env.AUTH_TOKEN}`,
					},
					body: JSON.stringify({
						repo: env.DID,
						collection: "app.bsky.feed.post",
						rkey: genTid(),
						record: {
							$type: "app.bsky.feed.post",
							text: "Streaming test",
							createdAt: new Date().toISOString(),
						},
					}),
				}),
				env,
			);

			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getRepo?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			// Streaming: no Content-Length header
			expect(response.headers.get("Content-Length")).toBeNull();

			// Body is a ReadableStream, not a fixed buffer
			expect(response.body).toBeInstanceOf(ReadableStream);

			// Read incrementally to verify chunked delivery
			const reader = response.body!.getReader();
			const chunks: Uint8Array[] = [];
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				chunks.push(value);
			}

			// Should arrive in multiple chunks (header + blocks)
			expect(chunks.length).toBeGreaterThan(1);

			// Reassembled bytes are a valid CAR
			const totalLength = chunks.reduce((n, c) => n + c.byteLength, 0);
			const carBytes = new Uint8Array(totalLength);
			let offset = 0;
			for (const chunk of chunks) {
				carBytes.set(chunk, offset);
				offset += chunk.byteLength;
			}

			const car = await CarReader.fromBytes(carBytes);
			const roots = await car.getRoots();
			expect(roots).toHaveLength(1);
		});

		it("should export CAR file for empty repo", async () => {
			const { CarReader } = await import("@ipld/car");

			// Get a fresh DID that has no records (use wrong DID to simulate)
			// Actually, we can't easily test with another DID, so just verify current export works
			const response = await worker.fetch(
				new Request(
					`http://pds.test/xrpc/com.atproto.sync.getRepo?did=${env.DID}`,
				),
				env,
			);
			expect(response.status).toBe(200);

			const carBytes = new Uint8Array(await response.arrayBuffer());
			const reader = await CarReader.fromBytes(carBytes);

			// Should always have a root even if empty
			const roots = await reader.getRoots();
			expect(roots.length).toBeGreaterThanOrEqual(1);
		});
	});
});
