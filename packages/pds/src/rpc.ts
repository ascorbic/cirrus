/**
 * Type a pipelined RPC call as disposable, so a `using` declaration can
 * release the stub it resolves to.
 *
 * Each call to one of the account Durable Object's facets (`repo()`,
 * `account()`, `authStore()`) hands the caller a new stub, which the caller
 * should dispose when it is done with it; workerd warns when one is garbage
 * collected undisposed. Disposing the call's promise disposes its result,
 * so `using repoFacet = disposable(accountDO.repo())` keeps calls on it
 * pipelined. The runtime's RPC promises have `Symbol.dispose`, but
 * workers-types doesn't declare it, so this only changes the type.
 */
export function disposable<T extends object>(rpcPromise: T): T & Disposable {
	return rpcPromise as T & Disposable;
}
