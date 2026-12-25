import { isLoopbackHost } from "@atproto/oauth-types";

/**
 * Check a requested redirect URI against the URIs a client registered.
 *
 * Matching is exact, except that a loopback URI registered without a port
 * allows any port: native apps and CLIs listen on an ephemeral port that they
 * can't know when they publish their metadata.
 * @see https://datatracker.ietf.org/doc/html/rfc8252#section-7.3
 */
export function isRegisteredRedirectUri(
	registeredUris: readonly string[],
	requestedUri: string,
): boolean {
	return registeredUris.some(
		(registeredUri) =>
			registeredUri === requestedUri ||
			matchesLoopbackUri(registeredUri, requestedUri),
	);
}

function matchesLoopbackUri(
	registeredUri: string,
	requestedUri: string,
): boolean {
	try {
		const registered = new URL(registeredUri);
		if (!isLoopbackHost(registered.hostname) || registered.port) {
			return false;
		}
		const requested = new URL(requestedUri);
		requested.port = "";
		return requested.href === registered.href;
	} catch {
		return false;
	}
}
