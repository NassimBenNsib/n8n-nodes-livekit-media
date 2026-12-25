# Changelog

## 0.1.0

- LiveKit Media API credential: server URL, API key and secret, optional S3 / S3-compatible storage, connection test. Each call signs a 60-second token with only the permission it needs.
- Egress: Record Room, Record Web Page, Record Participant, Record Tracks, Export Track (file, HLS segments or RTMP/SRT stream output), Update Layout, Update Stream, Get Many, Stop.
- Ingress: Create (RTMP, WHIP, URL), Update, Get Many, Delete.
- Storage keys, webhook signing keys, proxy passwords and egress stream keys are hidden in results and error texts; LiveKit errors are shown with their code and HTTP status.
- Get Many follows every page; egress options are shown and accepted only for the recordings that use them.
