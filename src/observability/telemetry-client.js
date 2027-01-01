// Remote telemetry client (v3.4.0): opt-in, anonymous session summaries
// sent to the telemetry Worker in telemetry/ (see PRIVACY.md and
// telemetry/README.md). Separate from src/observability/telemetry.js, which is the
// local ring buffer / QA overlay and never leaves the device.
//
// Privacy contract, enforced here and re-validated server-side:
//  - Nothing is collected or sent before the player opts in
//    ("Help us improve" prompt on first run, Settings toggle after).
//    No consent = observe()/noteError() are no-ops.
//  - Payload is a fixed allowlist (telemetry/schema/payload-v1.md):
//    game/perf numbers and coarse device classes only. No name, email,
//    IP, location, full user-agent or persistent identifier. The
//    session id is random per page load and never persisted; only the
//    consent choice itself is stored (localStorage), so we do not nag.
//  - Hard caps: payload < 4 KB, at most 1 send per 30 s, at most 20
//    sends per session. A failed send is dropped silently — telemetry
//    must never affect gameplay or phone performance.
//  - Endpoint unset (server not deployed yet) = fully disabled,
//    gracefully: no prompt, no sends, no errors.
//
// Phone budget: observe() is a histogram increment (preallocated
// Uint32Array, no per-frame allocation); aggregation + JSON happen at
// most once per 30 s at send time. tick() is one time comparison per
// frame plus a perf-context sample every 5 s.

export const TELEMETRY_SCHEMA = 1;
export const CONSENT_KEY = 'starfighter-telemetry-consent-v1';
export const MIN_SEND_INTERVAL_MS = 30_000;
export const MAX_SENDS_PER_SESSION = 20;
export const MAX_PAYLOAD_BYTES = 4096;
const MAX_ERRORS_PER_REPORT = 5;
const MAX_ERROR_MESSAGE_CHARS = 200;
const HISTOGRAM_BINS = 201; // 0..200 ms in 1 ms bins, last bin = overflow
const PERF_SAMPLE_INTERVAL_MS = 5_000;

const OUTCOMES = new Set([
  'playing', 'defeated', 'victory', 'chapter-complete', 'error', 'context-lost',
]);

