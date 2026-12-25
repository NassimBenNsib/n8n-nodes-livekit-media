import { createHmac } from 'node:crypto';

export interface SignOptions {
	/** Lifetime of the token. LiveKit's server API needs it only for the one request. */
	ttlSeconds?: number;
	/** Current time in milliseconds, for tests. */
	now?: number;
}

function base64url(value: string | Buffer): string {
	return Buffer.from(value).toString('base64url');
}

/**
 * Signs a LiveKit access token (an HS256 JWT) with the API key as issuer. It may be used from
 * 5 seconds ago, to absorb clock skew, until the end of its lifetime.
 */
export function signToken(
	claims: Record<string, unknown>,
	apiKey: string,
	apiSecret: string,
	options: SignOptions = {},
): string {
	if (!apiKey) throw new Error('The LiveKit API key is missing');
	if (!apiSecret) throw new Error('The LiveKit API secret is missing');
	const now = Math.floor((options.now ?? Date.now()) / 1000);
	const head = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
	const body = base64url(
		JSON.stringify({ ...claims, iss: apiKey, nbf: now - 5, exp: now + (options.ttlSeconds ?? 60) }),
	);
	const signature = createHmac('sha256', apiSecret).update(`${head}.${body}`).digest('base64url');
	return `${head}.${body}.${signature}`;
}
