import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTelemetry, exposeTelemetry, noseOf, noseVelocityAngleDeg,
  cameraBehind, seriesStats,
} from '../src/observability/telemetry.js?v=3.4.0';

function fakeSim(over = {}) {
  return {
    time: 0, phaseIndex: 0, zone: 'space',
    player: {
      x: 0, y: 100, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 80,
      vx: 0, vy: 0, vz: -80, hull: 100, shield: 60,
      ballState: 'idle', throttle: 0.45, ...over,
    },
    enemies: [{ alive: true }, { alive: false }, { alive: true }],
    drones: Array.from({ length: 6 }, () => ({ alive: true })),
  };
}
const input = { steerX: 0, steerY: 0, fire: false, ball: false };
const camBehind = { x: 0, y: 115, z: 46 };

test('nose-velocity angle: aligned flight is ~0 in climb, dive and turn', () => {
  for (const [yaw, pitch] of [[0, 0], [0, 0.8], [0, -0.8], [1.9, 0.4], [-2.7, -0.3]]) {
    const n = noseOf(yaw, pitch);
    const angle = noseVelocityAngleDeg(yaw, pitch, n.x * 90, n.y * 90, n.z * 90);
    assert.ok(angle < 0.001, `yaw=${yaw} pitch=${pitch} angle=${angle}`);
  }
  // The v3.0.1 bug shape: nose pitched up, velocity straight ahead.
  const bug = noseVelocityAngleDeg(0, 0.8, 0, 0, -80);
  assert.ok(Math.abs(bug - 0.8 * 180 / Math.PI) < 0.01, `bug angle ${bug}deg`);
  assert.equal(noseVelocityAngleDeg(0, 0, 0, 0, 0), null, 'stationary: undefined');
});

test('cameraBehind: dead behind is viewDot 1, in front is negative', () => {
  const p = { x: 0, y: 100, z: 0, yaw: 0, pitch: 0 };
  const behind = cameraBehind(p, { x: 0, y: 100, z: 46 });
  assert.equal(behind.behindDistance, 46);
  assert.equal(behind.viewDot, 1);
  const front = cameraBehind(p, { x: 0, y: 100, z: -46 });
  assert.ok(front.viewDot < 0, 'camera in front reads negative');
  const above = cameraBehind(p, { x: 0, y: 146, z: 0 });
  assert.ok(Math.abs(above.viewDot) < 0.001, 'directly above reads ~0');
});

test('seriesStats: avg/p95/max/min, nulls skipped', () => {
  const s = seriesStats([10, 20, null, 30, NaN, 40]);
  assert.equal(s.count, 4);
  assert.equal(s.avg, 25);
  assert.equal(s.max, 40);
  assert.equal(s.min, 10);
  assert.ok(s.p95 >= 30);
  assert.deepEqual(seriesStats([]),
    { count: 0, avg: null, p95: null, max: null, min: null });
});

test('ring buffer wraps, keeps order, counts overwritten', () => {
  const tel = createTelemetry({ capacity: 5 });
  const sim = fakeSim();
  for (let i = 0; i < 8; i++) {
    sim.player.x = i;
    tel.sample(i, 1 / 60, 16.7, sim, camBehind, input);
  }
  const snap = tel.snapshot();
  assert.equal(snap.frameCount, 5);
  assert.equal(snap.totalFrames, 8);
  assert.equal(snap.overwritten, 3);
  assert.deepEqual(snap.frames.map((f) => f.x), [3, 4, 5, 6, 7], 'oldest first');
  assert.deepEqual(snap.frames.map((f) => f.t), [3, 4, 5, 6, 7]);
});

test('sample captures the full frame shape and derived checks', () => {
  const tel = createTelemetry();
  const sim = fakeSim();
  tel.sample(1.5, 1 / 60, 20, sim, camBehind, { steerX: 0.5, steerY: 1, fire: true, ball: false });
  const [f] = tel.snapshot().frames;
  assert.equal(f.t, 1.5);
  assert.equal(f.frameMs, 20);
  assert.ok(f.noseVelAngleDeg < 0.001, 'level flight aligned');
  assert.ok(f.behindDistance > 40 && f.viewDot > 0.9, `behind ${f.behindDistance} dot ${f.viewDot}`);
  assert.equal(f.chapter, 0);
  assert.equal(f.enemiesAlive, 2);
  assert.equal(f.dronesAlive, 6);
  assert.equal(f.hull, 100);
  assert.equal(f.steerY, 1);
  assert.equal(f.fire, true);
  assert.equal(f.ballState, 'idle');
});

test('start/stop gates recording; clear resets', () => {
  const tel = createTelemetry();
  const sim = fakeSim();
  tel.sample(0, 0.016, 16, sim, camBehind, input);
  tel.stop();
  assert.equal(tel.recording, false);
  assert.equal(tel.sample(1, 0.016, 16, sim, camBehind, input), null);
  assert.equal(tel.snapshot().frameCount, 1, 'stopped: nothing recorded');
  tel.start();
  tel.sample(2, 0.016, 16, sim, camBehind, input);
  assert.equal(tel.snapshot().frameCount, 2);
  tel.clear();
  assert.equal(tel.snapshot().frameCount, 0);
  assert.equal(tel.snapshot().totalFrames, 0);
});

test('event log: sim events mapped, chapter from briefing, quality manual', () => {
  const tel = createTelemetry();
  const sim = fakeSim();
  sim.phaseIndex = 2; sim.time = 42;
  tel.noteSimEvents([
    { type: 'briefing', mission: 'planet' },
    { type: 'ballChargeStart', x: 1, y: 2, z: 3 },
    { type: 'ballFire', x: 1, y: 2, z: 3 },
    { type: 'laser' }, // not logged
    { type: 'crash', fatal: false },
    { type: 'victory' },
  ], sim);
  tel.recordEvent('quality', { tier: 1 }, 43);
  const types = tel.events.map((e) => e.type);
  assert.deepEqual(types, ['chapter', 'ballChargeStart', 'ballFire', 'crash', 'victory', 'quality']);
  assert.equal(tel.events[0].chapter, 2);
  assert.equal(tel.events[0].mission, 'planet');
  assert.equal(tel.events[0].t, 42);
});

test('snapshot stats: frame spikes, angle and viewDot summaries', () => {
  const tel = createTelemetry();
  const sim = fakeSim();
  for (const ms of [16, 17, 40, 60]) tel.sample(ms, 0.016, ms, sim, camBehind, input);
  const { stats } = tel.snapshot();
  assert.equal(stats.frameMs.max, 60);
  assert.equal(stats.frameMs.spikes34, 2);
  assert.equal(stats.frameMs.spikes50, 1);
  assert.ok(stats.noseVelAngleDeg.max < 0.001);
  assert.ok(stats.viewDot.min > 0.9);
  assert.equal(stats.pitchDeg.max, 0);
});

test('exposeTelemetry publishes the QA surface', () => {
  const target = {};
  const tel = createTelemetry();
  exposeTelemetry(tel, target);
  const api = target.__starfighterTelemetry;
  assert.equal(typeof api.snapshot, 'function');
  assert.equal(api.recording, true);
  api.stop();
  assert.equal(api.recording, false);
  api.start();
  api.recordEvent('quality', { tier: 2 }, 1);
  assert.equal(api.events[0].type, 'quality');
  assert.equal(typeof api.sampleFrame, 'function');
  api.clear();
});
