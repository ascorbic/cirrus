import type { AccountDurableObject } from "./account-do";

type Facet = "repo" | "account" | "authStore";
type Stub = DurableObjectStub<AccountDurableObject>;

/**
 * The account Durable Object's stub, typed as the runtime behaves.
 *
 * Each call to one of its facets (`repo()`, `account()`, `authStore()`)
 * hands the caller a new stub, which the caller should dispose when it is
 * done with it; workerd warns when one is garbage collected undisposed.
 * The promise a call returns is disposable, and disposing it disposes the
 * stub it resolves to, so `using repoFacet = accountDO.repo()` releases the
 * stub while calls on it stay pipelined. workers-types declares the
 * resolved stub as `Disposable` but not the promise, so this adds it.
 */
export type AccountStub = Omit<Stub, Facet> & {
	[F in Facet]: () => ReturnType<Stub[F]> & Disposable;
};

/**
 * A stub as workers-types has it, typed as the runtime behaves.
 *
 * The one place the two are reconciled, so nothing else needs a cast. It
 * can go, with `AccountStub`, once workers-types declares the promise a
 * stub-returning RPC call gives back as `Disposable`.
 */
export function accountStub(stub: Stub): AccountStub {
	return stub as AccountStub;
}
