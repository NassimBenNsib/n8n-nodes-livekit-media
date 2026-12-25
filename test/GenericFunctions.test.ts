import { describe, expect, it } from 'vitest';
import {
	buildCreateIngressBody,
	buildListEgressBody,
	buildOutputs,
	buildStartEgress,
	buildUpdateIngressBody,
	buildUpdateStreamBody,
	claimsFor,
	parseUrlList,
	redactSecrets,
	serverBase,
	twirpErrorMessage,
	type S3Storage,
} from '../nodes/LiveKitMedia/GenericFunctions';

const s3: S3Storage = {
	accessKey: 'AKIAEXAMPLE',
	secret: 's3-secret-value',
	region: 'eu-west-3',
	endpoint: '',
	bucket: 'recordings',
	forcePathStyle: false,
};

describe('serverBase', () => {
	it('turns a LiveKit URL into the API base', () => {
		expect(serverBase('wss://my-project.livekit.cloud/')).toBe('https://my-project.livekit.cloud');
		expect(serverBase(' ws://localhost:7880 ')).toBe('http://localhost:7880');
		expect(serverBase('https://lk.example.com//')).toBe('https://lk.example.com');
	});

	it('refuses anything else', () => {
		for (const bad of ['', 'lk.example.com', 'ftp://lk.example.com', 'https://']) {
			expect(() => serverBase(bad)).toThrow(/Server URL/);
		}
	});
});

describe('claimsFor', () => {
	it('grants only what an operation needs', () => {
		expect(claimsFor('roomRecord')).toEqual({ video: { roomRecord: true } });
		expect(claimsFor('ingressAdmin')).toEqual({ video: { ingressAdmin: true } });
	});

	it('falls back to roomRecord and never grants anything else', () => {
		expect(claimsFor(undefined)).toEqual({ video: { roomRecord: true } });
		expect(claimsFor('roomAdmin')).toEqual({ video: { roomRecord: true } });
	});
});

describe('parseUrlList', () => {
	it('splits on commas and line breaks and drops blanks', () => {
		expect(parseUrlList(' rtmp://a/live/1 ,\nrtmps://b/x/2\n\n')).toEqual([
			'rtmp://a/live/1',
			'rtmps://b/x/2',
		]);
		expect(parseUrlList('')).toEqual([]);
	});
});

describe('buildOutputs', () => {
	it('builds an MP4 file output stored in S3', () => {
		expect(
			buildOutputs({ type: 'file', fileType: 'MP4', filepath: 'rooms/{room_name}-{time}.mp4' }, s3),
		).toEqual({
			fileOutputs: [
				{
					fileType: 'MP4',
					filepath: 'rooms/{room_name}-{time}.mp4',
					s3: {
						accessKey: 'AKIAEXAMPLE',
						secret: 's3-secret-value',
						region: 'eu-west-3',
						bucket: 'recordings',
					},
				},
			],
		});
	});

	it('leaves storage to the server when none is given', () => {
		expect(buildOutputs({ type: 'file', fileType: 'OGG' })).toEqual({
			fileOutputs: [{ fileType: 'OGG' }],
		});
	});

	it('passes an S3-compatible endpoint and path style', () => {
		const out = buildOutputs(
			{ type: 'file' },
			{ ...s3, endpoint: 'https://r2.example.com', forcePathStyle: true },
		);
		expect(out.fileOutputs?.[0].s3).toMatchObject({
			endpoint: 'https://r2.example.com',
			forcePathStyle: true,
		});
	});

	it('builds an RTMP stream output, without storage', () => {
		expect(
			buildOutputs({ type: 'stream', streamUrls: 'rtmp://a.rtmp.youtube.com/live2/key-1' }, s3),
		).toEqual({
			streamOutputs: [{ protocol: 'RTMP', urls: ['rtmp://a.rtmp.youtube.com/live2/key-1'] }],
		});
	});

	it('builds an SRT stream output', () => {
		expect(
			buildOutputs({ type: 'stream', streamUrls: 'srt://ingest.example.com:9000' })
				.streamOutputs?.[0],
		).toEqual({
			protocol: 'SRT',
			urls: ['srt://ingest.example.com:9000'],
		});
	});

	it('refuses stream URLs that are missing, mixed or not RTMP/SRT', () => {
		expect(() => buildOutputs({ type: 'stream', streamUrls: '' })).toThrow(
			/at least one stream URL/,
		);
		expect(() => buildOutputs({ type: 'stream', streamUrls: 'https://x/y' })).toThrow(/rtmp/);
		expect(() => buildOutputs({ type: 'stream', streamUrls: 'rtmp://a/b, srt://c:1' })).toThrow(
			/same protocol/,
		);
	});

	it('builds an HLS segment output', () => {
		expect(
			buildOutputs(
				{
					type: 'segments',
					filenamePrefix: 'live/room',
					playlistName: 'index.m3u8',
					segmentDuration: 4,
				},
				s3,
			),
		).toEqual({
			segmentOutputs: [
				{
					protocol: 'HLS_PROTOCOL',
					filenamePrefix: 'live/room',
					playlistName: 'index.m3u8',
					segmentDuration: 4,
					s3: {
						accessKey: 'AKIAEXAMPLE',
						secret: 's3-secret-value',
						region: 'eu-west-3',
						bucket: 'recordings',
					},
				},
			],
		});
	});
});

