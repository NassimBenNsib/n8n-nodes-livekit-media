# n8n-nodes-livekit-media

![n8n-nodes-livekit-media: record, stream and ingest LiveKit rooms in n8n](https://raw.githubusercontent.com/NassimBenNsib/n8n-nodes-livekit-media/main/assets/banner.png)

> **Unofficial — not affiliated with, endorsed by, or supported by LiveKit.**
> The LiveKit name belongs to its owner and is used here only to identify the service this node connects to.

An [n8n](https://n8n.io) community node for the media side of [LiveKit](https://livekit.io): record or stream rooms, participants, tracks and web pages (**Egress**), and bring outside streams into a room (**Ingress**). Works with LiveKit Cloud and with self-hosted LiveKit servers that run the egress and ingress services.

- [Installation](#installation)
- [Credentials](#credentials)
- [Egress operations](#egress-operations)
- [Ingress operations](#ingress-operations)
- [What the node returns](#what-the-node-returns)
- [Using it with n8n-nodes-livekit](#using-it-with-n8n-nodes-livekit)
- [Tested against](#tested-against)
- [Limitations](#limitations)
- [Development](#development)

## Installation

Requires **n8n 1.85 or newer** with community nodes enabled.

In n8n, go to **Settings → Community Nodes → Install** and enter `n8n-nodes-livekit-media`.
See the [n8n community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for details.

## Credentials

Create a **LiveKit Media API** credential:

| Field | Value |
|---|---|
| Server URL | Your project URL, such as `wss://my-project.livekit.cloud` or `https://livekit.example.com`. `wss://` is turned into `https://` for you. |
| API Key / API Secret | From LiveKit Cloud (**Settings → API Keys**) or your server's `keys` setting |

The node signs a short-lived token (60 seconds) for each call, with only the permission that call needs: `roomRecord` for Egress, `ingressAdmin` for Ingress. The credential refuses to sign a request for any host other than its Server URL. The connection test lists egresses, so the key must be allowed to record.

### Optional: S3 storage for recordings

If a recording sets **Storage** to **S3 or S3-Compatible**, LiveKit uploads the file with the S3 fields of the same credential: access key ID, secret access key, region, bucket, and, for Cloudflare R2, MinIO, Wasabi and similar, an endpoint and **Force Path Style**. LiveKit itself does the upload, so give it a key that can only write to that bucket.

With **Storage → LiveKit Default**, the storage set up on your LiveKit Cloud project or egress server is used and no keys are sent.

## Egress operations

| Operation | What it does |
|---|---|
| Record Room | Records or streams a whole room, composed into one video with a layout (`grid`, `speaker`, `single-speaker`, or your own) |
| Record Web Page | Records or streams any web page, such as a scoreboard (must be `http` or `https`) |
| Record Participant | Records or streams one participant's camera and microphone, or their screen share |
| Record Tracks | Records or streams one audio track and one video track together |
| Export Track | Writes one track to a file without re-encoding (file output only) |
| Update Layout | Changes the layout of a running room recording |
| Update Stream | Adds or removes RTMP/SRT destinations of a running stream |
| Get Many | Lists egresses, optionally for one room, one egress ID, or only active ones |
| Stop | Stops a recording or stream; files are uploaded afterwards |

Each Record operation has an **Output**:

- **File**: one file (MP4 by default, or OGG / MP3 for audio). **File Path** accepts LiveKit's templates, such as `recordings/{room_name}-{time}.mp4`.
- **HLS Segments**: a playlist plus short segments (**Filename Prefix**, **Playlist Name**, **Segment Duration**).
- **Stream**: live to one or more `rtmp://`, `rtmps://` or `srt://` URLs, such as YouTube or Twitch. All URLs of one egress must use the same protocol.

**Options** adds an encoding preset (`H264_720P_30`, `H264_1080P_60`, portrait presets, …), plus options shown only where they apply: audio only and video only (Record Room, Record Web Page), layout (Record Room) and screen share (Record Participant). An option that the chosen recording would ignore is refused, not dropped.

**Update Stream → Stream URLs to Remove** needs the exact URL you added, stream key included. This node shows stream keys as `[hidden]` in its results, so keep the full URLs in your workflow or a credential; a URL containing `[hidden]` is refused with a clear message.

## Ingress operations

| Operation | What it does |
|---|---|
| Create | Creates an ingress of type **RTMP** (OBS and other encoders), **WHIP** (WebRTC), or **URL** (pulls an `http(s)` or `srt` source) that publishes into a room as a participant |
| Update | Changes the name, room, participant identity, name or metadata, transcoding, or turns the ingress on or off |
| Get Many | Lists ingresses, optionally for one room or one ingress ID |
| Delete | Deletes an ingress |

For RTMP and WHIP, the result holds the `url` and `stream_key` to paste into the encoder.

## What the node returns

The node returns LiveKit's answer as it comes, which uses **snake_case**: `egress_id`, `room_name`, `status` (`EGRESS_STARTING`, `EGRESS_ACTIVE`, `EGRESS_COMPLETE`, …), `file_results`, `stream_results`, `ingress_id`, `stream_key`, and so on. **Get Many** returns one n8n item per egress or ingress, following LiveKit's pages until the last one.

Secrets are hidden as `[hidden]` before the result reaches your workflow:

- S3 keys and other storage credentials, proxy passwords, webhook signing keys and WebSocket export URLs, including in egresses that another app started;
- the stream key and any `user:password` in the RTMP/SRT destination URLs of an egress, and in any RTMP/SRT URL quoted in an error or details text (LiveKit's error messages too).

The ingress `stream_key` and `url` are kept, because you need them to start streaming.

Errors read like `LiveKit: egress does not exist (not_found, HTTP 404)`. A 401 or 403 adds a hint to check the API key, secret and Server URL. With **Continue On Fail**, the item gets an `error` field instead.

## Using it with n8n-nodes-livekit

[`n8n-nodes-livekit`](https://www.npmjs.com/package/n8n-nodes-livekit) covers rooms, participants, SIP, agent dispatch, access tokens and a webhook trigger, but not Egress or Ingress. This node fills that gap and has no overlap, so you can install both. A common flow: the LiveKit trigger receives `room_started`, this node starts **Record Room**, and a later `egress_ended` event gives the file location.

## Tested against

Besides the unit tests, the built node was run against a local stack: `livekit/livekit-server` 1.14.1 with Redis, `livekit/egress` and `livekit/ingress`.

- **Record Web Page** to a file: went from `EGRESS_STARTING` to `EGRESS_COMPLETE` and wrote an MP4.
- **Ingress Create**, Update, Get Many and Delete, for both RTMP and URL ingresses.
- A web page was streamed over RTMP into an RTMP ingress, which published into a room. **Record Room** recorded that room to an MP4.
- **Update Layout** and **Update Stream** on a running egress. The stream key showed as `[hidden]` in the result.
- A wrong grant or a wrong secret is refused with 401, and stopping an unknown egress gives a clear 404 message.

## Limitations

- Storage: LiveKit default or S3 / S3-compatible only. Google Cloud Storage, Azure Blob and Alibaba OSS are not offered.
- No image (thumbnail) outputs, no WebSocket track export, and no auto-egress on room creation (that belongs to room creation).
- One S3 bucket per credential. Use a second credential for a second bucket.

## Development

```bash
npm install
npm run dev     # starts n8n locally with this node loaded
npm test        # unit tests
npm run lint    # n8n community-node rules (strict)
npm run build
```

Releases are published from GitHub Actions with npm provenance (`.github/workflows/publish.yml`), as n8n requires for community nodes. One-time setup: add an npm Trusted Publisher for this repository, or an `NPM_TOKEN` secret. Then run `npm run release`.

## License

[MIT](LICENSE.md)
