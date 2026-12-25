import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	Icon,
	INodeProperties,
} from 'n8n-workflow';
import { claimsFor, GRANT_HEADER, serverBase } from '../nodes/LiveKitMedia/GenericFunctions';
import { signToken } from '../nodes/LiveKitMedia/token';

export class LiveKitMediaApi implements ICredentialType {
	name = 'liveKitMediaApi';

	displayName = 'LiveKit Media API';

	icon: Icon = {
		light: 'file:../nodes/LiveKitMedia/livekitMedia.svg',
		dark: 'file:../nodes/LiveKitMedia/livekitMedia.dark.svg',
	};

	documentationUrl =
		'https://github.com/NassimBenNsib/n8n-nodes-livekit-media?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Server URL',
			name: 'serverUrl',
			type: 'string',
			default: '',
			placeholder: 'wss://my-project.livekit.cloud',
			required: true,
			description: 'Your LiveKit Cloud project URL, or the URL of your own LiveKit server',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
		},
		{
			displayName: 'API Secret',
			name: 'apiSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
		},
		{
			displayName:
				'Optional: an S3 or S3-compatible bucket (Cloudflare R2, MinIO, Wasabi…) for recordings, used when a recording sets Storage to S3. LiveKit uploads the files itself with these keys. Give it a key that can only write to this bucket.',
			name: 's3Notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'S3 Access Key ID',
			name: 's3AccessKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
		},
		{
			displayName: 'S3 Secret Access Key',
			name: 's3Secret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
		},
		{
			displayName: 'S3 Region',
			name: 's3Region',
			type: 'string',
			default: '',
			placeholder: 'eu-west-3',
			description: 'Leave empty for stores that do not use regions',
		},
		{
			displayName: 'S3 Bucket',
			name: 's3Bucket',
			type: 'string',
			default: '',
		},
		{
			displayName: 'S3 Endpoint',
			name: 's3Endpoint',
			type: 'string',
			default: '',
			placeholder: 'https://<account>.r2.cloudflarestorage.com',
			description: 'Only for S3-compatible stores. Leave empty for Amazon S3.',
		},
		{
			displayName: 'S3 Force Path Style',
			name: 's3ForcePathStyle',
			type: 'boolean',
			default: false,
			description: 'Whether to use bucket-in-path URLs, which MinIO and some other stores need',
		},
	];

	/**
	 * Signs a token for each request, valid for 60 seconds, with only the grant the operation
	 * asked for in GRANT_HEADER: recording (roomRecord) or ingress (ingressAdmin), never more.
	 */
	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const headers = { ...(requestOptions.headers ?? {}) } as Record<string, unknown>;
		const grant = headers[GRANT_HEADER];
		delete headers[GRANT_HEADER];
		const baseURL = serverBase(String(credentials.serverUrl ?? ''));
		// The token must never leave the configured server, even if a request names another host.
		const url = String(requestOptions.url ?? '');
		if (/^[a-z][a-z0-9+.-]*:/i.test(url) && new URL(url).origin !== new URL(baseURL).origin) {
			throw new Error('This LiveKit Media credential can only be used with its Server URL');
		}
		const token = signToken(
			claimsFor(grant),
			String(credentials.apiKey ?? ''),
			String(credentials.apiSecret ?? ''),
		);
		return {
			...requestOptions,
			baseURL,
			headers: { ...headers, Authorization: `Bearer ${token}` },
		};
	}

	test: ICredentialTestRequest = {
		request: {
			method: 'POST',
			url: '/twirp/livekit.Egress/ListEgress',
			headers: { 'Content-Type': 'application/json' },
			body: {},
			json: true,
		},
	};
}
