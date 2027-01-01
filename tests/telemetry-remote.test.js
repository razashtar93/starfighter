// Remote telemetry (v3.4.0): client consent/rate/payload contract,
// Worker validation, and threshold alerts. The payload allowlist is
// the privacy contract — these tests fail if a field sneaks in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  createTelemetryClient, deviceClassOf, CONSENT_KEY,
  MIN_SEND_INTERVAL_MS, MAX_SENDS_PER_SESSION, MAX_PAYLOAD_BYTES,
} from '../src/observability/telemetry-client.js?v=3.5.0';
import { validatePayload } from '../telemetry/server/src/validate.js';
import { evaluateThresholds, THRESHOLDS } from '../telemetry/tools/alerts.mjs';
import worker from '../telemetry/server/src/index.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

function harness({ endpoint = 'https://telemetry.example/v1/session' } = {}) {
  const store = new Map();
  const sent = [];
  let clock = 1_000_000;
  const client = createTelemetryClient({
    endpoint,
    version: '3.4.0',
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
    sendBeacon: (url, blob) => { sent.push({ url, blob }); return true; },
    fetchFn: async (url, opts) => { sent.push({ url, body: opts.body }); return { ok: true }; },
    now: () => clock,
    randomUUID: () => '123e4567-e89b-12d3-a456-426614174000',
    device: { osFamily: 'iOS', browserFamily: 'Safari', gpuFamily: 'Apple GPU' },
    context: () => ({
      chapter: 3, zone: 'planet', quality: 'auto', qualityTier: 1,
      pixelRatioCap: 1.4, viewport: '932x430', dpr: 3,
      drawCalls: 303, triangles: 1_706_700,
    }),
  });
  return { client, sent, store, advance: (ms) => { clock += ms; } };
}

test('no consent = no collection, no send, prompt only with endpoint', () => {
  const { client, sent } = harness();
  assert.equal(client.consent, null);
  assert.equal(client.shouldPrompt(), true);
  client.observe(16);
  client.noteError('js-error', 'boom');
  assert.equal(client.flush('playing'), false);
  assert.equal(sent.length, 0);
  assert.equal(client.previewPayload().frameMs.avg, 0, 'nothing collected pre-consent');

  const noEndpoint = harness({ endpoint: '' }).client;
  assert.equal(noEndpoint.shouldPrompt(), false, 'no nagging before server exists');
  noEndpoint.setConsent('granted');
  assert.equal(noEndpoint.flush('playing'), false, 'disabled gracefully without endpoint');
});

test('consent persists as choice only; session id is per-load random', () => {
  const { client, store } = harness();
  client.setConsent('denied');
  assert.equal(client.shouldPrompt(), false);
  const stored = JSON.parse(store.get(CONSENT_KEY));
  assert.deepEqual(Object.keys(stored).sort(), ['at', 'choice']);
  assert.ok(!JSON.stringify(stored).includes(client.sessionId),
    'session id never persisted');
  client.setConsent('granted');
  assert.equal(client.isEnabled(), true);
  client.setConsent('denied');
  assert.equal(client.flush('playing'), false, 'revoking stops sends immediately');
});

test('payload matches the v1 allowlist exactly and validates server-side', async () => {
  const { client, sent, advance } = harness();
  client.setConsent('granted');
  for (let i = 0; i < 100; i++) client.observe(16);
  client.observe(80); // one spike
  client.tick(1_000_000 + 5000); // perf-context sample
  advance(31_000);
  assert.equal(client.flush('chapter-complete'), true);
  assert.equal(sent.length, 1);
  const body = sent[0].body;
  assert.ok(new TextEncoder().encode(body).length < MAX_PAYLOAD_BYTES);
  const payload = JSON.parse(body);
  assert.deepEqual(Object.keys(payload).sort(), [
    'browserFamily', 'chapter', 'drawCallsMax', 'dpr', 'durationSec',
    'errors', 'frameMs', 'gameVersion', 'gpuFamily', 'osFamily',
    'outcome', 'pixelRatioCap', 'quality', 'qualityTierMax', 'schema',
    'sessionId', 'tierChanges', 'trianglesMax', 'viewport', 'zone',
  ].sort());
  assert.equal(payload.frameMs.spikes50, 1);
  assert.ok(payload.frameMs.p95 >= 16 && payload.frameMs.p99 >= 16);
  assert.equal(payload.drawCallsMax, 303);
  const validated = validatePayload(payload);
  assert.equal(validated.ok, true, validated.error);
  assert.deepEqual(validated.value, payload, 'client and server contracts agree');
  for (const banned of ['name', 'email', 'ip', 'location', 'userAgent']) {
    assert.ok(!(banned in payload), `payload has no ${banned}`);
  }
});