describe('buildStartEgress', () => {
	const file = { type: 'file' as const, fileType: 'MP4' as const };

	it('starts a room composite egress with layout and preset', () => {
		expect(
			buildStartEgress(
				'roomComposite',
				{ roomName: 'demo', layout: 'speaker', preset: 'H264_1080P_30' },
				file,
			),
		).toEqual({
			method: 'StartRoomCompositeEgress',
			body: {
				roomName: 'demo',
				layout: 'speaker',
				preset: 'H264_1080P_30',
				fileOutputs: [{ fileType: 'MP4' }],
			},
		});
	});

	it('sends audio only and video only only when set', () => {
		const { body } = buildStartEgress(
			'roomComposite',
			{ roomName: 'demo', audioOnly: true, videoOnly: false },
			file,
		);
		expect(body).toEqual({ roomName: 'demo', audioOnly: true, fileOutputs: [{ fileType: 'MP4' }] });
	});

	it('starts a web egress for an http(s) page', () => {
		expect(buildStartEgress('web', { url: 'https://example.com/scoreboard' }, file)).toEqual({
			method: 'StartWebEgress',
			body: { url: 'https://example.com/scoreboard', fileOutputs: [{ fileType: 'MP4' }] },
		});
		expect(() => buildStartEgress('web', { url: 'file:///etc/passwd' }, file)).toThrow(/http/);
	});

	it('starts a participant egress', () => {
		expect(
			buildStartEgress(
				'participant',
				{ roomName: 'demo', identity: 'alice', screenShare: true },
				file,
			).body,
		).toEqual({
			roomName: 'demo',
			identity: 'alice',
			screenShare: true,
			fileOutputs: [{ fileType: 'MP4' }],
		});
	});

	it('starts a track composite egress', () => {
		const { method, body } = buildStartEgress(
			'trackComposite',
			{ roomName: 'demo', audioTrackId: 'TR_a', videoTrackId: 'TR_v' },
			file,
		);
		expect(method).toBe('StartTrackCompositeEgress');
		expect(body).toMatchObject({ roomName: 'demo', audioTrackId: 'TR_a', videoTrackId: 'TR_v' });
	});

	it('exports one track to a file', () => {
		expect(
			buildStartEgress(
				'track',
				{ roomName: 'demo', trackId: 'TR_a' },
				{ type: 'file', filepath: 'a.ogg' },
				s3,
			),
		).toEqual({
			method: 'StartTrackEgress',
			body: {
				roomName: 'demo',
				trackId: 'TR_a',
				file: {
					filepath: 'a.ogg',
					s3: {
						accessKey: 'AKIAEXAMPLE',
						secret: 's3-secret-value',
						region: 'eu-west-3',
						bucket: 'recordings',
					},
				},
			},
		});
		expect(() =>
			buildStartEgress(
				'track',
				{ roomName: 'demo', trackId: 'TR_a' },
				{ type: 'stream', streamUrls: 'rtmp://a/b' },
			),
		).toThrow(/file/);
	});

	it('names a missing required field', () => {
		expect(() => buildStartEgress('roomComposite', { roomName: ' ' }, file)).toThrow(/Room Name/);
		expect(() => buildStartEgress('participant', { roomName: 'demo' }, file)).toThrow(
			/Participant Identity/,
		);
		expect(() => buildStartEgress('track', { roomName: 'demo' }, file)).toThrow(/Track ID/);
		expect(() => buildStartEgress('trackComposite', { roomName: 'demo' }, file)).toThrow(
			/track ID/,
		);
	});
});

