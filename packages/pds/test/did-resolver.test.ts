import { afterEach, describe, it, expect, vi } from "vitest";
import { DidResolver } from "../src/did-resolver";
import { WorkersDidCache } from "../src/did-cache";
import { PLC_DIRECTORY } from "../src/plc";
import { parseProxyHeader } from "../src/xrpc-proxy";

describe("DID Resolver", () => {
	describe("plcUrl", () => {
		const did = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		async function resolvedFrom(resolver: DidResolver): Promise<string[]> {
			const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
				Response.json({
					"@context": ["https://www.w3.org/ns/did/v1"],
					id: did,
				}),
			);
			vi.stubGlobal("fetch", fetchMock);
			expect((await resolver.resolve(did))?.id).toBe(did);
			return fetchMock.mock.calls.map(
				([input]) => new URL(String(input)).origin,
			);
		}

		it("resolves did:plc DIDs from plc.directory by default", async () => {
			expect(await resolvedFrom(new DidResolver())).toEqual([
				"https://plc.directory",
			]);
		});

		it("resolves did:plc DIDs from the given directory", async () => {
			expect(
				await resolvedFrom(new DidResolver({ plcUrl: "https://plc.test" })),
			).toEqual(["https://plc.test"]);
		});

		it("caches documents separately for each directory", async () => {
			const resolverFor = (plcUrl: string) =>
				new DidResolver({ plcUrl, didCache: new WorkersDidCache(plcUrl) });
			await new WorkersDidCache(PLC_DIRECTORY).clearEntry(did);
			await new WorkersDidCache("https://plc.test").clearEntry(did);

			expect(await resolvedFrom(resolverFor(PLC_DIRECTORY))).toEqual([
				"https://plc.directory",
			]);
			expect(await resolvedFrom(resolverFor("https://plc.test"))).toEqual([
				"https://plc.test",
			]);

			// Both are now cached, so neither is fetched again
			expect(await resolvedFrom(resolverFor(PLC_DIRECTORY))).toEqual([]);
			expect(await resolvedFrom(resolverFor("https://plc.test"))).toEqual([]);

			await new WorkersDidCache(PLC_DIRECTORY).clearEntry(did);
			await new WorkersDidCache("https://plc.test").clearEntry(did);
		});
	});

	describe("parseProxyHeader", () => {
		it("should parse valid proxy header", () => {
			const result = parseProxyHeader("did:web:example.com#atproto_labeler");
			expect(result).toEqual({
				did: "did:web:example.com",
				serviceId: "atproto_labeler",
			});
		});

		it("should parse did:plc header", () => {
			const result = parseProxyHeader("did:plc:abc123xyz#atproto_labeler");
			expect(result).toEqual({
				did: "did:plc:abc123xyz",
				serviceId: "atproto_labeler",
			});
		});

		it("should return null for invalid format (no hash)", () => {
			const result = parseProxyHeader("did:web:example.com");
			expect(result).toBeNull();
		});

		it("should return null for invalid format (not a DID)", () => {
			const result = parseProxyHeader("https://example.com#service");
			expect(result).toBeNull();
		});

		it("should return null for multiple hashes", () => {
			const result = parseProxyHeader("did:web:example.com#service#extra");
			expect(result).toBeNull();
		});
	});
});
