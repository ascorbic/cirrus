/**
 * Shared check functions for status and activate commands
 */
import { PDSClient, type MigrationStatus } from "./pds-client.js";
import { resolveHandleToDid } from "./handle-resolver.js";
import { DidResolver } from "../../did-resolver.js";
import type { PlcDirectoryClient } from "./plc-client.js";

export interface CheckResult {
	ok: boolean;
	message: string;
	detail?: string;
}

/**
 * Check that handle resolves to the expected DID
 */
export async function checkHandleResolution(
	handle: string,
	expectedDid: string,
): Promise<CheckResult> {
	const resolvedDid = await resolveHandleToDid(handle);
	if (!resolvedDid) {
		return {
			ok: false,
			message: `@${handle} does not resolve to any DID`,
			detail: "Update your DNS TXT record or .well-known/atproto-did file",
		};
	}
	if (resolvedDid !== expectedDid) {
		return {
			ok: false,
			message: `@${handle} resolves to wrong DID`,
			detail: `Expected: ${expectedDid}\n  Got: ${resolvedDid}`,
		};
	}
	return {
		ok: true,
		message: `@${handle} → ${expectedDid.slice(0, 24)}...`,
	};
}

/**
 * Check that handle resolves via DNS and/or HTTP, returning both methods
 */
export async function checkHandleResolutionDetailed(
	client: PDSClient,
	handle: string,
	expectedDid: string,
): Promise<{
	ok: boolean;
	httpDid: string | null;
	dnsDid: string | null;
	methods: string[];
}> {
	const [httpDid, dnsDid] = await Promise.all([
		client.checkHandleViaHttp(handle),
		client.checkHandleViaDns(handle),
	]);
	const httpValid = httpDid === expectedDid;
	const dnsValid = dnsDid === expectedDid;
	const methods: string[] = [];
	if (dnsValid) methods.push("DNS");
	if (httpValid) methods.push("HTTP");
	return {
		ok: httpValid || dnsValid,
		httpDid,
		dnsDid,
		methods,
	};
}

/**
 * Check that DID document points to the expected PDS endpoint
 */
export async function checkDidDocument(
	did: string,
	expectedPdsUrl: string,
	plcUrl: string,
): Promise<CheckResult> {
	const didResolver = new DidResolver({ plcUrl });
	const didDoc = await didResolver.resolve(did);
	const expectedEndpoint = expectedPdsUrl.replace(/\/$/, "");

	if (!didDoc) {
		return {
			ok: false,
			message: `Could not resolve DID document for ${did}`,
			detail:
				"Make sure your DID is published to the PLC directory or did:web endpoint",
		};
	}

	const pdsService = didDoc.service?.find((s) => {
		const types = Array.isArray(s.type) ? s.type : [s.type];
		return (
			types.includes("AtprotoPersonalDataServer") || s.id === "#atproto_pds"
		);
	}) as { serviceEndpoint?: string } | undefined;

	if (!pdsService?.serviceEndpoint) {
		return {
			ok: false,
			message: "DID document has no PDS service endpoint",
			detail:
				"Update your DID document to include an AtprotoPersonalDataServer service",
		};
	}

	const actualEndpoint = pdsService.serviceEndpoint.replace(/\/$/, "");
	if (actualEndpoint !== expectedEndpoint) {
		return {
			ok: false,
			message: "DID document points to different PDS",
			detail: `Expected: ${expectedEndpoint}\n  Got: ${actualEndpoint}`,
		};
	}

	return {
		ok: true,
		message: `PDS endpoint → ${expectedEndpoint}`,
	};
}

/**
 * Check whether this PDS can update a did:plc identity: its signing key
 * must be one of the DID's rotation keys. Also reports whether any other
 * key is listed, such as a recovery key. Returns null if either side
 * can't be read.
 */
export async function checkPlcRotationKeys(
	client: PDSClient,
	did: string,
	plcClient: PlcDirectoryClient,
): Promise<{ pdsCanSign: boolean; otherKeys: number } | null> {
	try {
		const [credentials, latest] = await Promise.all([
			client.getRecommendedDidCredentials(),
			plcClient.getLatestOperation(did),
		]);
		const pdsKey = credentials.rotationKeys[0];
		if (!pdsKey || latest?.operation.type !== "plc_operation") {
			return null;
		}
		const keys = latest.operation.rotationKeys;
		return {
			pdsCanSign: keys.includes(pdsKey),
			otherKeys: keys.filter((key) => key !== pdsKey).length,
		};
	} catch {
		return null;
	}
}

