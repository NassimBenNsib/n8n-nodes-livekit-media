import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signToken } from '../nodes/LiveKitMedia/token';

function decode(part: string) {
	return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

describe('signToken', () => {
	const now = 1_766_000_000_000;

	it('signs an HS256 JWT with the grant, issuer and a short lifetime', () => {
		const token = signToken({ video: { roomRecord: true } }, 'APIkey', 'secret', { now });
		const [head, body, signature] = token.split('.');
		expect(decode(head)).toEqual({ alg: 'HS256', typ: 'JWT' });
		expect(decode(body)).toEqual({
			video: { roomRecord: true },
			iss: 'APIkey',
			nbf: 1_766_000_000 - 5,
			exp: 1_766_000_000 + 60,
		});
		const expected = createHmac('sha256', 'secret').update(`${head}.${body}`).digest('base64url');
		expect(signature).toBe(expected);
	});

	it('takes another lifetime', () => {
		const token = signToken({ video: { ingressAdmin: true } }, 'k', 's', { now, ttlSeconds: 10 });
		expect(decode(token.split('.')[1]).exp).toBe(1_766_000_010);
	});

	it('refuses to sign without a key or secret', () => {
		expect(() => signToken({}, '', 's')).toThrow(/API key/);
		expect(() => signToken({}, 'k', '')).toThrow(/API secret/);
	});
});