function randomSessionId(randomUUID) {
  if (typeof randomUUID === 'function') {
    try { return randomUUID(); } catch { /* fall through */ }
  }
  // Fallback: 128 bits of Math.random hex. Not an identifier for a
  // person — it only groups one page load's reports together.
  let out = '';
  for (let i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

// Coarse device classes only. The raw user-agent / GPU renderer string
// never leaves the device; they are bucketed here.
export function deviceClassOf({ userAgent = '', gpuRenderer = '' } = {}) {
  const ua = String(userAgent);
  const osFamily = /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Macintosh|Mac OS X/.test(ua) ? 'macOS'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux' : 'Other';
  const browserFamily = /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Edg\//.test(ua) ? 'Edge'
    : /Safari\//.test(ua) ? 'Safari' : 'Other';
  const gpu = String(gpuRenderer);
  const gpuFamily = /Apple/.test(gpu) ? 'Apple GPU'
    : /Adreno/.test(gpu) ? 'Adreno'
    : /Mali/.test(gpu) ? 'Mali'
    : /PowerVR/.test(gpu) ? 'PowerVR'
    : /ANGLE|SwiftShader/.test(gpu) ? 'Software GL' : 'Other GPU';
  return { osFamily, browserFamily, gpuFamily };
}

function readConsent(storage) {
  try {
    const raw = storage?.getItem(CONSENT_KEY);
    if (!raw) return null; // never asked
    const parsed = JSON.parse(raw);
    return parsed?.choice === 'granted' || parsed?.choice === 'denied'
      ? parsed.choice : null;
  } catch { return null; }
}

export function createTelemetryClient({
  endpoint = '',
  version = '0.0.0',
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  sendBeacon = typeof navigator !== 'undefined' && navigator.sendBeacon
    ? navigator.sendBeacon.bind(navigator) : null,
  fetchFn = typeof fetch !== 'undefined' ? fetch : null,
  now = () => Date.now(),
  randomUUID = typeof crypto !== 'undefined' ? crypto.randomUUID?.bind(crypto) : null,
  device = {},
  context = () => ({}), // () => {chapter, zone, quality, qualityTier,
                         //        pixelRatioCap, viewport, dpr,
                         //        drawCalls, triangles}
} = {}) {
  const sessionId = randomSessionId(randomUUID);
  const startedAt = now();
  let consent = readConsent(storage); // 'granted' | 'denied' | null
  let sends = 0;
  let lastSentAt = -Infinity;
  let lastPerfSampleAt = -Infinity;
  let pendingOutcome = null; // flush requested inside the rate cap

  // Frame-time histogram + running aggregates (reset after each send,
  // so every report describes the window since the previous one).
  const histogram = new Uint32Array(HISTOGRAM_BINS);
  let frameCount = 0;
  let frameSum = 0;
  let frameMax = 0;
  let spikes50 = 0;
  let drawCallsMax = 0;
  let trianglesMax = 0;
  let qualityTierMax = 0;
  let tierChanges = 0;
  let lastTier = null;
  const errors = [];

  const enabled = () => !!endpoint && consent === 'granted';

  function percentile(p) {
    if (!frameCount) return 0;
    const target = Math.max(1, Math.ceil(frameCount * p));
    let seen = 0;
    for (let bin = 0; bin < HISTOGRAM_BINS; bin++) {
      seen += histogram[bin];
      if (seen >= target) return bin;
    }
    return HISTOGRAM_BINS - 1;
  }

  function resetWindow() {
    histogram.fill(0);
    frameCount = 0; frameSum = 0; frameMax = 0; spikes50 = 0;
    drawCallsMax = 0; trianglesMax = 0;
    errors.length = 0;
  }

  function buildPayload(outcome) {
    const ctx = context() || {};
    const round1 = (v) => Math.round(v * 10) / 10;
    return {
      schema: TELEMETRY_SCHEMA,
      gameVersion: String(version),
      sessionId,
      chapter: Math.max(0, Math.min(99, Math.floor(ctx.chapter ?? 0))),
      zone: ctx.zone === 'planet' ? 'planet' : 'space',
      durationSec: Math.max(0, Math.round((now() - startedAt) / 1000)),
      outcome: OUTCOMES.has(outcome) ? outcome : 'playing',
      frameMs: {
        avg: frameCount ? round1(frameSum / frameCount) : 0,
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: round1(frameMax),
        spikes50,
      },
      drawCallsMax: Math.floor(drawCallsMax),
      trianglesMax: Math.floor(trianglesMax),
      quality: ['low', 'auto', 'high'].includes(ctx.quality) ? ctx.quality : 'auto',
      qualityTierMax,
      tierChanges,
      pixelRatioCap: round1(ctx.pixelRatioCap ?? 1),
      viewport: /^\d{2,5}x\d{2,5}$/.test(ctx.viewport ?? '') ? ctx.viewport : '0x0',
      dpr: round1(ctx.dpr ?? 1),
      osFamily: device.osFamily ?? 'Other',
      browserFamily: device.browserFamily ?? 'Other',
      gpuFamily: device.gpuFamily ?? 'Other GPU',
      errors: errors.slice(0, MAX_ERRORS_PER_REPORT),
    };
  }

  function transport(body, beacon) {
    // text/plain avoids a CORS preflight (the body is still JSON; the
    // Worker parses it regardless of content type). sendBeacon is the
    // reliable path on pagehide/visibilitychange; fetch-keepalive is
    // the fallback. Both are fire-and-forget.
    try {
      if (beacon && sendBeacon) {
        return sendBeacon(endpoint, new Blob([body], { type: 'text/plain;charset=UTF-8' }));
      }
      if (fetchFn) {
        const p = fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body,
          keepalive: true,
          credentials: 'omit',
          mode: 'cors',
        });
        p?.catch?.(() => { /* dropped silently */ });
        return true;
      }
      if (sendBeacon) {
        return sendBeacon(endpoint, new Blob([body], { type: 'text/plain;charset=UTF-8' }));
      }
    } catch { /* telemetry must never break the game */ }
    return false;
  }

  const api = {
    get consent() { return consent; },
    get sessionId() { return sessionId; },
    get sends() { return sends; },
    get endpointConfigured() { return !!endpoint; },
    // Ask once, on first run, and only once a server actually exists.
    shouldPrompt() { return !!endpoint && consent === null; },
    isEnabled: enabled,

    setConsent(choice) {
      consent = choice === 'granted' ? 'granted' : 'denied';
      try {
        storage?.setItem(CONSENT_KEY, JSON.stringify({ choice: consent, at: now() }));
      } catch { /* private mode: choice lasts for this session only */ }
      if (consent !== 'granted') { resetWindow(); pendingOutcome = null; }
      return consent;
    },

    // Per-frame, allocation-free. No-op until consent is granted.
    observe(frameMs) {
      if (!enabled() || !(frameMs > 0) || !Number.isFinite(frameMs)) return;
      const bin = frameMs >= HISTOGRAM_BINS - 1 ? HISTOGRAM_BINS - 1 : Math.floor(frameMs);
      histogram[bin]++;
      frameCount++;
      frameSum += frameMs;
      if (frameMs > frameMax) frameMax = frameMs;
      if (frameMs > 50) spikes50++;
    },

    noteError(type, message = '') {
      if (!enabled()) return;
      if (errors.length < MAX_ERRORS_PER_REPORT) {
        errors.push({
          type: String(type).slice(0, 40),
          atSec: Math.max(0, Math.round((now() - startedAt) / 1000)),
          message: String(message).slice(0, MAX_ERROR_MESSAGE_CHARS),
        });
      }
      // Errors are the reports that matter most: flush now if the
      // rate cap allows, otherwise queue for the next allowed send.
      api.flush(type === 'webglcontextlost' ? 'context-lost' : 'error');
    },

    // Cheap per-frame driver: periodic report + perf-context sampling.
    tick(nowMs = now()) {
      if (!enabled()) return;
      if (nowMs - lastPerfSampleAt >= PERF_SAMPLE_INTERVAL_MS) {
        lastPerfSampleAt = nowMs;
        const ctx = context() || {};
        if (ctx.drawCalls > drawCallsMax) drawCallsMax = ctx.drawCalls;
        if (ctx.triangles > trianglesMax) trianglesMax = ctx.triangles;
        const tier = ctx.qualityTier ?? 0;
        if (tier > qualityTierMax) qualityTierMax = tier;
        if (lastTier !== null && tier !== lastTier) tierChanges++;
        lastTier = tier;
      }
      if (pendingOutcome && nowMs - lastSentAt >= MIN_SEND_INTERVAL_MS) {
        const outcome = pendingOutcome;
        pendingOutcome = null;
        api.flush(outcome);
      } else if (frameCount > 0 && nowMs - lastSentAt >= MIN_SEND_INTERVAL_MS
        && nowMs - startedAt >= MIN_SEND_INTERVAL_MS) {
        api.flush('playing');
      }
    },

    // Send one report if consent, endpoint and caps allow. Returns
    // true only when a send was actually attempted.
    flush(outcome = 'playing', { beacon = false, final = false } = {}) {
      if (!enabled() || sends >= MAX_SENDS_PER_SESSION) return false;
      const at = now();
      if (!final && at - lastSentAt < MIN_SEND_INTERVAL_MS) {
        pendingOutcome = outcome; // tick() sends it when the cap lifts
        return false;
      }
      // Final (session-end) beacon may bypass the interval once, but
      // never the per-session send cap.
      const payload = buildPayload(outcome);
      let body = JSON.stringify(payload);
      if (new TextEncoder().encode(body).length > MAX_PAYLOAD_BYTES) {
        payload.errors = payload.errors.slice(0, 1);
        body = JSON.stringify(payload);
        if (new TextEncoder().encode(body).length > MAX_PAYLOAD_BYTES) return false;
      }
      const attempted = transport(body, beacon || final);
      if (attempted) {
        sends++;
        lastSentAt = at;
        pendingOutcome = null;
        resetWindow();
      }
      return attempted;
    },

    // Test/QA surface: the exact payload that would be sent now.
    previewPayload(outcome = 'playing') { return buildPayload(outcome); },
  };
  return api;
}

