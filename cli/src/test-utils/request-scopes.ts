/**
 * Gives each concurrent test its own namespace on a shared mock server.
 *
 * A test registers its state and points the CLI at the returned path prefix
 * (`/scope/<id>`). The server's handler calls `take(url)` to find the owning
 * test's state; it strips the prefix, so handlers and recorded requests see
 * the paths the real API serves.
 */
export class RequestScopes<S> {
	private readonly scopes = new Map<string, S>();

	add(state: S): string {
		const id = String(this.scopes.size);
		this.scopes.set(id, state);
		return `/scope/${id}`;
	}

	take(url: URL): S {
		const match = /^\/scope\/(\d+)(\/.*)$/.exec(url.pathname);
		const state = match ? this.scopes.get(match[1]) : undefined;
		if (!match || !state) {
			throw new Error(`Request outside any test scope: ${url.pathname}`);
		}
		url.pathname = match[2];
		return state;
	}
}
