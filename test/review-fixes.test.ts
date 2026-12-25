import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { LiveKitMediaApi } from '../credentials/LiveKitMediaApi.credentials';
import {
	buildStartEgress,
	buildUpdateStreamBody,
	redactSecrets,
	twirpErrorMessage,
} from '../nodes/LiveKitMedia/GenericFunctions';
import { LiveKitMedia } from '../nodes/LiveKitMedia/LiveKitMedia.node';
import { egressFields, egressOperations } from '../nodes/LiveKitMedia/resources/egress';

const file = { type: 'file' as const, fileType: 'MP4' as const };

describe('egress options only where they apply', () => {
	it('refuses an option the chosen recording would ignore', () => {
		expect(() =>
			buildStartEgress('participant', { roomName: 'r', identity: 'p', audioOnly: true }, file),
		).toThrow('Audio Only works only with Record Room and Record Web Page');
		expect(() =>
			buildStartEgress('web', { url: 'https://example.com', layout: 'grid' }, file),
		).toThrow('Layout works only with Record Room');
		expect(() =>
			buildStartEgress('roomComposite', { roomName: 'r', screenShare: true }, file),
		).toThrow('Screen Share works only with Record Participant');
		expect(() =>
			buildStartEgress(
				'trackComposite',
				{ roomName: 'r', audioTrackId: 'TR_a', videoOnly: true },
				file,
			),
		).toThrow('Video Only works only with Record Room and Record Web Page');
	});

	it('still accepts the options when they are off', () => {
		expect(() =>
			buildStartEgress(
				'participant',
				{ roomName: 'r', identity: 'p', audioOnly: false, layout: '' },
				file,
			),
		).not.toThrow();
	});

	it('shows each option only for the recordings that use it', () => {
		const options = egressFields.find((f) => f.name === 'egressOptions')?.options as Array<{
			name: string;
			displayOptions?: { show?: Record<string, unknown> };
		}>;
		const shownFor = (name: string) =>
			options.find((o) => o.name === name)?.displayOptions?.show?.['/operation'];
		expect(shownFor('audioOnly')).toEqual(['startRoomComposite', 'startWeb']);
		expect(shownFor('videoOnly')).toEqual(['startRoomComposite', 'startWeb']);
		expect(shownFor('layout')).toEqual(['startRoomComposite']);
		expect(shownFor('screenShare')).toEqual(['startParticipant']);
		expect(shownFor('preset')).toBeUndefined();
	});
});

describe('stream keys never survive redaction', () => {
	it('hides a key followed by a slash and the password in the URL', () => {
		const out = redactSecrets({
			stream_results: [
				{ url: 'rtmp://a.rtmp.youtube.com/live2/KEY1/' },
				{ url: 'rtmp://user:PASS@host.example/app/KEY2' },
			],
		});
		const text = JSON.stringify(out);
		expect(text).not.toContain('KEY1');
		expect(text).not.toContain('KEY2');
		expect(text).not.toContain('PASS');
	});

	it('hides stream URLs quoted in free-text fields', () => {
		const out = redactSecrets({
			egress_id: 'EG_1',
			error: 'could not connect to rtmp://a.rtmp.youtube.com/live2/KEY3 (timeout)',
			details: 'srt://srt.example:9000?streamid=KEY4 failed',
		});
		const text = JSON.stringify(out);
		expect(text).not.toContain('KEY3');
		expect(text).not.toContain('KEY4');
		expect(out.error).toContain('rtmp://a.rtmp.youtube.com/live2/[hidden]');
	});

	it('hides them in LiveKit error messages', () => {
		const message = twirpErrorMessage(400, {
			code: 'invalid_argument',
			msg: 'bad url rtmp://host.example/live/KEY5',
		});
		expect(message).not.toContain('KEY5');
	});

	it('keeps the ingress URL and stream key', () => {
		const ingress = { url: 'rtmps://demo.rtmp.livekit.cloud/x', stream_key: 'SK_1' };
		expect(redactSecrets(ingress)).toEqual(ingress);
	});
});

describe('other secrets in Get Many results', () => {
	it('hides webhook signing keys, proxy passwords and websocket URLs', () => {
		const out = redactSecrets({
			webhooks: [{ url: 'https://hooks.example', signing_key: 'SIGN1' }],
			room_composite: {
				file_outputs: [{ s3: { proxy: { url: 'http://proxy', username: 'u', password: 'PW1' } } }],
			},
			track: { websocket_url: 'wss://sink.example/ws?token=TOK1' },
		});
		const text = JSON.stringify(out);
		for (const secret of ['SIGN1', 'PW1', 'TOK1']) expect(text).not.toContain(secret);
	});
});

describe('the credential stays on its server', () => {
	const credential = new LiveKitMediaApi();
	const creds = { serverUrl: 'wss://demo.livekit.cloud', apiKey: 'APIkey', apiSecret: 'secret' };

	it('refuses to sign a request for another host', async () => {
		await expect(
			credential.authenticate(creds, { url: 'https://attacker.example/x', method: 'POST' }),
		).rejects.toThrow('only be used with its Server URL');
	});

	it('signs relative URLs and absolute URLs on its own server', async () => {
		await expect(
			credential.authenticate(creds, { url: '/twirp/livekit.Egress/ListEgress' }),
		).resolves.toBeTruthy();
		await expect(
			credential.authenticate(creds, {
				url: 'https://demo.livekit.cloud/twirp/livekit.Egress/ListEgress',
			}),
		).resolves.toBeTruthy();
	});
});

describe('Update Stream with a hidden key', () => {
	it('explains that the full URL is needed', () => {
		expect(() =>
			buildUpdateStreamBody('EG_1', '', 'rtmp://a.rtmp.youtube.com/live2/[hidden]'),
		).toThrow('the full URL with its stream key');
	});
});

describe('action names', () => {
	it('has no split words', () => {
		const ops = egressOperations.options as Array<{ action?: string }>;
		for (const op of ops) expect(op.action).not.toMatch(/ur ls/);
	});
});

describe('Get Many follows pages', () => {
	it('fetches every page of egresses', async () => {
		const replies = [
			{ items: [{ egress_id: 'EG_1' }], next_page_token: { token: 'p2' } },
			{ items: [{ egress_id: 'EG_2' }], next_page_token: { token: '' } },
		];
		const httpRequestWithAuthentication = vi.fn(async () => ({
			statusCode: 200,
			body: replies.shift(),
			headers: {},
		}));
		const params: Record<string, unknown> = { resource: 'egress', operation: 'getMany' };
		const ctx = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name in params ? params[name] : fallback,
			getNode: () => ({ name: 'n', type: 't', typeVersion: 1, position: [0, 0], parameters: {} }),
			continueOnFail: () => false,
			helpers: { httpRequestWithAuthentication },
		} as unknown as IExecuteFunctions;
		const [out] = await new LiveKitMedia().execute.call(ctx);
		expect(out.map((item) => item.json.egress_id)).toEqual(['EG_1', 'EG_2']);
		const second = (
			httpRequestWithAuthentication.mock.calls[1] as unknown[]
		)[1] as IHttpRequestOptions;
		expect(second.body).toEqual({ pageToken: { token: 'p2' } });
	});
});