test('rate caps: 1 per 30s, queued outcome, 20 per session, final beacon', () => {
  const { client, sent, advance } = harness();
  client.setConsent('granted');
  client.observe(16);
  assert.equal(client.flush('playing'), true);
  assert.equal(client.flush('victory'), false, 'inside 30s cap');
  advance(MIN_SEND_INTERVAL_MS - 1);
  client.tick(1_000_000 + MIN_SEND_INTERVAL_MS - 1);
  assert.equal(sent.length, 1, 'queued outcome waits for the cap');
  advance(1);
  client.tick(1_000_000 + MIN_SEND_INTERVAL_MS);
  assert.equal(sent.length, 2, 'queued outcome sent when cap lifts');
  // Final beacon may bypass the interval once...
  assert.equal(client.flush('playing', { beacon: true, final: true }), true);
  // ...but never the per-session cap.
  for (let i = 0; i < MAX_SENDS_PER_SESSION; i++) {
    advance(MIN_SEND_INTERVAL_MS);
    client.flush('playing');
  }
  assert.equal(client.sends, MAX_SENDS_PER_SESSION);
  advance(MIN_SEND_INTERVAL_MS);
  assert.equal(client.flush('playing', { final: true }), false);
});

test('errors are capped, truncated and flush as error/context-lost', () => {
  const { client, sent } = harness();
  client.setConsent('granted');
  client.noteError('webglcontextlost', 'x'.repeat(500));
  assert.equal(sent.length, 1);
  const payload = JSON.parse(sent[0].body);
  assert.equal(payload.outcome, 'context-lost');
  assert.equal(payload.errors[0].message.length, 200);
});

test('device classes are coarse buckets, never raw strings', () => {
  const ios = deviceClassOf({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
    gpuRenderer: 'Apple A18 Pro GPU',
  });
  assert.deepEqual(ios, { osFamily: 'iOS', browserFamily: 'Safari', gpuFamily: 'Apple GPU' });
  const android = deviceClassOf({
    userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile Safari/537.36',
    gpuRenderer: 'Adreno (TM) 750',
  });
  assert.deepEqual(android, { osFamily: 'Android', browserFamily: 'Chrome', gpuFamily: 'Adreno' });
});

test('server validation rejects unknown fields and out-of-range values', () => {
  const { client } = harness();
  client.setConsent('granted');
  const good = client.previewPayload();
  assert.equal(validatePayload(good).ok, true);
  assert.equal(validatePayload({ ...good, email: 'a@b.c' }).ok, false);
  assert.equal(validatePayload({ ...good, schema: 2 }).ok, false);
  assert.equal(validatePayload({ ...good, chapter: 500 }).ok, false);
  assert.equal(validatePayload({ ...good, outcome: 'hacked' }).ok, false);
  assert.equal(validatePayload({ ...good, frameMs: { ...good.frameMs, fps: 60 } }).ok, false);
  assert.equal(validatePayload({
    ...good,
    errors: Array.from({ length: 6 }, () => ({ type: 'x', atSec: 1, message: '' })),
  }).ok, false);
  assert.equal(validatePayload(null).ok, false);
  assert.equal(validatePayload('nope').ok, false);
});

