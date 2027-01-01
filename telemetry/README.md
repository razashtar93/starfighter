# Starfighter telemetry

Opt-in, anonymous session summaries from real devices, so bugs and
phone-performance problems (like the v3.3.0 black square) are visible
without a screenshot from the player. Player-facing promise:
[`../PRIVACY.md`](../PRIVACY.md). Payload contract:
[`schema/payload-v1.md`](schema/payload-v1.md).

## Layout

```
telemetry/
  README.md                  this file
  package.json               wrangler scripts (devDependency only)
  wrangler.toml.example      copy to wrangler.toml, fill in D1 id
  schema/
    payload-v1.md            the contract: fields, caps, never-sent list
  server/src/
    index.js                 Cloudflare Worker: ingest, read API, retention cron
    validate.js              pure payload validator (allowlist), unit-tested
  migrations/
    0001_init.sql            D1 schema (reports table + indexes)
  tools/
    alerts.mjs               threshold alerts, no LLM, cron/hook friendly
src/observability/telemetry-client.js      game-side client (consent, caps, transport)
tests/telemetry-remote.test.js
                             client + validator + alerts tests (node --test)
```

Data flow: game (GitHub Pages, static) → `POST /v1/session` →
Worker validates + rate-caps → D1. Reads go through
`GET /v1/reports` with a Bearer token that exists only as a Worker
secret and in Secure Vault — never in this repo, never in the game.
The game can only write; it cannot read anyone's reports.

## Deploy (one time, free, no credit card)

Cloudflare's free plan needs an email only — no payment method.
Free limits (checked 2026-12-26): Workers 100,000 requests/day,
D1 100,000 rows written/day + 5 GB. At ≤20 reports per session that
is roughly 5,000–10,000 sessions/day. Passing a free limit stops the
Worker until midnight UTC; it never charges, and the game itself is
unaffected (telemetry sends just drop).

1. Create a free account at <https://dash.cloudflare.com/sign-up>
   (email + password; skip adding a payment method / domain).
2. From this folder:

   ```sh
   cd telemetry
   npm install
   npx wrangler login          # opens the browser once
   npm run db:create           # prints the D1 database_id
   cp wrangler.toml.example wrangler.toml
   # edit wrangler.toml: paste the database_id
   npm run db:migrate:remote   # creates the reports table
   ```

3. Create the read token (long random string), store it in Secure
   Vault, and set it as a Worker secret — never commit it:

   ```sh
   npx wrangler secret put READ_TOKEN   # paste the token when asked
   npm run deploy                       # prints the Worker URL
   ```

4. Point the game at it: in `../src/content/config.js` set

   ```js
   export const TELEMETRY = {
     endpoint: 'https://starfighter-telemetry.<your-account>.workers.dev/v1/session',
   };
   ```

   then publish the game as usual (version bump + Raz's approval).
   Until this step the client is fully disabled: no consent prompt,
   no sends.

5. Smoke test: open the game, accept “Help us improve”, play a
   chapter, then read reports back:

   ```sh
   TELEMETRY_READ_URL=https://starfighter-telemetry.<your-account>.workers.dev/v1/reports \
   TELEMETRY_READ_TOKEN=<secret> \
   node tools/alerts.mjs
   ```

## Alerts (thresholds, no LLM)

`tools/alerts.mjs` fetches reports since its last run and exits
`0` (quiet), `2` (alert printed) or `1` (check failed). It alerts on:
any WebGL context loss, a new error type per version, sustained frame
p95 > 34 ms (3+ reports) or a single p95 > 50 ms, and error outcomes
above 20% of a 10+ report window. The same alert does not repeat
within 24 h (state in `tools/.alerts-state.json`, gitignored).

Run it hourly from cron or a Muse hook so a human/Muse only looks
when a threshold crosses — that keeps both noise and usage near zero:

```cron
7 * * * * cd /path/to/starfighter/telemetry && TELEMETRY_READ_URL=... TELEMETRY_READ_TOKEN=... node tools/alerts.mjs >> alerts.log 2>&1
```

A weekly manual/Muse scan of the read API covers slow patterns the
thresholds miss (balance drop-off by chapter, tier distribution).

## Security

- **No secrets in the client.** Everything in browser code is public;
  the game holds no key and has no read access.
- **Write abuse is bounded, not prevented.** Anyone can POST junk to
  a public endpoint. Defenses: strict allowlist validation (unknown
  fields rejected), 8 KB body cap, per-IP rate limit (10/min),
  5,000 stored reports/day self-cap (above it: `204`, store nothing),
  CORS locked to the game origin for browsers. Worst case is noise in
  the data for a day — not a bill, not a breach, no control over the
  game or any account.
- **Read access** needs the `READ_TOKEN` secret (constant-time
  compared). Rotate with `wrangler secret put READ_TOKEN` and update
  Secure Vault + the alerts environment.
- **IP addresses** are used only as the transient rate-limit key and
  are never logged or stored. The Worker logs nothing.
- **Retention:** daily cron deletes reports older than 90 days.

## Costs

Expected $0. The daily self-cap keeps storage far under D1 free
limits even under spam, and the free plan has no payment method to
charge. If the game ever outgrows ~5,000 sessions/day, revisit caps
before considering Workers Paid ($5/mo) — that is a deliberate
decision, never an automatic upgrade.
