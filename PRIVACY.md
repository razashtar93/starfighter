# Privacy — Starfighter telemetry

Starfighter can share **anonymous game data** to help catch bugs and
phone-performance problems on real devices. It is **off by default**
and only starts after you opt in.

## Your choice

- On first run (once the telemetry server is live) the game asks:
  “Help us improve — share anonymous data?” You can say no.
- You can change your mind any time in **⚙ Settings → Share anonymous
  game data**. Turning it off stops sending immediately.
- If you never opt in, nothing is collected and nothing is sent.
  The only thing stored on your device either way is your choice
  itself (so the game does not ask again), plus your normal game save.

## What is sent (only after opt-in)

A small summary at most once every 30 seconds while playing, and at
chapter end, victory/defeat, an error, or when you leave the game:

- Game version, chapter, zone (space/planet), session duration, outcome
- Frame-time statistics (average / p95 / p99 / max, spike count)
- Draw calls, triangles, graphics quality and adaptive tier
- Viewport size and device pixel ratio
- Coarse device classes only, derived on your device — for example
  “iOS / Safari / Apple GPU”, never the raw strings
- Error type and a truncated message if the game hits an error or the
  WebGL context is lost
- A random session ID that is regenerated every time the page loads
  and is never stored on your device, so sessions cannot be linked
  to each other or to you

The exact field list is the contract in
[`telemetry/schema/payload-v1.md`](telemetry/schema/payload-v1.md);
the server rejects anything outside it.

## What is never sent or stored

Your name, email, location, IP address, full user-agent string, raw
GPU model string, any persistent device or player identifier,
keystrokes, or anything from outside the game. As with any web
request, the hosting provider (Cloudflare) necessarily sees your IP
address while routing the request; the telemetry server uses it only
as a transient rate-limit key and does not log or store it.

## Retention and access

Reports are kept for **90 days**, then deleted automatically. They are
read only by the developer, through a token-protected endpoint, to
find and fix bugs and performance problems. They are not sold, shared
for advertising, or used to profile players.

## Questions

Open an issue in this repository.