test('worker: ingest validates, read API needs token, CORS locked', async () => {
  const rows = [];
  const env = {
    READ_TOKEN: 'test-secret-token',
    ALLOWED_ORIGIN: 'https://razashtar93.github.io',
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            this.args = args;
            return this;
          },
          async run() {
            if (sql.startsWith('INSERT')) {
              rows.push({ received_at: this.args[0], payload_json: this.args[24] });
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
          async all() { return { results: rows }; },
        };
      },
    },
  };
  const { client } = harness();
  client.setConsent('granted');
  const payload = client.previewPayload();
  const post = (body, origin = 'https://razashtar93.github.io') => worker.fetch(
    new Request('https://telemetry.example/v1/session', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: origin },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }), env);

  const ok = await post(payload);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'),
    'https://razashtar93.github.io');
  assert.equal(rows.length, 1);
  assert.equal((await post({ ...payload, email: 'a@b.c' })).status, 400);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post('x'.repeat(9000))).status, 413);
  const evilOrigin = await post(payload, 'https://evil.example');
  assert.equal(evilOrigin.headers.get('Access-Control-Allow-Origin'), null,
    'CORS does not reflect unknown origins');

  const readNoToken = await worker.fetch(
    new Request('https://telemetry.example/v1/reports'), env);
  assert.equal(readNoToken.status, 401);
  const readOk = await worker.fetch(new Request(
    'https://telemetry.example/v1/reports?since=1970-01-01T00:00:00Z',
    { headers: { Authorization: 'Bearer test-secret-token' } }), env);
  assert.equal(readOk.status, 200);
  const { reports } = await readOk.json();
  assert.equal(reports.length, 2, 'both accepted posts stored');
  assert.equal(reports[0].gameVersion, '3.4.0');
  assert.ok(reports[0].receivedAt);
  const health = await worker.fetch(
    new Request('https://telemetry.example/healthz'), env);
  assert.equal(health.status, 200);
});

test('alerts: thresholds fire once, cooldown dedupes, quiet when healthy', () => {
  const base = {
    receivedAt: '2026-12-26T10:00:00Z', gameVersion: '3.4.0', chapter: 3,
    zone: 'planet', outcome: 'playing', osFamily: 'iOS', gpuFamily: 'Apple GPU',
    qualityTierMax: 1, drawCallsMax: 303, trianglesMax: 1_700_000,
    frameMs: { avg: 16, p95: 20, p99: 30, max: 40, spikes50: 0 }, errors: [],
  };
  const healthy = evaluateThresholds([base, base], {}, 1000);
  assert.equal(healthy.alerts.length, 0);

  const lost = { ...base, outcome: 'context-lost' };
  const first = evaluateThresholds([lost], {}, 1000);
  assert.equal(first.alerts.length, 1);
  assert.equal(first.alerts[0].kind, 'context-lost');
  const repeat = evaluateThresholds([lost], first.state, 2000);
  assert.equal(repeat.alerts.length, 0, 'cooldown dedupes');
  const afterCooldown = evaluateThresholds([lost], first.state,
    1000 + THRESHOLDS.cooldownMs + 1);
  assert.equal(afterCooldown.alerts.length, 1, 'alerts again after cooldown');

  const slow = { ...base, frameMs: { ...base.frameMs, p95: 40 } };
  assert.equal(evaluateThresholds([slow, slow], {}, 1000).alerts.length, 0,
    'two slow reports stay under the sustained threshold');
  assert.equal(evaluateThresholds([slow, slow, slow], {}, 1000).alerts[0].kind, 'slow-fps');
  const catastrophic = { ...base, frameMs: { ...base.frameMs, p95: 80 } };
  assert.equal(evaluateThresholds([catastrophic], {}, 1000).alerts[0].kind,
    'catastrophic-fps');
  const jsError = { ...base, outcome: 'error',
    errors: [{ type: 'js-error', atSec: 5, message: 'boom' }] };
  assert.equal(evaluateThresholds([jsError], {}, 1000).alerts[0].kind, 'new-error');
});

test('repo layout: telemetry server, schema, docs and privacy are in place', () => {
  for (const path of [
    '../telemetry/README.md',
    '../telemetry/schema/payload-v1.md',
    '../telemetry/server/src/index.js',
    '../telemetry/server/src/validate.js',
    '../telemetry/migrations/0001_init.sql',
    '../telemetry/tools/alerts.mjs',
    '../telemetry/wrangler.toml.example',
    '../PRIVACY.md',
  ]) {
    assert.ok(existsSync(new URL(path, import.meta.url)), `${path} exists`);
  }
  const worker = read('../telemetry/server/src/index.js');
  assert.ok(worker.includes("'/v1/session'") && worker.includes("'/v1/reports'"));
  assert.ok(worker.includes('READ_TOKEN'), 'read API is token-protected');
  assert.ok(!worker.includes('console.log'), 'worker never logs payloads/IPs');
  const html = read('../index.html');
  assert.ok(html.includes('telemetryConsentOverlay'), 'consent prompt in markup');
  assert.ok(html.includes('telemetryToggle'), 'settings toggle in markup');
  assert.ok(html.includes('Help us improve'), 'opt-in copy is English');
  const config = read('../src/content/config.js');
  assert.ok(config.includes("endpoint: ''"),
    'endpoint ships empty until the Worker is deployed');
});
