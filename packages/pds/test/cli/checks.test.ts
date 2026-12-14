import { afterEach, describe, it, expect, vi } from "vitest";
import {
	checkBlobsImported,
	checkDidDocument,
	checkDidResolution,
	checkPlcRotationKeys,
	checkRepoComplete,
	countMissingBlobs,
} from "../../src/cli/utils/checks.js";
import {
	PDSClient,
	type MigrationStatus,
} from "../../src/cli/utils/pds-client.js";
import type { PlcDirectoryClient } from "../../src/cli/utils/plc-client.js";

const PDS = "did:key:zQ3shPdsKey";
const DID = "did:plc:abc123";

function pdsWith(rotationKeys: string[]) {
	return {
		getRecommendedDidCredentials: vi.fn(async () => ({
			rotationKeys,
			verificationMethods: { atproto: rotationKeys[0] },
		})),
	} as unknown as PDSClient;
}

function plcWith(operation: Record<string, unknown> | null) {
	return {
		getLatestOperation: vi.fn(async () => (operation ? { operation } : null)),
	} as unknown as PlcDirectoryClient;
}

describe("PLC directory", () => {
	const PLC_DID = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** Serve the DID document from one directory only. */
	function mockDirectory(plcUrl: string) {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) =>
				new URL(String(input)).origin === plcUrl
					? Response.json({
							"@context": ["https://www.w3.org/ns/did/v1"],
							id: PLC_DID,
							service: [
								{
									id: "#atproto_pds",
									type: "AtprotoPersonalDataServer",
									serviceEndpoint: "https://pds.test",
								},
							],
						})
					: new Response("Not Found", { status: 404 }),
			),
		);
	}

	it("checkDidDocument resolves from the given directory", async () => {
		mockDirectory("https://plc.test");
		const check = (plcUrl: string) =>
			checkDidDocument(PLC_DID, "https://pds.test", plcUrl);
		expect((await check("https://plc.test")).ok).toBe(true);
		expect((await check("https://plc.directory")).ok).toBe(false);
	});

	it("checkDidResolution resolves from the given directory and names it", async () => {
		mockDirectory("http://localhost:2582");
		expect(
			await checkDidResolution(
				new PDSClient("https://pds.test"),
				PLC_DID,
				"pds.test",
				"http://localhost:2582",
			),
		).toEqual({
			ok: true,
			pdsEndpoint: "https://pds.test",
			resolveMethod: "localhost:2582",
		});
	});

	it("checkDidResolution names plc.directory", async () => {
		mockDirectory("https://plc.directory");
		const result = await checkDidResolution(
			new PDSClient("https://pds.test"),
			PLC_DID,
			"pds.test",
			"https://plc.directory",
		);
		expect(result.resolveMethod).toBe("plc.directory");
	});
});

describe("checkPlcRotationKeys", () => {
	it("reports that the PDS can sign, with the number of other keys", async () => {
		const result = await checkPlcRotationKeys(
			pdsWith([PDS]),
			DID,
			plcWith({
				type: "plc_operation",
				rotationKeys: ["did:key:zRecovery", PDS],
			}),
		);
		expect(result).toEqual({ pdsCanSign: true, otherKeys: 1 });
	});

	it("reports when the PDS key is missing", async () => {
		const result = await checkPlcRotationKeys(
			pdsWith([PDS]),
			DID,
			plcWith({ type: "plc_operation", rotationKeys: ["did:key:zOldPds"] }),
		);
		expect(result).toEqual({ pdsCanSign: false, otherKeys: 1 });
	});

	it("returns null when the PLC state can't be read", async () => {
		expect(
			await checkPlcRotationKeys(pdsWith([PDS]), DID, plcWith(null)),
		).toBeNull();
		expect(
			await checkPlcRotationKeys(
				pdsWith([PDS]),
				DID,
				plcWith({ type: "plc_tombstone" }),
			),
		).toBeNull();
	});

	it("returns null when the PDS can't be reached", async () => {
		const pds = {
			getRecommendedDidCredentials: vi.fn(async () => {
				throw new Error("offline");
			}),
		} as unknown as PDSClient;
		expect(
			await checkPlcRotationKeys(
				pds,
				DID,
				plcWith({ type: "plc_operation", rotationKeys: [PDS] }),
			),
		).toBeNull();
	});
});

function statusWith(
	expectedBlobs: number,
	importedBlobs: number,
): MigrationStatus {
	return { expectedBlobs, importedBlobs } as MigrationStatus;
}

describe("checkBlobsImported", () => {
	it("does not report more imported blobs than expected", () => {
		const result = checkBlobsImported(statusWith(294, 815), 0);
		expect(result.ok).toBe(true);
		expect(result.message).toBe("All 294 migrated blobs imported");
	});

	it("fails when migrated blobs are missing, even if more blobs are stored than expected", () => {
		const result = checkBlobsImported(statusWith(294, 815), 3);
		expect(result.ok).toBe(false);
		expect(result.message).toBe("3 of 294 migrated blobs missing");
	});
});

describe("checkRepoComplete", () => {
	const repo = { repoCommit: "bafyrepo", repoBlocks: 100, indexedRecords: 50 };

	function clientMissing(cids: string[]) {
		return {
			listMissingBlobs: vi.fn(async () => ({
				blobs: cids.map((cid) => ({ cid, recordUri: `at://${DID}/a/${cid}` })),
			})),
		} as unknown as PDSClient;
	}

	it("fails when migrated blobs are missing, even if more blobs are stored than expected", async () => {
		const result = await checkRepoComplete(
			clientMissing(["bafy1", "bafy2", "bafy3"]),
			{ ...statusWith(294, 815), ...repo },
		);
		expect(result.ok).toBe(false);
		expect(result.message).toBe("3 of 294 migrated blobs missing");
	});

	it("passes when no migrated blobs are missing", async () => {
		const result = await checkRepoComplete(clientMissing([]), {
			...statusWith(294, 815),
			...repo,
		});
		expect(result.ok).toBe(true);
	});
});

describe("countMissingBlobs", () => {
	it("counts distinct missing blobs across pages", async () => {
		const pages = [
			{
				blobs: [
					{ cid: "bafy1", recordUri: "at://did:plc:abc123/a/1" },
					{ cid: "bafy1", recordUri: "at://did:plc:abc123/a/2" },
				],
				cursor: "bafy1",
			},
			{ blobs: [{ cid: "bafy2", recordUri: "at://did:plc:abc123/a/3" }] },
		];
		const listMissingBlobs = vi.fn(async () => pages.shift()!);
		const client = { listMissingBlobs } as unknown as PDSClient;

		expect(await countMissingBlobs(client)).toBe(2);
		expect(listMissingBlobs).toHaveBeenNthCalledWith(2, 500, "bafy1");
	});
});