// Browser convenience constructor used by main.js: buckets the device
// classes on-device (raw UA / GPU strings never leave it) and adds
// viewport/DPR to the caller's game context at send time.
export function createBrowserTelemetryClient({ endpoint, version, canvas, context }) {
  let gpuRenderer = '';
  try {
    const gl = canvas?.getContext?.('webgl2') || canvas?.getContext?.('webgl');
    const ext = gl?.getExtension?.('WEBGL_debug_renderer_info');
    gpuRenderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  } catch { /* coarse class falls back to Other GPU */ }
  return createTelemetryClient({
    endpoint,
    version,
    device: deviceClassOf({
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      gpuRenderer,
    }),
    context: () => ({
      ...context(),
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      dpr: window.devicePixelRatio || 1,
    }),
  });
}

// Browser hooks, wired from main.js: JS errors, WebGL context loss and
// session end. Every handler is guarded — telemetry never throws into
// the game.
export function attachTelemetryHooks(client, {
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  canvas = null,
} = {}) {
  if (!win) return;
  win.addEventListener('error', (e) => {
    try { client.noteError('js-error', e?.message ?? ''); } catch { /* ignore */ }
  });
  win.addEventListener('unhandledrejection', (e) => {
    try { client.noteError('unhandled-rejection', e?.reason?.message ?? String(e?.reason ?? '')); }
    catch { /* ignore */ }
  });
  canvas?.addEventListener?.('webglcontextlost', () => {
    try { client.noteError('webglcontextlost', 'WebGL context lost'); } catch { /* ignore */ }
  });
  win.addEventListener('pagehide', () => {
    try { client.flush('playing', { beacon: true, final: true }); } catch { /* ignore */ }
  });
  doc?.addEventListener?.('visibilitychange', () => {
    if (doc.hidden) {
      try { client.flush('playing', { beacon: true }); } catch { /* ignore */ }
    }
  });
}
