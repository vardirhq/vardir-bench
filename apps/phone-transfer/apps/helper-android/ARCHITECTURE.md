# Helper app architecture (planned)

The helper app will eventually be a **service-first** companion to the desktop wizard.

## Goals

- Provide a stable **local API** for the desktop app to call (via ADB port forwarding).
- Perform export/import tasks on-device with clear progress + error reasons.
- Minimize UI surface area; UI exists mainly for permission setup + troubleshooting.

## Transport

- Helper runs an HTTP server bound to `127.0.0.1:<port>` (device loopback only).
- Desktop uses ADB to forward the port:
  - Recommended for device → host: `adb forward tcp:27183 tcp:27183`
  - Alternative host → device: `adb reverse tcp:27183 tcp:27183` (when supported)

## Service model

- Foreground service for long-running operations (export/import).
- “Single operation at a time” is fine for v1.
- A simple in-memory job store for status polling.

## v1 endpoints (draft)

- `GET /v1/health`
- `GET /v1/device-info`
- `GET /v1/permissions`
- `GET /v1/status`

Exports:
- `POST /v1/export/contacts`
- `POST /v1/export/media`
- `POST /v1/export/sms`

Imports:
- `POST /v1/import/contacts`
- `POST /v1/import/media`
- `POST /v1/import/sms`

Notes:
- SMS import requires temporary **default SMS app** role on many Android versions; the helper must guide the user through that flow.

