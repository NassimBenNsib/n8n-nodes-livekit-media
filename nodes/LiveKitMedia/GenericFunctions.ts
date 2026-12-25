import { ApplicationError, type IDataObject } from 'n8n-workflow';

/** Request header that tells the credential which grant to sign; it never leaves n8n. */
export const GRANT_HEADER = 'x-livekit-media-grant';

export type Grant = 'roomRecord' | 'ingressAdmin';

export const PRESETS = [
	'H264_720P_30',
	'H264_720P_60',
	'H264_1080P_30',
	'H264_1080P_60',
	'PORTRAIT_H264_720P_30',
	'PORTRAIT_H264_720P_60',
	'PORTRAIT_H264_1080P_30',
	'PORTRAIT_H264_1080P_60',
] as const;
export const FILE_TYPES = ['DEFAULT_FILETYPE', 'MP4', 'OGG', 'MP3'] as const;
export const INPUT_TYPES = ['RTMP_INPUT', 'WHIP_INPUT', 'URL_INPUT'] as const;

export type FileType = (typeof FILE_TYPES)[number];
export type InputType = (typeof INPUT_TYPES)[number];

export interface S3Storage {
	accessKey: string;
	secret: string;
	region: string;
	bucket: string;
	endpoint: string;
	forcePathStyle: boolean;
}

/** The S3 storage of the LiveKit Media credential, or an error naming the fields to fill in. */
export function storageFromCredential(credential: Record<string, unknown>): S3Storage {
	const storage: S3Storage = {
		accessKey: text(credential.s3AccessKey),
		secret: text(credential.s3Secret),
		region: text(credential.s3Region),
		bucket: text(credential.s3Bucket),
		endpoint: text(credential.s3Endpoint),
		forcePathStyle: credential.s3ForcePathStyle === true,
	};
	const missing = [
		['S3 Access Key ID', storage.accessKey],
		['S3 Secret Access Key', storage.secret],
		['S3 Bucket', storage.bucket],
	]
		.filter(([, value]) => value === '')
		.map(([label]) => label);
	if (missing.length > 0) {
		fail(`Storage is set to S3: fill in ${missing.join(', ')} in the LiveKit Media credential`);
	}
	return storage;
}

function fail(message: string): never {
	throw new ApplicationError(message);
}

function text(value: unknown): string {
	return typeof value === 'string'
		? value.trim()
		: value === undefined || value === null
			? ''
			: String(value).trim();
}

function required(value: unknown, label: string): string {
	const result = text(value);
	if (result === '') fail(`${label} is required`);
	return result;
}

/** Copies the values that are set: non-blank strings, booleans and numbers. */
function compact(source: Record<string, unknown>): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(source)) {
		if (typeof value === 'string') {
			if (value.trim() !== '') out[key] = value.trim();
		} else if (typeof value === 'boolean' || typeof value === 'number') {
			out[key] = value;
		}
	}
	return out;
}

