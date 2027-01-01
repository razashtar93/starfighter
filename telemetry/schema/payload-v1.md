# Telemetry payload — schema v1 (contract)

The single contract shared by the client (`src/observability/telemetry-client.js`),
the Worker validator (`telemetry/server/src/validate.js`) and the
alerts tool (`telemetry/tools/alerts.mjs`). Changing a field means
changing all three plus the tests in `tests/telemetry-remote.test.js`.
A breaking change bumps `schema` and adds a new file here; old reports
stay readable.

## Transport

- `POST /v1/session`, body is JSON sent as `text/plain` (avoids a CORS
  preflight; the Worker parses JSON regardless of content type).
- Client caps: body < 4 KB, at most 1 send per 30 s, at most 20 sends
  per session, plus one final `sendBeacon` on page hide/end.
- Server caps: body ≤ 8 KB, per-IP rate limit, 5,000 stored
  reports/day self-cap (above it: `204`, nothing stored).
- Sends happen on: periodic 30 s tick while playing, chapter
  complete, victory/defeat, JS error / WebGL context loss, tab hidden,
  page hide. Only after the player opts in; never before.

## Fields (allowlist — anything else is rejected with 400)

| Field | Type | Range / values | Meaning |
|---|---|---|---|
| `schema` | int | `1` | Contract version |
| `gameVersion` | string | semver | Build that produced the report |
| `sessionId` | string | 16–64 chars `[A-Za-z0-9-]` | Random per page load, never persisted |
| `chapter` | int | 0–99 | 1-based chapter (0 = menu/none) |
| `zone` | enum | `space` \| `planet` | Where the ship is |
| `durationSec` | number | 0–86400 | Seconds since page load |
| `outcome` | enum | `playing` \| `defeated` \| `victory` \| `chapter-complete` \| `error` \| `context-lost` | Why this report was sent |
| `frameMs.avg/p95/p99` | number | 0–1000 | Frame time in the window since the last report (1 ms histogram) |
| `frameMs.max` | number | 0–10000 | Worst frame in the window |
| `frameMs.spikes50` | int | 0–100000 | Frames over 50 ms in the window |
| `drawCallsMax` | int | 0–100000 | Max sampled draw calls (5 s sampling) |
| `trianglesMax` | int | 0–100000000 | Max sampled triangles |
| `quality` | enum | `low` \| `auto` \| `high` | Player quality setting |
| `qualityTierMax` | int | 0–9 | Worst adaptive tier reached |
| `tierChanges` | int | 0–1000 | Adaptive tier changes this session |
| `pixelRatioCap` | number | 0.5–5 | Renderer pixel-ratio cap |
| `viewport` | string | `NNNxNNN` | CSS viewport size |
| `dpr` | number | 0.5–5 | Device pixel ratio |
| `osFamily` | enum | `iOS` `Android` `macOS` `Windows` `Linux` `Other` | Coarse bucket, derived on-device |
| `browserFamily` | enum | `Chrome` `Firefox` `Edge` `Safari` `Other` | Coarse bucket, derived on-device |
| `gpuFamily` | enum | `Apple GPU` `Adreno` `Mali` `PowerVR` `Software GL` `Other GPU` | Coarse bucket, derived on-device |
| `errors[]` | array ≤ 5 | `{type, atSec, message}` | `type` ≤ 40 chars, `message` ≤ 200 chars, truncated on-device |

## Never sent or stored

Name, email, IP address, location, full user-agent string, raw GPU
renderer string, persistent device/player ID, keystrokes, or anything
from outside the game. Cloudflare necessarily sees the source IP while
routing the request; the Worker uses it only as the transient
rate-limit key and never logs or stores it.

## Example

```json
{
  "schema": 1,
  "gameVersion": "3.4.0",
  "sessionId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "chapter": 3, "zone": "planet", "durationSec": 184,
  "outcome": "playing",
  "frameMs": { "avg": 16.9, "p95": 24, "p99": 41, "max": 88.0, "spikes50": 3 },
  "drawCallsMax": 303, "trianglesMax": 1706700,
  "quality": "auto", "qualityTierMax": 1, "tierChanges": 2,
  "pixelRatioCap": 1.4, "viewport": "932x430", "dpr": 3,
  "osFamily": "iOS", "browserFamily": "Safari", "gpuFamily": "Apple GPU",
  "errors": []
}
```