describe('buildUpdateStreamBody', () => {
	it('adds and removes stream URLs', () => {
		expect(buildUpdateStreamBody('EG_1', 'rtmp://a/x', 'rtmp://b/y\nrtmp://c/z')).toEqual({
			egressId: 'EG_1',
			addOutputUrls: ['rtmp://a/x'],
			removeOutputUrls: ['rtmp://b/y', 'rtmp://c/z'],
		});
	});

	it('needs an egress ID and at least one change', () => {
		expect(() => buildUpdateStreamBody('', 'rtmp://a/x', '')).toThrow(/Egress ID/);
		expect(() => buildUpdateStreamBody('EG_1', '', '')).toThrow(/at least one/);
		expect(() => buildUpdateStreamBody('EG_1', 'https://a/x', '')).toThrow(/rtmp/);
	});
});

describe('buildListEgressBody', () => {
	it('sends only the filters that are set', () => {
		expect(buildListEgressBody({})).toEqual({});
		expect(buildListEgressBody({ roomName: 'demo', egressId: ' ', active: true })).toEqual({
			roomName: 'demo',
			active: true,
		});
	});
});

describe('buildCreateIngressBody', () => {
	it('creates an RTMP ingress', () => {
		expect(
			buildCreateIngressBody({
				inputType: 'RTMP_INPUT',
				name: 'OBS',
				roomName: 'demo',
				participantIdentity: 'obs',
				participantName: 'Studio',
				enableTranscoding: true,
			}),
		).toEqual({
			inputType: 'RTMP_INPUT',
			name: 'OBS',
			roomName: 'demo',
			participantIdentity: 'obs',
			participantName: 'Studio',
			enableTranscoding: true,
		});
	});

	it('needs a source URL only for URL input', () => {
		const base = { roomName: 'demo', participantIdentity: 'cam' };
		expect(() => buildCreateIngressBody({ ...base, inputType: 'URL_INPUT' })).toThrow(/Source URL/);
		expect(
			buildCreateIngressBody({
				...base,
				inputType: 'URL_INPUT',
				url: 'https://cdn.example.com/a.m3u8',
			}).url,
		).toBe('https://cdn.example.com/a.m3u8');
		expect(() =>
			buildCreateIngressBody({ ...base, inputType: 'URL_INPUT', url: 'file:///etc/passwd' }),
		).toThrow(/http/);
		expect(
			buildCreateIngressBody({ ...base, inputType: 'WHIP_INPUT', url: 'https://ignored' }),
		).not.toHaveProperty('url');
	});

	it('names missing fields and refuses unknown input types', () => {
		expect(() => buildCreateIngressBody({ inputType: 'RTMP_INPUT', roomName: 'demo' })).toThrow(
			/Participant Identity/,
		);
		expect(() =>
			buildCreateIngressBody({ inputType: 'RTMP_INPUT', participantIdentity: 'x' }),
		).toThrow(/Room Name/);
		expect(() =>
			buildCreateIngressBody({
				inputType: 'FTP' as never,
				roomName: 'demo',
				participantIdentity: 'x',
			}),
		).toThrow(/Input Type/);
	});
});

