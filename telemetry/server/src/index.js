// Starfighter telemetry Worker (Cloudflare Workers + D1, free tier).
//
// Routes:
//   POST /v1/session   ingest one session summary (public, validated,
//                      rate-capped; see validate.js + payload-v1.md)
//   GET  /v1/reports   read reports back (Bearer READ_TOKEN secret;
//                      the token lives in `wrangler secret` + Secure
//                      Vault, never in this repo or in the game)
//   GET  /healthz      liveness, no data
//
// Security notes (see telemetry/README.md + PRIVACY.md):
//  - No secrets in the client; the game can only write, never read.
//  - Source IP is used transiently as the rate-limit key by the
//    platform binding and is never logged or stored by this code.
//  - Daily self-cap: above DAILY_REPORT_CAP stored reports the Worker
//    answers 204 and stores nothing, so spam can never create a bill
//    or fill the database. Free-plan limits stop the Worker; they
//    never charge (no payment method on the account).
//  - Retention: scheduled() deletes reports older than 90 days.

import { validatePayload, MAX_BODY_BYTES } from './validate.js';

const DAILY_REPORT_CAP = 5000;
const RETENTION_DAYS = 90;
const DEFAULT_ALLOWED_ORIGIN = 'https://razashtar93.github.io';

function corsHeaders(env, request) {
  const allowed = env.ALLOWED_ORIGIN || DEFAULT_ALLOWED_ORIGIN;
  const origin = request.headers.get('Origin');
  const headers = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin === allowed) headers['Access-Control-Allow-Origin'] = allowed;
  return headers;
}

const json = (env, request, status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', ...corsHeaders(env, request) },
});

// Length-safe constant-time comparison for the read token.
function tokenMatches(provided, expected) {
  if (!provided || !expected || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

async function ingest(request, env) {
  // Per-IP rate limit via the platform binding when configured
  // (wrangler.toml.example). The key is transient; nothing is stored.
  if (env.RATE_LIMITER) {
    const key = request.headers.get('CF-Connecting-IP') || 'unknown';
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) return json(env, request, 429, { error: 'rate limited' });
  }
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY_BYTES) return json(env, request, 413, { error: 'body too large' });
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return json(env, request, 413, { error: 'body too large' });
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch {
    return json(env, request, 400, { error: 'body must be JSON' });
  }
  const result = validatePayload(parsed);
  if (!result.ok) return json(env, request, 400, { error: result.error });
  const p = result.value;

  // Insert only under the daily self-cap (single statement, so the
  // check and the write cannot race apart in a useful way).
  const inserted = await env.DB.prepare(
    `INSERT INTO reports (
       received_at, game_version, session_id, chapter, zone, duration_sec,
       outcome, frame_avg, frame_p95, frame_p99, frame_max, spikes50,
       draw_calls_max, triangles_max, quality, quality_tier_max,
       tier_changes, pixel_ratio_cap, viewport, dpr, os_family,
       browser_family, gpu_family, error_count, payload_json)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
            ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25
     WHERE (SELECT COUNT(*) FROM reports
            WHERE received_at >= strftime('%Y-%m-%dT00:00:00Z', 'now')) < ?26`,
  ).bind(
    new Date().toISOString(), p.gameVersion, p.sessionId, p.chapter, p.zone,
    p.durationSec, p.outcome, p.frameMs.avg, p.frameMs.p95, p.frameMs.p99,
    p.frameMs.max, p.frameMs.spikes50, p.drawCallsMax, p.trianglesMax,
    p.quality, p.qualityTierMax, p.tierChanges, p.pixelRatioCap,
    p.viewport, p.dpr, p.osFamily, p.browserFamily, p.gpuFamily,
    p.errors.length, JSON.stringify(p), DAILY_REPORT_CAP,
  ).run();

  // 204 whether stored or dropped by the daily cap: the client is
  // fire-and-forget and must not retry or surface telemetry state.
  return new Response(null, {
    status: 204,
    headers: { ...corsHeaders(env, request), 'X-Telemetry-Stored': inserted.meta?.changes ? '1' : '0' },
  });
}

async function readReports(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const provided = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!tokenMatches(provided, env.READ_TOKEN || '')) {
    return json(env, request, 401, { error: 'unauthorized' });
  }
  const url = new URL(request.url);
  const since = url.searchParams.get('since') || '1970-01-01T00:00:00Z';
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(since)) {
    return json(env, request, 400, { error: 'since must be an ISO timestamp' });
  }
  const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get('limit')) || 200));
  const { results } = await env.DB.prepare(
    'SELECT received_at, payload_json FROM reports WHERE received_at > ?1 ORDER BY received_at ASC LIMIT ?2',
  ).bind(since, limit).all();
  return json(env, request, 200, {
    reports: results.map((row) => ({
      receivedAt: row.received_at,
      ...JSON.parse(row.payload_json),
    })),
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }
    if (url.pathname === '/healthz' && request.method === 'GET') {
      return json(env, request, 200, { ok: true });
    }
    if (url.pathname === '/v1/session' && request.method === 'POST') {
      return ingest(request, env);
    }
    if (url.pathname === '/v1/reports' && request.method === 'GET') {
      return readReports(request, env);
    }
    return json(env, request, 404, { error: 'not found' });
  },

  // Daily cron (wrangler.toml [triggers]): retention cleanup.
  async scheduled(_event, env) {
    await env.DB.prepare(
      "DELETE FROM reports WHERE received_at < datetime('now', ?1)",
    ).bind(`-${RETENTION_DAYS} days`).run();
  },
};
