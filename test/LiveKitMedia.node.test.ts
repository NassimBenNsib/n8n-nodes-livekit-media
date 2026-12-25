import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { GRANT_HEADER } from '../nodes/LiveKitMedia/GenericFunctions';
import { LiveKitMedia } from '../nodes/LiveKitMedia/LiveKitMedia.node';

type Reply = { statusCode?: number; body: unknown };

const mediaCredential = {
	serverUrl: 'wss://demo.livekit.cloud',
	apiKey: 'APIkey',
	apiSecret: 'secret',
	s3AccessKey: 'AKIAEXAMPLE',
	s3Secret: 's3-secret-value',
	s3Region: 'eu-west-3',
	s3Bucket: 'recordings',
	s3Endpoint: '',
	s3ForcePathStyle: false,
};

function context(
	params: Record<string, unknown>,
	replies: Reply[],
	options: { continueOnFail?: boolean; credential?: Record<string, unknown> } = {},
) {
	const queue = [...replies];
	const httpRequestWithAuthentication = vi.fn(async (...args: [string, IHttpRequestOptions]) => {
		expect(args[0]).toBe('liveKitMediaApi');
		const reply = queue.shift() ?? { statusCode: 500, body: {} };
		return { statusCode: reply.statusCode ?? 200, body: reply.body, headers: {} };
	});
	const getCredentials = vi.fn(async (name: string) => {
		if (name === 'liveKitMediaApi') return options.credential ?? mediaCredential;
		throw new Error(`unexpected credential ${name}`);
	});
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getCredentials,
		getNode: () => ({
			name: 'LiveKit Media',
			type: 'liveKitMedia',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		continueOnFail: () => options.continueOnFail ?? false,
		helpers: { httpRequestWithAuthentication },
	} as unknown as IExecuteFunctions;
	const request = (index = 0) =>
		httpRequestWithAuthentication.mock.calls[index][1] as IHttpRequestOptions;
	return { ctx, request, httpRequestWithAuthentication, getCredentials };
}

const node = new LiveKitMedia();

describe('LiveKitMedia node', () => {
	it('is usable as an AI agent tool and uses the media credentials', () => {
		expect(node.description.usableAsTool).toBe(true);
		expect(node.description.credentials?.map((c) => c.name)).toEqual(['liveKitMediaApi']);
	});

	it('records a room to S3 with the recording grant, and hides the storage keys in the result', async () => {
		const { ctx, request, httpRequestWithAuthentication } = context(
			{
				resource: 'egress',
				operation: 'startRoomComposite',
				roomName: 'demo',
				outputType: 'file',
				fileType: 'MP4',
				filepath: 'rooms/{room_name}.mp4',
				storage: 's3',
				egressOptions: { layout: 'grid', preset: 'H264_720P_30' },
			},
			[
				{
					body: {
						egress_id: 'EG_1',
						status: 'EGRESS_STARTING',
						room_composite: {
							file_outputs: [{ s3: { access_key: 'AKIAEXAMPLE', secret: 's3-secret-value' } }],
						},
					},
				},
			],
		);

		const [[item]] = await node.execute.call(ctx);

		expect(httpRequestWithAuthentication.mock.calls[0][0]).toBe('liveKitMediaApi');
		expect(request()).toMatchObject({
			method: 'POST',
			url: '/twirp/livekit.Egress/StartRoomCompositeEgress',
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			headers: { [GRANT_HEADER]: 'roomRecord' },
			body: {
				roomName: 'demo',
				layout: 'grid',
				preset: 'H264_720P_30',
				fileOutputs: [
					{
						fileType: 'MP4',
						filepath: 'rooms/{room_name}.mp4',
						s3: {
							accessKey: 'AKIAEXAMPLE',
							secret: 's3-secret-value',
							region: 'eu-west-3',
							bucket: 'recordings',
						},
					},
				],
			},
		});
		expect(item.json).toEqual({
			egress_id: 'EG_1',
			status: 'EGRESS_STARTING',
			room_composite: { file_outputs: [{ s3: { access_key: '[hidden]', secret: '[hidden]' } }] },
		});
	});

	it('names the missing S3 fields of the credential', async () => {
		const { ctx, httpRequestWithAuthentication } = context(
			{
				resource: 'egress',
				operation: 'startRoomComposite',
				roomName: 'demo',
				outputType: 'file',
				storage: 's3',
			},
			[],
			{ credential: { ...mediaCredential, s3Secret: '', s3Bucket: '' } },
		);
		await expect(node.execute.call(ctx)).rejects.toThrow(/S3 Secret Access Key, S3 Bucket/);
		expect(httpRequestWithAuthentication).not.toHaveBeenCalled();
	});

	it('does not read the S3 fields when the server stores the file', async () => {
		const { ctx, request, getCredentials } = context(
			{
				resource: 'egress',
				operation: 'startWeb',
				url: 'https://example.com',
				outputType: 'file',
				storage: 'server',
			},
			[{ body: { egressId: 'EG_2' } }],
		);
		await node.execute.call(ctx);
		expect(getCredentials).not.toHaveBeenCalled();
		expect(request().body).toEqual({ url: 'https://example.com', fileOutputs: [{}] });
	});

	it('streams a participant to RTMP', async () => {
		const { ctx, request } = context(
			{
				resource: 'egress',
				operation: 'startParticipant',
				roomName: 'demo',
				identity: 'alice',
				outputType: 'stream',
				streamUrls: 'rtmp://a.rtmp.youtube.com/live2/key-1',
			},
			[{ body: { egressId: 'EG_3' } }],
		);
		await node.execute.call(ctx);
		expect(request()).toMatchObject({
			url: '/twirp/livekit.Egress/StartParticipantEgress',
			body: {
				roomName: 'demo',
				identity: 'alice',
				streamOutputs: [{ protocol: 'RTMP', urls: ['rtmp://a.rtmp.youtube.com/live2/key-1'] }],
			},
		});
	});

	it('returns one item per egress from Get Many', async () => {
		const { ctx, request } = context(
			{ resource: 'egress', operation: 'getMany', filters: { roomName: 'demo', active: true } },
			[{ body: { items: [{ egress_id: 'EG_1' }, { egress_id: 'EG_2' }] } }],
		);
		const [items] = await node.execute.call(ctx);
		expect(request()).toMatchObject({
			url: '/twirp/livekit.Egress/ListEgress',
			body: { roomName: 'demo', active: true },
		});
		expect(items.map((i) => i.json)).toEqual([{ egress_id: 'EG_1' }, { egress_id: 'EG_2' }]);
	});

	it('returns nothing from Get Many when there is no egress', async () => {
		const { ctx } = context({ resource: 'egress', operation: 'getMany', filters: {} }, [
			{ body: {} },
		]);
		const [items] = await node.execute.call(ctx);
		expect(items).toEqual([]);
	});

	it('stops an egress, updates its layout and its streams', async () => {
		for (const [params, url, body] of [
			[{ operation: 'stop', egressId: 'EG_1' }, 'StopEgress', { egressId: 'EG_1' }],
			[
				{ operation: 'updateLayout', egressId: 'EG_1', layout: 'speaker' },
				'UpdateLayout',
				{ egressId: 'EG_1', layout: 'speaker' },
			],
			[
				{ operation: 'updateStream', egressId: 'EG_1', addUrls: 'rtmp://a/x', removeUrls: '' },
				'UpdateStream',
				{ egressId: 'EG_1', addOutputUrls: ['rtmp://a/x'], removeOutputUrls: [] },
			],
		] as const) {
			const { ctx, request } = context({ resource: 'egress', ...params }, [
				{ body: { egressId: 'EG_1' } },
			]);
			await node.execute.call(ctx);
			expect(request()).toMatchObject({ url: `/twirp/livekit.Egress/${url}`, body });
		}
	});

	it('creates an ingress with the ingress grant and returns its stream key', async () => {
		const { ctx, request } = context(
			{
				resource: 'ingress',
				operation: 'create',
				inputType: 'RTMP_INPUT',
				roomName: 'demo',
				participantIdentity: 'obs',
				ingressName: 'OBS',
				additionalFields: { participantName: 'Studio', enableTranscoding: true },
			},
			[{ body: { ingress_id: 'IN_1', url: 'rtmps://x.rtmp.livekit.cloud/x', stream_key: 'sk_1' } }],
		);
		const [[item]] = await node.execute.call(ctx);
		expect(request()).toMatchObject({
			url: '/twirp/livekit.Ingress/CreateIngress',
			headers: { [GRANT_HEADER]: 'ingressAdmin' },
			body: {
				inputType: 'RTMP_INPUT',
				name: 'OBS',
				roomName: 'demo',
				participantIdentity: 'obs',
				participantName: 'Studio',
				enableTranscoding: true,
			},
		});
		expect(item.json.stream_key).toBe('sk_1');
	});

	it('updates, lists and deletes ingresses', async () => {
		for (const [params, url, body, reply] of [
			[
				{ operation: 'update', ingressId: 'IN_1', updateFields: { enabled: false } },
				'UpdateIngress',
				{ ingressId: 'IN_1', enabled: false },
				{ ingress_id: 'IN_1' },
			],
			[
				{ operation: 'getMany', filters: { roomName: 'demo' } },
				'ListIngress',
				{ roomName: 'demo' },
				{ items: [{ ingress_id: 'IN_1' }] },
			],
			[
				{ operation: 'delete', ingressId: 'IN_1' },
				'DeleteIngress',
				{ ingressId: 'IN_1' },
				{ ingress_id: 'IN_1' },
			],
		] as const) {
			const { ctx, request } = context({ resource: 'ingress', ...params }, [{ body: reply }]);
			const [[item]] = await node.execute.call(ctx);
			expect(request()).toMatchObject({ url: `/twirp/livekit.Ingress/${url}`, body });
			expect(item.json.ingress_id).toBe('IN_1');
		}
	});

	it("fails with LiveKit's own error message", async () => {
		const { ctx } = context({ resource: 'egress', operation: 'stop', egressId: 'EG_x' }, [
			{ statusCode: 404, body: { code: 'not_found', msg: 'egress does not exist' } },
		]);
		await expect(node.execute.call(ctx)).rejects.toThrow(
			'LiveKit: egress does not exist (not_found, HTTP 404)',
		);
	});

	it('keeps going with the error on the item when Continue On Fail is on', async () => {
		const { ctx } = context(
			{ resource: 'egress', operation: 'stop', egressId: 'EG_x' },
			[{ statusCode: 404, body: { code: 'not_found', msg: 'egress does not exist' } }],
			{ continueOnFail: true },
		);
		const [[item]] = await node.execute.call(ctx);
		expect(item.json.error).toBe('LiveKit: egress does not exist (not_found, HTTP 404)');
	});

	it('refuses bad input before calling LiveKit', async () => {
		const { ctx, httpRequestWithAuthentication } = context(
			{
				resource: 'egress',
				operation: 'startRoomComposite',
				roomName: 'demo',
				outputType: 'stream',
				streamUrls: 'https://x',
			},
			[],
		);
		await expect(node.execute.call(ctx)).rejects.toThrow(/rtmp/);
		expect(httpRequestWithAuthentication).not.toHaveBeenCalled();
	});
});