describe('buildUpdateIngressBody', () => {
	it('sends only the fields to change', () => {
		expect(buildUpdateIngressBody('IN_1', { name: 'New', enabled: false, roomName: '' })).toEqual({
			ingressId: 'IN_1',
			name: 'New',
			enabled: false,
		});
		expect(() => buildUpdateIngressBody(' ', {})).toThrow(/Ingress ID/);
	});
});

describe('redactSecrets', () => {
	it('hides storage keys and stream keys anywhere in an egress', () => {
		const info = {
			egressId: 'EG_1',
			roomComposite: {
				fileOutputs: [
					{
						s3: {
							accessKey: 'AKIAEXAMPLE',
							secret: 's3-secret-value',
							sessionToken: 't',
							bucket: 'recordings',
						},
					},
				],
				streamOutputs: [
					{
						urls: [
							'rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl',
							'srt://host:9000?streamid=s&passphrase=p',
						],
					},
				],
			},
			streamResults: [{ url: 'rtmps://live.twitch.tv/app/live_123_secret' }],
			fileResults: [{ location: 'https://recordings.s3.amazonaws.com/a.mp4' }],
		};
		expect(redactSecrets(info)).toEqual({
			egressId: 'EG_1',
			roomComposite: {
				fileOutputs: [
					{
						s3: {
							accessKey: '[hidden]',
							secret: '[hidden]',
							sessionToken: '[hidden]',
							bucket: 'recordings',
						},
					},
				],
				streamOutputs: [
					{ urls: ['rtmp://a.rtmp.youtube.com/live2/[hidden]', 'srt://host:9000?[hidden]'] },
				],
			},
			streamResults: [{ url: 'rtmps://live.twitch.tv/app/[hidden]' }],
			fileResults: [{ location: 'https://recordings.s3.amazonaws.com/a.mp4' }],
		});
	});

	it('hides them in the snake_case answers LiveKit sends', () => {
		const info = {
			egress_id: 'EG_1',
			web: {
				stream_outputs: [{ protocol: 'RTMP', urls: ['rtmp://ingest.example.com/x/sk_live_123'] }],
				file_outputs: [
					{
						s3: {
							access_key: 'AKIAEXAMPLE',
							secret: 's3-secret-value',
							session_token: 't',
							bucket: 'b',
						},
					},
				],
			},
			stream_results: [{ url: 'rtmp://ingest.example.com/x/sk_live_123', status: 'ACTIVE' }],
		};
		const shown = JSON.stringify(redactSecrets(info));
		for (const secret of ['sk_live_123', 'AKIAEXAMPLE', 's3-secret-value'])
			expect(shown).not.toContain(secret);
		expect(shown).toContain('"bucket":"b"');
	});

	it('keeps an ingress stream key, which the user needs to stream', () => {
		const ingress = {
			ingressId: 'IN_1',
			url: 'rtmps://x.rtmp.livekit.cloud/x',
			streamKey: 'sk_123',
		};
		expect(redactSecrets(ingress)).toEqual(ingress);
	});
});

describe('twirpErrorMessage', () => {
	it("uses LiveKit's message and code", () => {
		expect(twirpErrorMessage(404, { code: 'not_found', msg: 'egress does not exist' })).toBe(
			'LiveKit: egress does not exist (not_found, HTTP 404)',
		);
	});

	it('hints at the credential on 401', () => {
		expect(twirpErrorMessage(401, { code: 'unauthenticated', msg: 'invalid token' })).toMatch(
			/API key, API secret and Server URL/,
		);
	});

	it('copes with a body that is not Twirp JSON', () => {
		expect(twirpErrorMessage(502, '<html>Bad gateway</html>')).toBe('LiveKit answered HTTP 502');
	});
});