/**
 * Check that DID resolves and returns the PDS endpoint (simpler version using PDSClient)
 */
export async function checkDidResolution(
	client: PDSClient,
	did: string,
	expectedPdsHostname: string,
	plcUrl: string,
): Promise<{
	ok: boolean;
	pdsEndpoint: string | null;
	resolveMethod: string;
}> {
	const resolved = await client.resolveDid(did, plcUrl);
	const resolveMethod = did.startsWith("did:plc:")
		? plcUrl.replace(/^https?:\/\//, "")
		: did.startsWith("did:web:")
			? "/.well-known/did.json"
			: "unknown";

	if (!resolved.pdsEndpoint) {
		return { ok: false, pdsEndpoint: null, resolveMethod };
	}

	const expectedEndpoint = `https://${expectedPdsHostname}`;
	const matches =
		resolved.pdsEndpoint === expectedEndpoint ||
		resolved.pdsEndpoint === expectedPdsHostname;

	return {
		ok: matches,
		pdsEndpoint: resolved.pdsEndpoint,
		resolveMethod,
	};
}

/**
 * Count the blobs that imported records reference but that have not been
 * uploaded.
 */
export async function countMissingBlobs(client: PDSClient): Promise<number> {
	const missing = new Set<string>();
	let cursor: string | undefined;
	do {
		const page = await client.listMissingBlobs(500, cursor);
		for (const blob of page.blobs) {
			missing.add(blob.cid);
		}
		cursor = page.cursor;
	} while (cursor);
	return missing.size;
}

/**
 * Check that every blob referenced by the imported repo has been uploaded.
 *
 * `expectedBlobs` counts blobs referenced by records at import time, while
 * `importedBlobs` counts every blob uploaded since, so the two only compare
 * until the account takes new uploads. `missingBlobs` comes from
 * `countMissingBlobs`.
 */
export function checkBlobsImported(
	status: MigrationStatus,
	missingBlobs: number,
): CheckResult {
	if (missingBlobs > 0) {
		return {
			ok: false,
			message: `${missingBlobs} of ${status.expectedBlobs} migrated blobs missing`,
			detail: "Run 'pds migrate' to import missing blobs before activating",
		};
	}
	return {
		ok: true,
		message: `All ${status.expectedBlobs} migrated blobs imported`,
	};
}

/**
 * Check that repository data exists and is properly initialised
 */
export function checkRepoInitialised(status: MigrationStatus): CheckResult {
	if (!status.repoCommit) {
		return {
			ok: false,
			message: "No repo data imported",
			detail: "Run 'pds migrate' to import your repository first",
		};
	}
	if (status.indexedRecords === 0) {
		return {
			ok: false,
			message: "Repository has no indexed records",
			detail: "Run 'pds migrate' to import your repository",
		};
	}
	return {
		ok: true,
		message: `${status.repoBlocks.toLocaleString()} blocks, ${status.indexedRecords.toLocaleString()} records`,
	};
}

/**
 * Check that repo is complete for activation (combines blob and repo checks)
 */
export async function checkRepoComplete(
	client: PDSClient,
	status: MigrationStatus,
): Promise<CheckResult> {
	// First check repo is initialised
	const repoCheck = checkRepoInitialised(status);
	if (!repoCheck.ok) {
		return repoCheck;
	}

	// Then check blobs if there are any expected
	if (status.expectedBlobs > 0) {
		const blobCheck = checkBlobsImported(
			status,
			await countMissingBlobs(client),
		);
		if (!blobCheck.ok) {
			return blobCheck;
		}
	}

	return {
		ok: true,
		message: `${status.repoBlocks} blocks, ${status.importedBlobs} blobs`,
	};
}

/**
 * Check if profile is indexed by AppView
 */
export async function checkAppViewIndexing(
	client: PDSClient,
	did: string,
): Promise<CheckResult> {
	const isIndexed = await client.checkAppViewIndexing(did);
	if (!isIndexed) {
		return {
			ok: false,
			message: "Profile not found on AppView",
			detail: "This may be normal for new accounts",
		};
	}
	return {
		ok: true,
		message: "Profile indexed by AppView",
	};
}
