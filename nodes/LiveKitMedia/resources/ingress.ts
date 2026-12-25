import type { INodeProperties } from 'n8n-workflow';

const ingress = { resource: ['ingress'] };

const participantFields: INodeProperties[] = [
	{ displayName: 'Participant Name', name: 'participantName', type: 'string', default: '' },
	{
		displayName: 'Participant Metadata',
		name: 'participantMetadata',
		type: 'string',
		default: '',
		description: 'Text, often JSON, that the room sees on the participant',
	},
	{
		displayName: 'Transcoding',
		name: 'enableTranscoding',
		type: 'boolean',
		default: true,
		description:
			'Whether LiveKit transcodes the stream into several qualities. WHIP input is passed through without transcoding unless this is on.',
	},
	{
		displayName: 'Enabled',
		name: 'enabled',
		type: 'boolean',
		default: true,
		description: 'Whether the ingress accepts a stream',
	},
];

export const ingressOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: ingress },
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create an ingress',
			description: 'Create an RTMP, WHIP or URL input that publishes into a room',
		},
		{ name: 'Delete', value: 'delete', action: 'Delete an ingress' },
		{
			name: 'Get Many',
			value: 'getMany',
			action: 'Get many ingresses',
			description: 'List ingresses, optionally for one room',
		},
		{ name: 'Update', value: 'update', action: 'Update an ingress' },
	],
	default: 'create',
};

export const ingressFields: INodeProperties[] = [
	{
		displayName: 'Input Type',
		name: 'inputType',
		type: 'options',
		default: 'RTMP_INPUT',
		options: [
			{ name: 'RTMP', value: 'RTMP_INPUT', description: 'Stream from OBS or any RTMP encoder' },
			{
				name: 'URL',
				value: 'URL_INPUT',
				description: 'Pull a file or stream from a URL (HTTP, HLS or SRT)',
			},
			{ name: 'WHIP', value: 'WHIP_INPUT', description: 'Stream over WebRTC from a WHIP client' },
		],
		displayOptions: { show: { ...ingress, operation: ['create'] } },
	},
	{
		displayName: 'Room Name',
		name: 'roomName',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { ...ingress, operation: ['create'] } },
	},
	{
		displayName: 'Participant Identity',
		name: 'participantIdentity',
		type: 'string',
		required: true,
		default: '',
		description: 'The identity the stream joins the room with',
		displayOptions: { show: { ...ingress, operation: ['create'] } },
	},
	{
		displayName: 'Source URL',
		name: 'sourceUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://cdn.example.com/live/index.m3u8',
		description: 'The file or stream to pull: http://, https:// or srt://',
		displayOptions: { show: { ...ingress, operation: ['create'], inputType: ['URL_INPUT'] } },
	},
	{
		displayName: 'Ingress Name',
		name: 'ingressName',
		type: 'string',
		default: '',
		description: 'A name to find the ingress again',
		displayOptions: { show: { ...ingress, operation: ['create'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { ...ingress, operation: ['create'] } },
		options: participantFields,
	},
	{
		displayName: 'Ingress ID',
		name: 'ingressId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'IN_...',
		displayOptions: { show: { ...ingress, operation: ['delete', 'update'] } },
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { ...ingress, operation: ['update'] } },
		options: [
			{ displayName: 'Ingress Name', name: 'name', type: 'string', default: '' },
			{
				displayName: 'Participant Identity',
				name: 'participantIdentity',
				type: 'string',
				default: '',
			},
			...participantFields,
			{ displayName: 'Room Name', name: 'roomName', type: 'string', default: '' },
		],
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { ...ingress, operation: ['getMany'] } },
		options: [
			{ displayName: 'Ingress ID', name: 'ingressId', type: 'string', default: '' },
			{ displayName: 'Room Name', name: 'roomName', type: 'string', default: '' },
		],
	},
];
