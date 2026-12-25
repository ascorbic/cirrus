import { afterEach, describe, expect, it, vi } from "vitest";
import { env, runInDurableObject, worker } from "./helpers";
import type { AccountDurableObject } from "../src/account-do";

type Facet = "repo" | "account" | "authStore";

/**
 * Every call to one of the account Durable Object's facets hands the Worker
 * a new stub. One the Worker never disposes lives until the request ends,
 * and workerd logs "An RPC stub was not disposed properly" when it garbage
 * collects one, so any request that leaves one behind puts that warning in
 * `wrangler dev` and the Worker's logs. An RpcTarget's disposer runs once
 * the last stub to it is released, so these tests watch for it while the
 * test's own request is still running.
 */
describe("account facet stubs", () => {
	const stub = env.ACCOUNT.get(env.ACCOUNT.idFromName("account"));
	let watched: Facet | undefined;

	async function watchDisposal(facet: Facet) {
		const disposed = vi.fn();
		await runInDurableObject(stub, async (instance: AccountDurableObject) => {
			Object.assign(await instance[facet](), { [Symbol.dispose]: disposed });
		});
		watched = facet;
		return disposed;
	}

	afterEach(async () => {
		const facet = watched;
		if (!facet) return;
		watched = undefined;
		await runInDurableObject(stub, async (instance: AccountDurableObject) => {
			delete ((await instance[facet]()) as Partial<Disposable>)[Symbol.dispose];
		});
	});

	it.each([
		["repo", "/xrpc/com.atproto.repo.describeRepo?repo=did:web:pds.test"],
		["account", "/.well-known/did.json"],
		["authStore", "/.well-known/oauth-authorization-server"],
	] as const)(
		"releases the %s facet before the request ends",
		async (facet, path) => {
			const disposed = await watchDisposal(facet);

			const response = await worker.fetch(
				new Request(`http://pds.test${path}`),
				env,
			);
			expect(response.status).toBe(200);
			await response.arrayBuffer();

			await vi.waitFor(() => expect(disposed).toHaveBeenCalled(), {
				timeout: 2000,
			});
		},
	);
});
