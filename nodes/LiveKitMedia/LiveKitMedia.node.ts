import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';
import {
	buildCreateIngressBody,
	buildListEgressBody,
	buildStartEgress,
	buildUpdateIngressBody,
	buildUpdateStreamBody,
	GRANT_HEADER,
	redactSecrets,
	storageFromCredential,
	twirpErrorMessage,
	type EgressKind,
	type FileType,
	type Grant,
	type InputType,
	type OutputParams,
	type S3Storage,
} from './GenericFunctions';
import { egressFields, egressOperations } from './resources/egress';
import { ingressFields, ingressOperations } from './resources/ingress';

const START_KINDS: Record<string, EgressKind> = {
	startRoomComposite: 'roomComposite',
	startWeb: 'web',
	startParticipant: 'participant',
	startTrackComposite: 'trackComposite',
	startTrack: 'track',
};

/** A safety stop for Get Many, in case a server keeps answering with a next page. */
const MAX_PAGES = 1000;

interface Call {
	service: 'Egress' | 'Ingress';
	method: string;
	body: IDataObject;
	/** Get Many answers { items: [...] }: one output item per entry. */
	list?: boolean;
}

export class LiveKitMedia implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'LiveKit Media',
		name: 'liveKitMedia',
		icon: { light: 'file:livekitMedia.svg', dark: 'file:livekitMedia.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Record and stream LiveKit rooms, and bring streams in (unofficial)',
		defaults: { name: 'LiveKit Media' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'liveKitMediaApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Egress (Record & Stream)', value: 'egress' },
					{ name: 'Ingress (Stream In)', value: 'ingress' },
				],
				default: 'egress',
			},
			egressOperations,
			...egressFields,
			ingressOperations,
			...ingressFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const call =
					resource === 'ingress'
						? ingressCall(this, operation, i)
						: await egressCall(this, operation, i);
				const grant: Grant = call.service === 'Ingress' ? 'ingressAdmin' : 'roomRecord';

				const send = async (body: IDataObject): Promise<IDataObject> => {
					const response = await this.helpers.httpRequestWithAuthentication.call(
						this,
						'liveKitMediaApi',
						{
							method: 'POST',
							url: `/twirp/livekit.${call.service}/${call.method}`,
							headers: { 'Content-Type': 'application/json', [GRANT_HEADER]: grant },
							body,
							json: true,
							returnFullResponse: true,
							ignoreHttpStatusErrors: true,
						},
					);
					const status = Number(response.statusCode ?? 200);
					if (status >= 400) {
						throw new NodeOperationError(this.getNode(), twirpErrorMessage(status, response.body), {
							itemIndex: i,
						});
					}
					return redactSecrets((response.body ?? {}) as IDataObject);
				};

				if (call.list) {
					// Get Many follows LiveKit's pages until there is no next page token.
					let body = call.body;
					for (let page = 0; page < MAX_PAGES; page++) {
						const data = await send(body);
						const entries = Array.isArray(data.items) ? (data.items as IDataObject[]) : [];
						for (const entry of entries) results.push({ json: entry, pairedItem: { item: i } });
						const next = (data.next_page_token ?? data.nextPageToken) as IDataObject | undefined;
						const token = typeof next?.token === 'string' ? next.token : '';
						if (!token) break;
						body = { ...call.body, pageToken: { token } };
					}
				} else {
					results.push({ json: await send(call.body), pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					results.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [results];
	}
}

async function egressCall(ctx: IExecuteFunctions, operation: string, i: number): Promise<Call> {
	const param = <T>(name: string, fallback?: T) => ctx.getNodeParameter(name, i, fallback) as T;

	const kind = START_KINDS[operation];
	if (kind) {
		const outputType =
			kind === 'track' ? 'file' : param<OutputParams['type']>('outputType', 'file');
		const output: OutputParams = {
			type: outputType,
			fileType: param<FileType>('fileType', 'DEFAULT_FILETYPE'),
			filepath: param<string>('filepath', ''),
			streamUrls: param<string>('streamUrls', ''),
			filenamePrefix: param<string>('filenamePrefix', ''),
			playlistName: param<string>('playlistName', ''),
			segmentDuration: param<number>('segmentDuration', 0),
		};
		// Storage keys are read only when LiveKit will upload with them.
		let storage: S3Storage | undefined;
		if (outputType !== 'stream' && param<string>('storage', 'server') === 's3') {
			storage = storageFromCredential(await ctx.getCredentials('liveKitMediaApi', i));
		}
		const options = kind === 'track' ? {} : param<IDataObject>('egressOptions', {});
		const { method, body } = buildStartEgress(
			kind,
			{
				roomName: param<string>('roomName', ''),
				url: param<string>('url', ''),
				identity: param<string>('identity', ''),
				audioTrackId: param<string>('audioTrackId', ''),
				videoTrackId: param<string>('videoTrackId', ''),
				trackId: param<string>('trackId', ''),
				layout: options.layout as string | undefined,
				preset: options.preset as string | undefined,
				audioOnly: options.audioOnly as boolean | undefined,
				videoOnly: options.videoOnly as boolean | undefined,
				screenShare: options.screenShare as boolean | undefined,
			},
			output,
			storage,
		);
		return { service: 'Egress', method, body };
	}

	switch (operation) {
		case 'getMany':
			return {
				service: 'Egress',
				method: 'ListEgress',
				body: buildListEgressBody(param<IDataObject>('filters', {})),
				list: true,
			};
		case 'stop':
			return {
				service: 'Egress',
				method: 'StopEgress',
				body: { egressId: requiredParam(ctx, 'egressId', 'Egress ID', i) },
			};
		case 'updateLayout':
			return {
				service: 'Egress',
				method: 'UpdateLayout',
				body: {
					egressId: requiredParam(ctx, 'egressId', 'Egress ID', i),
					layout: requiredParam(ctx, 'layout', 'Layout', i),
				},
			};
		case 'updateStream':
			return {
				service: 'Egress',
				method: 'UpdateStream',
				body: buildUpdateStreamBody(
					param('egressId', ''),
					param('addUrls', ''),
					param('removeUrls', ''),
				),
			};
		default:
			throw new NodeOperationError(ctx.getNode(), `Unknown egress operation "${operation}"`, {
				itemIndex: i,
			});
	}
}

function ingressCall(ctx: IExecuteFunctions, operation: string, i: number): Call {
	const param = <T>(name: string, fallback?: T) => ctx.getNodeParameter(name, i, fallback) as T;
	switch (operation) {
		case 'create': {
			const extra = param<IDataObject>('additionalFields', {});
			return {
				service: 'Ingress',
				method: 'CreateIngress',
				body: buildCreateIngressBody({
					inputType: param<InputType>('inputType', 'RTMP_INPUT'),
					roomName: param<string>('roomName', ''),
					participantIdentity: param<string>('participantIdentity', ''),
					name: param<string>('ingressName', ''),
					url: param<string>('sourceUrl', ''),
					participantName: extra.participantName as string | undefined,
					participantMetadata: extra.participantMetadata as string | undefined,
					enableTranscoding: extra.enableTranscoding as boolean | undefined,
					enabled: extra.enabled as boolean | undefined,
				}),
			};
		}
		case 'update':
			return {
				service: 'Ingress',
				method: 'UpdateIngress',
				body: buildUpdateIngressBody(
					param('ingressId', ''),
					param<IDataObject>('updateFields', {}),
				),
			};
		case 'getMany': {
			const filters = param<IDataObject>('filters', {});
			const body: IDataObject = {};
			for (const key of ['roomName', 'ingressId']) {
				const value = typeof filters[key] === 'string' ? (filters[key] as string).trim() : '';
				if (value) body[key] = value;
			}
			return { service: 'Ingress', method: 'ListIngress', body, list: true };
		}
		case 'delete':
			return {
				service: 'Ingress',
				method: 'DeleteIngress',
				body: { ingressId: requiredParam(ctx, 'ingressId', 'Ingress ID', i) },
			};
		default:
			throw new NodeOperationError(ctx.getNode(), `Unknown ingress operation "${operation}"`, {
				itemIndex: i,
			});
	}
}

function requiredParam(ctx: IExecuteFunctions, name: string, label: string, i: number): string {
	const value = String(ctx.getNodeParameter(name, i, '') ?? '').trim();
	if (!value) throw new NodeOperationError(ctx.getNode(), `${label} is required`, { itemIndex: i });
	return value;
}
