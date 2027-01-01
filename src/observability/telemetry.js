// Observability: ring-buffer frame samples + event log (pure, no imports,
// no cycles). Wired from main.js; exposed as window.__starfighterTelemetry
// for the autopilot QA harness (qa/autopilot.mjs) and dev debugging.
// Optional on-screen overlay via ?telemetry=1 — small, transparent, off
// by default. Recording is on by default so a playtest is always captured;
// start()/stop() gate it. Frame slots are preallocated and reused, so the
// per-frame sample allocates nothing in steady state.

const DEG = 180 / Math.PI;
const clamp01 = (v) => Math.max(-1, Math.min(1, v));

// Nose direction for a yaw/pitch (same convention as sim.forwardOf).
export function noseOf(yaw, pitch) {
  return {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
}

// Angle in degrees between where the nose points and where the ship is
// actually travelling. The flight invariant: ~0 always (velocity is
// aligned with the nose). null when (near) stationary — angle undefined.
export function noseVelocityAngleDeg(yaw, pitch, vx, vy, vz) {
  const speed = Math.hypot(vx, vy, vz);
  if (!(speed > 0.01)) return null;
  const n = noseOf(yaw, pitch);
  const dot = clamp01((n.x * vx + n.y * vy + n.z * vz) / speed);
  return Math.acos(dot) * DEG;
}

// Camera-behind check: how far behind the ship the camera sits along the
// nose axis, and viewDot = behind/distance (1 = dead behind, <=0 = in
// front of the ship, which must never happen in flight).
export function cameraBehind(player, camera) {
  const n = noseOf(player.yaw, player.pitch);
  const rx = camera.x - player.x, ry = camera.y - player.y, rz = camera.z - player.z;
  const distance = Math.hypot(rx, ry, rz);
  const behindDistance = -(rx * n.x + ry * n.y + rz * n.z);
  return {
    behindDistance,
    distance,
    viewDot: distance > 0.001 ? behindDistance / distance : null,
  };
}

// Summary stats over a numeric series (nulls/NaN skipped).
export function seriesStats(values) {
  const xs = [];
  for (const v of values) if (typeof v === 'number' && Number.isFinite(v)) xs.push(v);
  if (!xs.length) return { count: 0, avg: null, p95: null, max: null, min: null };
  xs.sort((a, b) => a - b);
  let sum = 0;
  for (const v of xs) sum += v;
  return {
    count: xs.length,
    avg: sum / xs.length,
    p95: xs[Math.min(xs.length - 1, Math.floor(xs.length * 0.95))],
    max: xs[xs.length - 1],
    min: xs[0],
  };
}

function emptyFrame() {
  return {
    t: 0, dt: 0, frameMs: 0,
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0,
    vx: 0, vy: 0, vz: 0, noseVelAngleDeg: null,
    camX: 0, camY: 0, camZ: 0, behindDistance: 0, cameraDistance: 0, viewDot: null,
    chapter: 0, zone: '', enemiesAlive: 0, dronesAlive: 0,
    hull: 0, shield: 0, steerX: 0, steerY: 0, fire: false, ball: false,
    ballState: '', throttle: 0,
  };
}

// Sim event types worth logging verbatim; 'briefing' becomes 'chapter'.
const LOGGED_SIM_EVENTS = new Set([
  'ballChargeStart', 'ballReady', 'ballFire', 'ballDischarge', 'ballWarning',
  'ballImpact', 'crash', 'victory', 'defeat', 'zone', 'enrage', 'playerHit',
]);

export function createTelemetry({ capacity = 3600, eventCapacity = 512 } = {}) {
  const frames = Array.from({ length: capacity }, emptyFrame);
  const events = []; // {t, type, ...data}; small, plain push + trim
  let head = 0;      // next slot to write
  let count = 0;     // valid slots (<= capacity)
  let total = 0;     // samples ever recorded (count + overwritten)
  let recording = true;
  let overlayEl = null;
  let perfInfoFn = null; // () => world.perfInfo(), wired by main.js
  let lastOverlayAt = -Infinity;

  function orderedFrames() {
    const out = new Array(count);
    const start = (head - count + capacity) % capacity;
    for (let i = 0; i < count; i++) out[i] = { ...frames[(start + i) % capacity] };
    return out;
  }

  const api = {
    get recording() { return recording; },
    get frameCount() { return count; },
    get totalFrames() { return total; },
    get events() { return events.map((e) => ({ ...e })); },

    setPerfInfo(fn) { perfInfoFn = fn; },
    start() { recording = true; },
    stop() { recording = false; },
    clear() {
      head = 0; count = 0; total = 0; events.length = 0;
    },

    recordEvent(type, data = {}, t = null) {
      events.push({ t, type, ...data });
      if (events.length > eventCapacity) events.splice(0, events.length - eventCapacity);
    },

    // Translate a batch of sim events into the log (chapter starts, ball
    // lifecycle, crash, victory/defeat, zone changes...).
    noteSimEvents(simEvents, sim) {
      for (const ev of simEvents) {
        if (ev.type === 'briefing') {
          api.recordEvent('chapter', { chapter: sim.phaseIndex, mission: ev.mission }, sim.time);
        } else if (LOGGED_SIM_EVENTS.has(ev.type)) {
          const { type, ...data } = ev;
          api.recordEvent(type, data, sim.time);
        }
      }
    },

    // One frame sample. Reads sim/input/camera fields directly (no
    // intermediate object); writes into the preallocated ring slot.
    sample(t, dt, frameMs, sim, camera, input) {
      if (!recording) return null;
      const p = sim.player;
      const f = frames[head];
      const behind = cameraBehind(p, camera);
      f.t = t; f.dt = dt; f.frameMs = frameMs;
      f.x = p.x; f.y = p.y; f.z = p.z;
      f.yaw = p.yaw; f.pitch = p.pitch; f.roll = p.roll; f.speed = p.speed;
      f.vx = p.vx; f.vy = p.vy; f.vz = p.vz;
      f.noseVelAngleDeg = noseVelocityAngleDeg(p.yaw, p.pitch, p.vx, p.vy, p.vz);
      f.camX = camera.x; f.camY = camera.y; f.camZ = camera.z;
      f.behindDistance = behind.behindDistance;
      f.cameraDistance = behind.distance;
      f.viewDot = behind.viewDot;
      f.chapter = sim.phaseIndex;
      f.zone = sim.zone;
      let enemies = 0;
      for (const e of sim.enemies) if (e.alive) enemies++;
      f.enemiesAlive = enemies;
      let drones = 0;
      for (const d of sim.drones) if (d.alive) drones++;
      f.dronesAlive = drones;
      f.hull = p.hull; f.shield = p.shield;
      f.steerX = input.steerX; f.steerY = input.steerY;
      f.fire = !!input.fire; f.ball = !!input.ball;
      f.ballState = p.ballState; f.throttle = p.throttle;
      head = (head + 1) % capacity;
      if (count < capacity) count++;
      total++;
      if (overlayEl && t - lastOverlayAt > 0.25) {
        lastOverlayAt = t;
        // Phone perf readout (?telemetry=1 on Raz's iPhone): FPS and
        // frame-time p95 over the last ~4s, draw calls / triangles /
        // quality tier from the world — the numbers that decide
        // whether an effect fits the phone budget.
        const recent = [];
        for (let i = Math.max(0, count - 240); i < count; i++)
          recent.push(frames[(head - count + i + capacity * 2) % capacity].frameMs);
        const ms = seriesStats(recent);
        const fps = ms.avg ? (1000 / ms.avg).toFixed(0) : '-';
        const perf = perfInfoFn ? perfInfoFn() : null;
        overlayEl.textContent =
          `FPS ${fps}  frame avg ${ms.avg?.toFixed(1) ?? '-'}ms p95 ${ms.p95?.toFixed(1) ?? '-'}ms\n` +
          (perf ? `draws ${perf.drawCalls} tris ${(perf.triangles / 1e6).toFixed(2)}M ` +
            `quality ${perf.quality}/tier${perf.qualityTier} pr<=${perf.pixelRatioCap} ` +
            `post ${perf.postEnabled ? 'on' : 'off'}\n` : '') +
          `nose-vel ${f.noseVelAngleDeg?.toFixed(2) ?? '-'}deg\n` +
          `pitch ${(p.pitch * DEG).toFixed(0)}deg roll ${(p.roll * DEG).toFixed(0)}deg ` +
          `speed ${p.speed.toFixed(0)}\n` +
          `cam behind ${behind.behindDistance.toFixed(0)} viewDot ${behind.viewDot?.toFixed(2) ?? '-'}\n` +
          `ch${sim.phaseIndex} enemies ${enemies} drones ${drones} ` +
          `hull ${Math.round(p.hull)} shield ${Math.round(p.shield)}`;
      }
      return f;
    },

    // Plain-data snapshot for QA tools / JSON export.
    snapshot() {
      const ordered = orderedFrames();
      const frameMs = seriesStats(ordered.map((f) => f.frameMs));
      const angle = seriesStats(ordered.map((f) => f.noseVelAngleDeg));
      const viewDot = seriesStats(ordered.map((f) => f.viewDot));
      const pitch = seriesStats(ordered.map((f) => f.pitch * DEG));
      return {
        recording,
        frameCount: count,
        totalFrames: total,
        overwritten: total - count,
        frames: ordered,
        events: api.events,
        stats: {
          frameMs: { ...frameMs, spikes34: ordered.filter((f) => f.frameMs > 34).length,
            spikes50: ordered.filter((f) => f.frameMs > 50).length },
          noseVelAngleDeg: angle,
          viewDot,
          pitchDeg: pitch,
        },
      };
    },

    // Dev overlay (?telemetry=1). Transparent, top-left, never blocks input.
    setOverlay(on, doc = typeof document !== 'undefined' ? document : null) {
      if (!doc) return false;
      if (on && !overlayEl) {
        overlayEl = doc.createElement('div');
        overlayEl.id = 'telemetryOverlay';
        overlayEl.style.cssText =
          'position:fixed;left:calc(8px + env(safe-area-inset-left));' +
          'top:calc(8px + env(safe-area-inset-top));z-index:60;pointer-events:none;' +
          'font:11px/1.45 ui-monospace,monospace;color:#bfe9ff;white-space:pre;' +
          'background:rgba(2,10,24,.28);padding:6px 8px;border-radius:8px;' +
          'text-shadow:0 1px 3px rgba(0,0,0,.95)';
        doc.body.appendChild(overlayEl);
      }
      if (overlayEl) overlayEl.style.display = on ? '' : 'none';
      return !!overlayEl;
    },
    toggleOverlay() {
      const on = !overlayEl || overlayEl.style.display === 'none';
      api.setOverlay(on);
      return on;
    },
  };
  return api;
}

// window.__starfighterTelemetry: the stable QA/dev surface.
export function exposeTelemetry(telemetry, target = globalThis) {
  target.__starfighterTelemetry = {
    snapshot: () => telemetry.snapshot(),
    get events() { return telemetry.events; },
    get recording() { return telemetry.recording; },
    start: () => telemetry.start(),
    stop: () => telemetry.stop(),
    clear: () => telemetry.clear(),
    recordEvent: (type, data, t) => telemetry.recordEvent(type, data, t),
    toggleOverlay: () => telemetry.toggleOverlay(),
    // For QA harnesses that step the sim faster than rAF (headless
    // SwiftShader renders ~2fps): record a frame sample explicitly.
    sampleFrame: (t, dt, frameMs, sim, camera, input) =>
      telemetry.sample(t, dt, frameMs, sim, camera, input),
    telemetry,
  };
  return target.__starfighterTelemetry;
}
