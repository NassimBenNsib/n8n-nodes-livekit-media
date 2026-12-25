import { describe, expect, it } from 'vitest';
import { LiveKitMediaApi } from '../credentials/LiveKitMediaApi.credentials';
import { GRANT_HEADER } from '../nodes/LiveKitMedia/GenericFunctions';

function payload(authorization: unknown) {
	const token = String(authorization).replace(/^Bearer /, '');
	return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

const credentials = {
	serverUrl: 'wss://demo.livekit.cloud',
	apiKey: 'APIkey',
	apiSecret: 'secret',
};

describe('LiveKitMediaApi', () => {
	const credential = new LiveKitMediaApi();

	it('has its own name, so it never clashes with another LiveKit package', () => {
		expect(credential.name).toBe('liveKitMediaApi');
		expect(credential.properties.map((p) => p.name)).toEqual([
			'serverUrl',
			'apiKey',
			'apiSecret',
			's3Notice',
			's3AccessKey',
			's3Secret',
			's3Region',
			's3Bucket',
			's3Endpoint',
			's3ForcePathStyle',
		]);
		for (const name of ['apiKey', 'apiSecret', 's3AccessKey', 's3Secret']) {
			expect(credential.properties.find((p) => p.name === name)?.typeOptions?.password).toBe(true);
		}
		for (const name of ['s3AccessKey', 's3Secret', 's3Bucket']) {
			expect(credential.properties.find((p) => p.name === name)?.required).toBeFalsy();
		}
	});

	it('signs each request with only the grant it asks for, and sets the API base', async () => {
		const options = await credential.authenticate(credentials, {
			url: '/twirp/livekit.Ingress/ListIngress',
			headers: { [GRANT_HEADER]: 'ingressAdmin', 'Content-Type': 'application/json' },
		});
		expect(options.baseURL).toBe('https://demo.livekit.cloud');
		const headers = options.headers as Record<string, unknown>;
		expect(headers[GRANT_HEADER]).toBeUndefined();
		expect(headers['Content-Type']).toBe('application/json');
		expect(payload(headers.Authorization)).toMatchObject({
			video: { ingressAdmin: true },
			iss: 'APIkey',
		});
	});

	it('defaults to the recording grant, for the credential test', async () => {
		const options = await credential.authenticate(credentials, {
			url: '/twirp/livekit.Egress/ListEgress',
		});
		expect(payload((options.headers as Record<string, unknown>).Authorization).video).toEqual({
			roomRecord: true,
		});
		expect(credential.test.request.url).toBe('/twirp/livekit.Egress/ListEgress');
	});

	it('cannot be talked into a wider grant', async () => {
		const options = await credential.authenticate(credentials, {
			url: '/x',
			headers: { [GRANT_HEADER]: 'roomAdmin' },
		});
		expect(payload((options.headers as Record<string, unknown>).Authorization).video).toEqual({
			roomRecord: true,
		});
	});
});