/** The HTTP base of a LiveKit server from its URL (wss:// as shown in LiveKit Cloud, or https://). */
export function serverBase(url: string): string {
	const value = text(url)
		.replace(/^wss:\/\//i, 'https://')
		.replace(/^ws:\/\//i, 'http://')
		.replace(/\/+$/, '');
	if (!/^https?:\/\/[^\s/]+/i.test(value)) {
		fail(
			'The Server URL must look like wss://your-project.livekit.cloud or https://livekit.example.com',
		);
	}
	return value;
}

/** The claims of a token that may do only what one operation needs. */
export function claimsFor(grant: unknown): { video: Record<string, boolean> } {
	return { video: { [grant === 'ingressAdmin' ? 'ingressAdmin' : 'roomRecord']: true } };
}

export function parseUrlList(value: unknown): string[] {
	const items = Array.isArray(value) ? value : text(value).split(/[,\n]/);
	return items.map((item) => text(item)).filter((item) => item !== '');
}

function streamProtocol(url: string): 'RTMP' | 'SRT' {
	if (/^rtmps?:\/\/\S+$/i.test(url)) return 'RTMP';
	if (/^srt:\/\/\S+$/i.test(url)) return 'SRT';
	return fail(`Stream URLs must start with rtmp://, rtmps:// or srt://`);
}

function s3Upload(storage: S3Storage | undefined): IDataObject | undefined {
	if (!storage) return undefined;
	const upload = compact({
		accessKey: storage.accessKey,
		secret: storage.secret,
		region: storage.region,
		endpoint: storage.endpoint,
		bucket: storage.bucket,
	});
	if (storage.forcePathStyle) upload.forcePathStyle = true;
	return upload;
}

export interface OutputParams {
	type: 'file' | 'stream' | 'segments';
	fileType?: FileType;
	filepath?: string;
	streamUrls?: string | string[];
	filenamePrefix?: string;
	playlistName?: string;
	livePlaylistName?: string;
	segmentDuration?: number;
}

/** The outputs of an egress: one file, one set of streams, or HLS segments. */
export function buildOutputs(output: OutputParams, storage?: S3Storage): IDataObject {
	const s3 = s3Upload(storage);
	if (output.type === 'stream') {
		const urls = parseUrlList(output.streamUrls);
		if (urls.length === 0) fail('Give at least one stream URL');
		const protocols = new Set(urls.map(streamProtocol));
		if (protocols.size > 1)
			fail('All stream URLs of one egress must use the same protocol (RTMP or SRT)');
		return { streamOutputs: [{ protocol: [...protocols][0], urls }] };
	}
	if (output.type === 'segments') {
		const segments = compact({
			protocol: 'HLS_PROTOCOL',
			filenamePrefix: output.filenamePrefix,
			playlistName: output.playlistName,
			livePlaylistName: output.livePlaylistName,
		});
		if (output.segmentDuration && output.segmentDuration > 0)
			segments.segmentDuration = output.segmentDuration;
		if (s3) segments.s3 = s3;
		return { segmentOutputs: [segments] };
	}
	if (output.type !== 'file') fail(`Unknown output type "${String(output.type)}"`);
	if (output.fileType && !FILE_TYPES.includes(output.fileType))
		fail(`Unknown file type "${output.fileType}"`);
	const file = compact({
		fileType: output.fileType === 'DEFAULT_FILETYPE' ? undefined : output.fileType,
		filepath: output.filepath,
	});
	if (s3) file.s3 = s3;
	return { fileOutputs: [file] };
}

export type EgressKind = 'roomComposite' | 'web' | 'participant' | 'trackComposite' | 'track';

export interface StartParams {
	roomName?: string;
	layout?: string;
	preset?: string;
	audioOnly?: boolean;
	videoOnly?: boolean;
	url?: string;
	identity?: string;
	screenShare?: boolean;
	audioTrackId?: string;
	videoTrackId?: string;
	trackId?: string;
}

const METHODS: Record<EgressKind, string> = {
	roomComposite: 'StartRoomCompositeEgress',
	web: 'StartWebEgress',
	participant: 'StartParticipantEgress',
	trackComposite: 'StartTrackCompositeEgress',
	track: 'StartTrackEgress',
};

function preset(value: unknown): IDataObject {
	const name = text(value);
	if (name === '') return {};
	if (!(PRESETS as readonly string[]).includes(name)) fail(`Unknown encoding preset "${name}"`);
	return { preset: name };
}

function onlyIfTrue(
	params: StartParams,
	...keys: Array<'audioOnly' | 'videoOnly' | 'screenShare'>
): IDataObject {
	const out: IDataObject = {};
	for (const key of keys) if (params[key] === true) out[key] = true;
	return out;
}

const OPTION_SCOPE: Record<
	'audioOnly' | 'videoOnly' | 'layout' | 'screenShare',
	{ label: string; kinds: EgressKind[]; where: string }
> = {
	audioOnly: {
		label: 'Audio Only',
		kinds: ['roomComposite', 'web'],
		where: 'Record Room and Record Web Page',
	},
	videoOnly: {
		label: 'Video Only',
		kinds: ['roomComposite', 'web'],
		where: 'Record Room and Record Web Page',
	},
	layout: { label: 'Layout', kinds: ['roomComposite'], where: 'Record Room' },
	screenShare: { label: 'Screen Share', kinds: ['participant'], where: 'Record Participant' },
};

/** Refuses an option the chosen recording would silently ignore. */
function checkOptionScope(kind: EgressKind, params: StartParams): void {
	for (const [key, scope] of Object.entries(OPTION_SCOPE)) {
		const value = params[key as keyof typeof OPTION_SCOPE];
		const isSet = value === true || (typeof value === 'string' && value.trim() !== '');
		if (isSet && !scope.kinds.includes(kind))
			fail(`${scope.label} works only with ${scope.where}; remove it from Options`);
	}
}

/** The Twirp method and body that start an egress. */
export function buildStartEgress(
	kind: EgressKind,
	params: StartParams,
	output: OutputParams,
	storage?: S3Storage,
): { method: string; body: IDataObject } {
	const method = METHODS[kind] ?? fail(`Unknown egress type "${String(kind)}"`);
	checkOptionScope(kind, params);
	if (kind === 'track') {
		const body: IDataObject = {
			roomName: required(params.roomName, 'Room Name'),
			trackId: required(params.trackId, 'Track ID'),
		};
		if (output.type !== 'file') fail('Track export only writes a file; choose the File output');
		const file = compact({ filepath: output.filepath });
		const s3 = s3Upload(storage);
		if (s3) file.s3 = s3;
		return { method, body: { ...body, file } };
	}

	let body: IDataObject;
	if (kind === 'web') {
		const url = required(params.url, 'Page URL');
		if (!/^https?:\/\/[^\s/]+\S*$/i.test(url))
			fail('The Page URL must start with http:// or https://');
		body = { url, ...onlyIfTrue(params, 'audioOnly', 'videoOnly') };
	} else {
		body = { roomName: required(params.roomName, 'Room Name') };
		if (kind === 'roomComposite') {
			Object.assign(
				body,
				compact({ layout: params.layout }),
				onlyIfTrue(params, 'audioOnly', 'videoOnly'),
			);
		} else if (kind === 'participant') {
			body.identity = required(params.identity, 'Participant Identity');
			Object.assign(body, onlyIfTrue(params, 'screenShare'));
		} else {
			const tracks = compact({
				audioTrackId: params.audioTrackId,
				videoTrackId: params.videoTrackId,
			});
			if (Object.keys(tracks).length === 0)
				fail('Give an audio track ID, a video track ID or both');
			Object.assign(body, tracks);
		}
	}
	return { method, body: { ...body, ...preset(params.preset), ...buildOutputs(output, storage) } };
}

export function buildUpdateStreamBody(
	egressId: unknown,
	add: unknown,
	remove: unknown,
): IDataObject {
	const id = required(egressId, 'Egress ID');
	const addOutputUrls = parseUrlList(add);
	const removeOutputUrls = parseUrlList(remove);
	if (addOutputUrls.length + removeOutputUrls.length === 0)
		fail('Give at least one stream URL to add or remove');
	[...addOutputUrls, ...removeOutputUrls].forEach(streamProtocol);
	if ([...addOutputUrls, ...removeOutputUrls].some((url) => url.includes('[hidden]')))
		fail(
			'A stream URL contains [hidden]: this node hides stream keys in its results, so give the full URL with its stream key',
		);
	return { egressId: id, addOutputUrls, removeOutputUrls };
}

export function buildListEgressBody(filters: {
	roomName?: string;
	egressId?: string;
	active?: boolean;
}): IDataObject {
	const body = compact({ roomName: filters.roomName, egressId: filters.egressId });
	if (filters.active === true) body.active = true;
	return body;
}

export interface IngressParams {
	inputType: InputType;
	name?: string;
	roomName?: string;
	participantIdentity?: string;
	participantName?: string;
	participantMetadata?: string;
	enableTranscoding?: boolean;
	enabled?: boolean;
	url?: string;
}

export function buildCreateIngressBody(params: IngressParams): IDataObject {
	if (!INPUT_TYPES.includes(params.inputType))
		fail(`Unknown Input Type "${String(params.inputType)}"`);
	const body: IDataObject = {
		inputType: params.inputType,
		roomName: required(params.roomName, 'Room Name'),
		participantIdentity: required(params.participantIdentity, 'Participant Identity'),
		...compact({
			name: params.name,
			participantName: params.participantName,
			participantMetadata: params.participantMetadata,
			enableTranscoding: params.enableTranscoding,
			enabled: params.enabled,
		}),
	};
	if (params.inputType === 'URL_INPUT') {
		const url = required(params.url, 'Source URL (for URL input)');
		if (!/^(https?|srt):\/\/[^\s/]+\S*$/i.test(url))
			fail('The Source URL must start with http://, https:// or srt://');
		body.url = url;
	}
	return body;
}

export function buildUpdateIngressBody(
	ingressId: unknown,
	fields: Omit<IngressParams, 'inputType' | 'url'>,
): IDataObject {
	return {
		ingressId: required(ingressId, 'Ingress ID'),
		...compact({
			name: fields.name,
			roomName: fields.roomName,
			participantIdentity: fields.participantIdentity,
			participantName: fields.participantName,
			participantMetadata: fields.participantMetadata,
			enableTranscoding: fields.enableTranscoding,
			enabled: fields.enabled,
		}),
	};
}

const SECRET_KEYS = new Set([
	'accessKey',
	'access_key',
	'secret',
	'sessionToken',
	'session_token',
	'credentials',
	'accountKey',
	'account_key',
	'assumeRoleExternalId',
	'assume_role_external_id',
	'signingKey',
	'signing_key',
	'password',
	'websocketUrl',
	'websocket_url',
]);

/**
 * Hides the stream key of one URL: the last path segment of an RTMP URL (even with a trailing
 * slash) or the query of an SRT URL, plus any user:password part.
 */
function hideStreamKey(url: string): string {
	const withoutUser = url.replace(/^([a-z]+:\/\/)[^/\s@]*@/i, '$1[hidden]@');
	if (/^srt:\/\//i.test(withoutUser)) return withoutUser.replace(/\?.*$/, '?[hidden]');
	return withoutUser.replace(/^(rtmps?:\/\/[^/\s]+\/(?:[^/\s]+\/)*?)[^/\s]+\/*$/i, '$1[hidden]');
}

const STREAM_URL_IN_TEXT = /(?:rtmps?|srt):\/\/[^\s"'<>()]+/gi;

/** Hides the stream key of every RTMP or SRT URL quoted inside a longer text. */
function hideStreamKeysInText(value: string): string {
	return value.replace(STREAM_URL_IN_TEXT, (url) => hideStreamKey(url));
}

function redact(value: unknown, inStream: boolean): unknown {
	if (typeof value === 'string') {
		if (inStream && /^(rtmps?|srt):\/\//i.test(value)) return hideStreamKey(value);
		return hideStreamKeysInText(value);
	}
	if (Array.isArray(value)) return value.map((entry) => redact(entry, inStream));
	if (typeof value === 'object' && value !== null) {
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => {
				if (SECRET_KEYS.has(key) && typeof entry === 'string' && entry !== '')
					return [key, '[hidden]'];
				const streamy =
					inStream || /^stream/i.test(key) || /urls$/i.test(key) || key === 'destinations';
				// An ingress URL (outside stream fields) carries no key: the user needs it as is.
				if (!streamy && key === 'url' && typeof entry === 'string') return [key, entry];
				return [key, redact(entry, streamy)];
			}),
		);
	}
	return value;
}

/**
 * Removes what must not reach a workflow's output: storage keys, which LiveKit echoes back in
 * an egress, and the stream keys in egress stream URLs. An ingress keeps its stream key, which
 * the user needs to start streaming.
 */
export function redactSecrets<T>(value: T): T {
	return redact(value, false) as T;
}

/** A readable message from a Twirp error answer. */
export function twirpErrorMessage(status: number, body: unknown): string {
	let data = body;
	if (typeof data === 'string') {
		try {
			data = JSON.parse(data);
		} catch {
			data = undefined;
		}
	}
	const error = typeof data === 'object' && data !== null ? (data as IDataObject) : {};
	const message = hideStreamKeysInText(text(error.msg));
	const code = text(error.code);
	let result = message
		? `LiveKit: ${message} (${code ? `${code}, ` : ''}HTTP ${status})`
		: `LiveKit answered HTTP ${status}`;
	if (status === 401 || status === 403) {
		result += '. Check the API key, API secret and Server URL of the LiveKit Media credential.';
	}
	return result;
}
